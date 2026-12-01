"""Kemokem VoiceStudio bridge: one fixed loopback API, no external dependencies."""
import asyncio
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import urllib.request
import uuid
import wave

from aiohttp import web
import comfy.model_management as mm
import folder_paths
from server import PromptServer

BASE = "http://127.0.0.1:3900"
GUARD = Path(__file__).resolve().parent / ".kemokem-voicestudio-inflight"
MAX_AUDIO = 80 * 1024 * 1024


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())


def request(path, method="GET", payload=None, timeout=10, limit=2 * 1024 * 1024):
    body = None if payload is None else json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        BASE + path, data=body, method=method,
        headers={"Content-Type": "application/json"} if body is not None else {},
    )
    with OPENER.open(req, timeout=timeout) as response:
        result = response.read(limit + 1)
        if len(result) > limit:
            raise RuntimeError("VoiceStudio response exceeded the size limit.")
        return result


def get_json(path, method="GET"):
    return json.loads(request(path, method=method))


def profile_catalogue():
    models = get_json("/v1/models")
    if not any(m.get("id") == "voxcpm2" for m in models.get("data", [])):
        raise RuntimeError("VoxCPM2 is not installed.")
    result = []
    for profile in get_json("/profiles"):
        profile_id = profile.get("id", "")
        name = profile.get("name", "")
        if (
            profile.get("is_demo")
            or profile.get("kind") not in ("design", "clone")
            or not isinstance(profile_id, str)
            or not re.fullmatch(r"[A-Za-z0-9_-]{1,80}", profile_id)
            or not isinstance(name, str)
            or not 0 < len(name) <= 200
        ):
            continue
        # The fingerprint binds the saved profile metadata, not the bytes of
        # any external reference file. A changed source recording requires
        # operator re-approval even if VoiceStudio retains the same metadata.
        identity = {key: profile.get(key) for key in (
            "id", "name", "kind", "seed", "instruct", "language",
            "ref_audio_path", "ref_text", "locked_audio_path", "is_locked",
            "vd_states", "design_recipe",
        )}
        revision = hashlib.sha256(
            json.dumps(identity, sort_keys=True, ensure_ascii=False).encode("utf-8")
        ).hexdigest()
        result.append({
            "id": profile_id, "name": name, "kind": profile["kind"],
            "locked": bool(profile.get("is_locked")), "revision": revision,
        })
    return {"engine": "voxcpm2", "profiles": result}


def free_vram():
    raw = subprocess.check_output(
        ["nvidia-smi", "--query-gpu=memory.free", "--format=csv,noheader,nounits"],
        timeout=10, text=True,
    ).strip().splitlines()
    if len(raw) != 1:
        raise RuntimeError("VoiceStudio bridge requires one NVIDIA GPU on this PC.")
    return int(raw[0].strip())


def validate_wav(data):
    if len(data) < 44 or data[:4] != b"RIFF" or data[8:12] != b"WAVE":
        raise RuntimeError("VoiceStudio did not return a WAV.")
    with wave.open(io.BytesIO(data), "rb") as wav:
        frames = wav.getnframes()
        channels = wav.getnchannels()
        width = wav.getsampwidth()
        if not frames or not channels or not width or not wav.getframerate():
            raise RuntimeError("VoiceStudio returned an empty WAV.")
        if len(wav.readframes(frames)) != frames * channels * width:
            raise RuntimeError("VoiceStudio returned a truncated WAV.")


def model_resident():
    return any(
        m.get("engine_id") == "voxcpm2" or m.get("id") == "sidecar:voxcpm2"
        for m in get_json("/model/loaded").get("models", [])
    )


@PromptServer.instance.routes.get("/kemokem/voicestudio/profiles")
async def profiles_route(_request):
    try:
        return web.json_response(await asyncio.to_thread(profile_catalogue))
    except Exception:
        return web.json_response({"error": "VoiceStudio unavailable"}, status=503)


