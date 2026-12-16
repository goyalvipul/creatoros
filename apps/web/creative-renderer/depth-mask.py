"""Generate a frame-aligned human foreground matte using a locally provisioned MediaPipe model."""
import json
import os
import subprocess
import sys
from pathlib import Path

import mediapipe as mp
import numpy as np

source, output, count, threshold, feather = sys.argv[1:6]
mode = sys.argv[6] if len(sys.argv) > 6 else 'person'
raw_confidence = len(sys.argv) > 7 and sys.argv[7] == 'confidence'
if mode not in ('person', 'refined', 'foreground'):
    raise ValueError('Invalid depth mode.')
count, threshold, feather = int(count), float(threshold), float(feather)
if not 1 <= count <= 3600 or not .15 <= threshold <= .85 or not .02 <= feather <= .4:
    raise ValueError("Invalid depth mask settings.")
model = Path(os.environ["UGC_DEPTH_MODEL"]).resolve(strict=True)
if not model.is_file():
    raise ValueError("Configure the local MediaPipe selfie segmenter model.")
ff = os.environ.get("UGC_FFMPEG", "ffmpeg")
w, h = 360, 640
# Refine the soft probability with a local, image-guided filter instead of hard dilation.
if mode != 'person':
    import cv2


def refine_edges(rgb, probability):
    guide = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY).astype(np.float32) / 255.0
    mean = lambda a: cv2.boxFilter(a, -1, (7, 7), normalize=True)
    mg, mp = mean(guide), mean(probability)
    a = (mean(guide * probability) - mg * mp) / (mean(guide * guide) - mg * mg + .001)
    b = mp - a * mg
    refined = mean(a) * guide + mean(b)
    # Only change the uncertain boundary, preserving confident foreground and background.
    weight = np.clip(4 * probability * (1 - probability), 0, 1)
    return np.clip(probability * (1 - weight) + refined * weight, 0, 1)


foreground = None
if mode == 'foreground':
    import onnxruntime as ort
    model_path = Path(os.environ.get('UGC_FOREGROUND_MODEL', '')).resolve(strict=True)
    if not model_path.is_file():
        raise ValueError('Provision a licensed local BiRefNet ONNX foreground model (UGC_FOREGROUND_MODEL).')
    providers = ['CUDAExecutionProvider', 'CPUExecutionProvider'] if 'CUDAExecutionProvider' in ort.get_available_providers() else ['CPUExecutionProvider']
    foreground = ort.InferenceSession(str(model_path), providers=providers)
    inp = foreground.get_inputs()[0]
    if len(inp.shape) != 4 or inp.shape[1] != 3:
        raise ValueError('Foreground model must accept NCHW RGB.')


def foreground_probability(rgb):
    inp = foreground.get_inputs()[0]
    height = inp.shape[2] if isinstance(inp.shape[2], int) else 1024
    width = inp.shape[3] if isinstance(inp.shape[3], int) else 1024
    if not 128 <= height <= 1536 or not 128 <= width <= 1536:
        raise ValueError('Unsupported foreground model resolution.')
    image = cv2.resize(rgb, (width, height)).astype(np.float32) / 255.0
    image = (image - np.array([.485, .456, .406], np.float32)) / np.array([.229, .224, .225], np.float32)
    logits = np.squeeze(foreground.run(None, {inp.name: image.transpose(2, 0, 1)[None]})[-1])
    if logits.ndim != 2 or not np.isfinite(logits).all():
        raise ValueError('Foreground model must return a single finite logit matte.')
    probability = 1 / (1 + np.exp(-np.clip(logits, -60, 60)))
    return cv2.resize(probability, (w, h), interpolation=cv2.INTER_LINEAR)

options = mp.tasks.vision.ImageSegmenterOptions(
    base_options=mp.tasks.BaseOptions(model_asset_path=str(model)),
    running_mode=mp.tasks.vision.RunningMode.VIDEO,
    output_category_mask=False,
    output_confidence_masks=True,
)
decoder = subprocess.Popen(
    [ff, "-nostdin", "-v", "error", "-threads", "1", "-i", source, "-an", "-filter_threads", "1",
     "-vf", "fps=30,scale=360:640:force_original_aspect_ratio=decrease,pad=360:640:(ow-iw)/2:(oh-ih)/2",
     "-frames:v", str(count), "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
    stdout=subprocess.PIPE,
)
encoder = None
try:
    encoder = subprocess.Popen(
        [ff, "-nostdin", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "gray",
         "-s", f"{w}x{h}", "-r", "30", "-i", "-", "-an", "-c:v", "ffv1", "-threads", "1", output],
        stdin=subprocess.PIPE,
    )
    with mp.tasks.vision.ImageSegmenter.create_from_options(options) as segmenter:
        for i in range(count):
            raw = decoder.stdout.read(w * h * 3)
            if len(raw) != w * h * 3:
                raise ValueError(f"Source ended before depth frame {i}.")
            image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.frombuffer(raw, dtype=np.uint8).reshape(h, w, 3))
            masks = segmenter.segment_for_video(image, round(i * 1000 / 30)).confidence_masks
            if not masks or len(masks) not in (1, 2):
                raise ValueError("Depth Layer requires a selfie segmentation foreground confidence mask.")
            # Legacy selfie models expose a single foreground probability; two-channel models
            # expose background (0) and foreground (1). Only provision compatible selfie models.
            person = np.squeeze(masks[-1].numpy_view())
            if person.shape != (h, w) or not np.isfinite(person).all():
                raise ValueError("Invalid segmentation mask.")
            rgb = np.frombuffer(raw, dtype=np.uint8).reshape(h, w, 3)
            if foreground is not None:
                person = np.maximum(person, foreground_probability(rgb))
            if mode != 'person':
                person = refine_edges(rgb, person.astype(np.float32))
            # Cache confidence rather than thresholded alpha for interactive slider changes.
            alpha = np.clip(person if raw_confidence else (person - threshold + feather / 2) / feather, 0, 1)
            encoder.stdin.write(np.rint(alpha * 255).astype(np.uint8).tobytes())
            if i % 150 == 0:
                print(json.dumps({"frame": i, "total": count}), flush=True)
    encoder.stdin.close()
    if encoder.wait(timeout=30) != 0 or decoder.wait(timeout=30) != 0:
        raise RuntimeError("Depth mask video encoding failed.")
finally:
    for process in (decoder, encoder):
        if process is not None and process.poll() is None:
            process.kill()
            process.wait()
