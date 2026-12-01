# VoiceStudio — manual pilot (draft)

This is an additive, opt-in manual integration stacked on Agent Studio PR #27. Qwen remains supported.
It uses the existing GPU worker / ComfyUI queue and generation job records, with a distinct
`comfyui-voicestudio-tts` provider. VoiceStudio stays on localhost; no new public port or API key.
The Windows-side bridge uses the existing private ComfyUI transport, rather than adding a new
standalone Windows service. No external dependencies or paid API calls.

## Install on the RTX 3060 Windows worker

1. Keep the VoiceStudio desktop application installed, running, and its local REST API on
   127.0.0.1:3900. Select VoxCPM2, save the desired original voices, export the approved WAVs
   and transcripts separately, and verify rights. Do not use a demo or noncommercial model.
2. Copy the complete repository directory
   `integrations/comfyui/kemokem_voicestudio` into the actual ComfyUI installation's
   `custom_nodes` directory (so its __init__.py is directly inside the node folder).
   Do not modify the ComfyUI or VoiceStudio Python environments. Restart ComfyUI only when idle.
3. Check the ComfyUI private origin plus `/kemokem/voicestudio/status` (blocked false) and
   `/kemokem/voicestudio/profiles` (engine voxcpm2, saved profiles). Do not expose ComfyUI or
   VoiceStudio publicly. Deploy the Kemokem branch only after tests and review.
4. Open Creative Studio > Audio. Select the RTX 3060 worker and optional project, then use the
   VoiceStudio card. Select a discovered voice, enter the script, set speed, affirm rights,
   and generate. Profile IDs are discovered, not hardcoded. The input and selected metadata
   revision are snapshotted. An unlocked profile is not guaranteed to reproduce identity.
5. Check job history/preview, durable server WAV, scanned project output, and GPU release.
   Confirm that Qwen, H3 and LTX queue behavior remains unchanged.

## Resource and failure policy

The existing generation_jobs worker row lock and ComfyUI queue serialize Kemokem jobs.
The node unloads ComfyUI models, requires 8192 MiB free VRAM on a single NVIDIA GPU,
calls the exact tested speech endpoint, unloads sidecars after a complete response and checks
the model list and actual nvidia-smi memory. The bridge uses a persistent inflight marker.
A timeout, ambiguous generation, failed unload, or insufficient VRAM recovery retains the marker.
Kemokem queue checks fail closed for an installed bridge reporting blocked. Legacy machines
without the route still work. Do not directly generate in the VoiceStudio UI or submit
external ComfyUI jobs while Kemokem owns the GPU; this is not a system-wide GPU mutex.
The bridge cannot cancel an in-flight synchronous VoiceStudio request; never assume an
HTTP timeout stops inference. No automatic retry or Qwen fallback on uncertain submission.

If blocked, drain Kemokem and stop both VoiceStudio and ComfyUI, verify no VoiceStudio
sidecars remain and VRAM has returned to the normal idle baseline, inspect the logs/output,
then manually remove the `.kemokem-voicestudio-inflight` file in the custom node directory.
Restart the apps and verify the guard and GPU before starting new work. Never clear it
while synthesis might still be active. Profile revision hashes cover metadata, not the
bytes of referenced recordings. Keep approved voice reference assets immutable.

## Acceptance gates / remaining work

- Unit tests and full CI, including existing queue mocks, security and formatting.
- Verify bridge import on the installed ComfyUI version, actual PCM WAV compatibility,
  voice profile parity, locked identity, playback and exact scanned media linking.
- Test coexistence, network loss, unload failure, restart/guard recovery, duplicate request
  IDs, queue backpressure, and normal Qwen/H3/LTX operations on the physical PC.
- Agent Studio automatic provider selection, creator default mappings, speech preparation
  (punctuation, original/prepared text, emotional direction), provider-specific advanced
  controls and H3/LTX narration workflow acceptance remain subsequent work. Do not enable
  unattended VoiceStudio production yet. No automatic publishing.

VoiceStudio results use an atomic local WAV copy and SHA-256 output evidence. The scanner must find the exact UUID filename, byte count and matching full SHA-256 before a separate DRAFT audio asset is created. It does not change video publishing variants or mark them READY. The ComfyUI output folder must be indexed by the existing scanner and full hashing must be enabled. Playback of the server WAV is available before library indexing. Test the indexing gate with the actual storage roots.