@PromptServer.instance.routes.get("/kemokem/voicestudio/status")
async def status_route(_request):
    # A persistent marker survives ComfyUI/worker restarts. Do not automatically
    # clear a marker after a timed-out or otherwise ambiguous speech request.
    return web.json_response({"blocked": GUARD.exists()})


class KemokemVoiceStudioSpeech:
    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "request_id": ("STRING", {"default": ""}),
            "profile_id": ("STRING", {"default": ""}),
            "profile_revision": ("STRING", {"default": ""}),
            "text": ("STRING", {"multiline": True, "default": ""}),
            "speed": ("FLOAT", {"default": 1.0, "min": 0.75, "max": 1.25, "step": 0.05}),
        }}

    RETURN_TYPES = ()
    FUNCTION = "generate"
    CATEGORY = "Kemokem/Audio"
    OUTPUT_NODE = True

    @classmethod
    def IS_CHANGED(cls, **_kwargs):
        return float("nan")

    def generate(self, request_id, profile_id, profile_revision, text, speed):
        if str(uuid.UUID(request_id)) != request_id:
            raise RuntimeError("Invalid VoiceStudio request ID.")
        if not 0 < len(text.strip()) <= 4000 or not 0.75 <= speed <= 1.25:
            raise RuntimeError("Invalid VoiceStudio script or speed.")
        catalogue = profile_catalogue()
        if not any(
            p["id"] == profile_id and p["revision"] == profile_revision
            for p in catalogue["profiles"]
        ):
            raise RuntimeError("VoiceStudio profile changed; refresh profiles in Kemokem.")
        output_dir = Path(folder_paths.get_output_directory()) / "CreatorOS"
        output_dir.mkdir(parents=True, exist_ok=True)
        filename = "voicestudio_" + request_id + ".wav"
        output = output_dir / filename
        if output.exists():
            raise RuntimeError("This request already has a WAV; do not synthesize it again.")
        # O_EXCL protects against two calls and prevents unsafe recovery
        # following a crash. Never automatically delete a pre-existing guard.
        fd = os.open(str(GUARD), os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as marker:
            marker.write(request_id)
            marker.flush()
            os.fsync(marker.fileno())
        safe_to_release = False
        dispatched = False
        try:
            mm.unload_all_models()
            mm.soft_empty_cache()
            # Existing manual VoiceStudio residency must be explicitly unloaded
            # by the operator before entering this queue.
            if model_resident():
                raise RuntimeError("Unload the existing VoiceStudio model before generating.")
            baseline = free_vram()
            if baseline < 8192:
                raise RuntimeError("At least 8192 MiB free VRAM is required for this bridge.")
            dispatched = True
            wav = request(
                "/v1/audio/speech", method="POST",
                payload={"model": "voxcpm2", "voice": profile_id, "input": text,
                         "response_format": "wav", "speed": speed},
                timeout=600, limit=MAX_AUDIO,
            )
            # Only a completed response permits cleanup. Failure/timeout keeps
            # the guard; the GPU may still be in use by the sidecar.
            unload = get_json("/model/unload/sidecars", method="POST")
            if unload.get("success") is not True or model_resident():
                raise RuntimeError("VoiceStudio unload could not be confirmed.")
            if free_vram() < max(8192, baseline - 512):
                raise RuntimeError("GPU memory recovery could not be confirmed.")
            safe_to_release = True
            validate_wav(wav)
            temporary = output.with_suffix(".wav.partial")
            try:
                with temporary.open("wb") as file:
                    file.write(wav)
                    file.flush()
                    os.fsync(file.fileno())
                os.replace(temporary, output)
            finally:
                temporary.unlink(missing_ok=True)
        finally:
            if not dispatched or safe_to_release:
                GUARD.unlink(missing_ok=True)
        return {"ui": {"audio": [{"filename": filename, "subfolder": "CreatorOS", "type": "output"}]}}


NODE_CLASS_MAPPINGS = {"KemokemVoiceStudioSpeech": KemokemVoiceStudioSpeech}
NODE_DISPLAY_NAME_MAPPINGS = {"KemokemVoiceStudioSpeech": "Kemokem VoiceStudio Speech"}
