"""Generate a frame-aligned human foreground matte using a locally provisioned MediaPipe model."""
import json
import os
import subprocess
import sys
from pathlib import Path

import mediapipe as mp
import numpy as np

source, output, count, threshold, feather = sys.argv[1:]
count, threshold, feather = int(count), float(threshold), float(feather)
if not 1 <= count <= 3600 or not .15 <= threshold <= .85 or not .02 <= feather <= .4:
    raise ValueError("Invalid depth mask settings.")
model = Path(os.environ["UGC_DEPTH_MODEL"]).resolve(strict=True)
if not model.is_file():
    raise ValueError("Configure the local MediaPipe selfie segmenter model.")
ff = os.environ.get("UGC_FFMPEG", "ffmpeg")
w, h = 360, 640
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
            # Smooth transition around confidence threshold, without temporal trails across cuts.
            alpha = np.clip((person - threshold + feather / 2) / feather, 0, 1)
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
