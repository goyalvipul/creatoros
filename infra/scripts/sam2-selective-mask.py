#!/usr/bin/env python3
"""Generate a selective subject mask video with SAM 2.1 Small.

Inputs:
  video, person-analysis.json, selected-track-ids comma-separated, checkpoint, output-mask.mp4
The mask is white for the approved tracked subjects and black elsewhere.
"""
from __future__ import annotations
import json, sys
from pathlib import Path
import cv2
import numpy as np
import torch
from sam2.build_sam import build_sam2
from sam2.sam2_image_predictor import SAM2ImagePredictor

def main() -> int:
    if len(sys.argv) != 6:
        raise SystemExit("usage: sam2-selective-mask.py VIDEO ANALYSIS_JSON TRACK_IDS CHECKPOINT OUTPUT_MP4")
    video_path, analysis_path, raw_ids, checkpoint, output_path = sys.argv[1:]
    selected = {x for x in raw_ids.split(",") if x}
    if not selected:
        raise SystemExit("at least one selected track id is required")
    analysis = json.loads(Path(analysis_path).read_text(encoding="utf-8"))
    observations = [o for o in analysis.get("observations", []) if o.get("trackId") in selected]
    if not observations:
        raise SystemExit("selected track ids have no observations")
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        raise SystemExit("cannot open source video")
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    Path(output_path).parent.mkdir(parents=True, exist_ok=True)
    writer = cv2.VideoWriter(output_path, cv2.VideoWriter_fourcc(*"mp4v"), fps, (width, height), False)
    predictor = SAM2ImagePredictor(build_sam2("configs/sam2.1/sam2.1_hiera_s.yaml", checkpoint, device="cuda" if torch.cuda.is_available() else "cpu"))
    coverage = 0
    frame_index = 0
    while True:
        ok, bgr = cap.read()
        if not ok:
            break
        second = frame_index / fps
        nearest = min(observations, key=lambda o: abs(float(o["second"]) - second))
        if abs(float(nearest["second"]) - second) > max(0.75, 2.0 / fps):
            mask = np.zeros((height, width), dtype=np.uint8)
        else:
            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            predictor.set_image(rgb)
            x1, y1, x2, y2 = nearest["box"]
            box = np.array([x1 * width, y1 * height, x2 * width, y2 * height], dtype=np.float32)
            masks, _, _ = predictor.predict(box=box, multimask_output=False)
            mask = (masks[0].astype(np.uint8) * 255)
            mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
            coverage += 1
        writer.write(mask)
        frame_index += 1
    cap.release()
    writer.release()
    if frame_index == 0 or not Path(output_path).exists():
        raise SystemExit("no mask frames produced")
    print(json.dumps({"version": 1, "backend": "sam2.1_hiera_small", "selectedTrackIds": sorted(selected),
                      "frames": frame_index, "sourceFrames": total, "coveredFrames": coverage,
                      "coveragePercent": round(coverage * 100 / frame_index, 2),
                      "checkpoint": Path(checkpoint).name}))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
