"""Opt-in P1 person detector for the Windows processing worker.

Use a locally provisioned, commercially cleared YOLOv8-style person-detection ONNX.
No model downloads, remote calls, face recognition, or persistent identity claims.
Usage: python reference-person-detect.py <video.mp4> <model.onnx> <sha256>.
"""
import hashlib
import json
import math
import os
import sys

import cv2
import numpy as np

SAMPLE_FPS = 2.0
INPUT_SIZE = 640
CONFIDENCE = 0.35
MAX_PERSONS = 20


def decode_persons(raw, width, height):
    """Decode 1x84xN or 1xNx84 YOLOv8/11 boxes, class 0 == person."""
    values = np.asarray(raw, dtype=np.float32)
    if values.ndim != 3 or values.shape[0] != 1:
        raise ValueError('Unsupported person model output shape')
    values = values[0]
    if values.shape[0] == 84:
        values = values.T
    if values.ndim != 2 or values.shape[1] != 84:
        raise ValueError('Expected 84-channel YOLO person detector')
    results = []
    for row in values:
        conf = float(row[4])
        if not math.isfinite(conf) or conf < CONFIDENCE:
            continue
        cx, cy, w, h = map(float, row[:4])
        if not all(math.isfinite(x) for x in (cx, cy, w, h)) or w <= 0 or h <= 0:
            continue
        x1, y1 = max(0, (cx - w / 2) / INPUT_SIZE), max(0, (cy - h / 2) / INPUT_SIZE)
        x2, y2 = min(1, (cx + w / 2) / INPUT_SIZE), min(1, (cy + h / 2) / INPUT_SIZE)
        if x2 > x1 and y2 > y1:
            results.append(([x1, y1, x2, y2], conf))
    results.sort(key=lambda pair: pair[1], reverse=True)
    kept = []
    for box, conf in results:
        if any(iou(box, previous) > .55 for previous, _ in kept):
            continue
        kept.append((box, conf))
        if len(kept) >= MAX_PERSONS:
            break
    return kept


def iou(a, b):
    overlap = max(0., min(a[2], b[2]) - max(a[0], b[0])) * max(0., min(a[3], b[3]) - max(a[1], b[1]))
    area_a = (a[2] - a[0]) * (a[3] - a[1])
    area_b = (b[2] - b[0]) * (b[3] - b[1])
    return overlap / max(1e-9, area_a + area_b - overlap)


def main(path, model_path, sha):
    if len(sha) != 64 or any(char not in '0123456789abcdef' for char in sha):
        raise ValueError('Invalid source checksum')
    if not os.path.isfile(model_path):
        raise ValueError('Person detector model is not provisioned')
    import onnxruntime as ort
    model_hash = hashlib.sha256()
    with open(model_path, 'rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            model_hash.update(block)
    # Isolated pip NVIDIA wheels contain cuDNN sublibraries loaded lazily.
    # preload_dlls alone does not expose those dependencies to Windows LoadLibrary.
    # Keep directory handles alive until inference completes.
    from pathlib import Path
    site_packages = Path(ort.__file__).resolve().parent.parent
    cuda_dirs = [str(path) for path in site_packages.glob('nvidia/*/bin')]
    dll_handles = [os.add_dll_directory(path) for path in cuda_dirs] if os.name == 'nt' else []
    os.environ['PATH'] = os.pathsep.join(cuda_dirs + [os.environ.get('PATH', '')])
    if hasattr(ort, 'preload_dlls'):
        ort.preload_dlls(directory='')
    providers = ort.get_available_providers()
    requested = os.environ.get('KEMOKEM_PERSON_DEVICE', 'cuda').lower()
    if requested == 'cuda' and 'CUDAExecutionProvider' not in providers:
        raise ValueError('CUDA provider unavailable on the RTX 3060 worker')
    provider = 'CUDAExecutionProvider' if requested == 'cuda' else 'CPUExecutionProvider'
    session = ort.InferenceSession(model_path, providers=[provider])
    if session.get_providers()[0] != provider:
        raise ValueError('Person detector provider fallback is not permitted')
    inputs = session.get_inputs()
    if len(inputs) != 1 or inputs[0].shape[-2:] != [INPUT_SIZE, INPUT_SIZE]:
        raise ValueError('Expected fixed 640x640 detector input')
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        raise ValueError('Could not decode reference video')
    fps = cap.get(cv2.CAP_PROP_FPS)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    duration = total / fps if math.isfinite(fps) and fps > 0 else 0
    if not 0 < duration <= 1800 or total <= 0:
        raise ValueError('Invalid source duration')
    observations, sections = [], {}
    evaluated, index = 0, 0
    step = max(1, round(fps / SAMPLE_FPS))
    try:
        while cap.isOpened() and index < total:
            ok, frame = cap.read()
            if not ok:
                break
            if index % step:
                index += 1
                continue
            second = index / fps
            section = int(second)
            cell = sections.setdefault(section, {'start': float(section), 'end': min(float(section + 1), duration),
                                                 'maxPeople': 0, 'framesWithPeople': 0, 'evaluatedFrames': 0})
            # Preserve aspect ratio using letterboxing; map boxes back to source coordinates.
            h, w = frame.shape[:2]
            scale = min(INPUT_SIZE / w, INPUT_SIZE / h)
            new_w, new_h = round(w * scale), round(h * scale)
            resized = cv2.resize(frame, (new_w, new_h))
            left, top = (INPUT_SIZE - new_w) // 2, (INPUT_SIZE - new_h) // 2
            padded = np.full((INPUT_SIZE, INPUT_SIZE, 3), 114, dtype=np.uint8)
            padded[top:top+new_h, left:left+new_w] = resized
            rgb = cv2.cvtColor(padded, cv2.COLOR_BGR2RGB)
            tensor = np.transpose(rgb, (2, 0, 1))[None].astype(np.float32) / 255
            raw = session.run(None, {inputs[0].name: tensor})[0]
            boxes = decode_persons(raw, w, h)
            count = 0
            for box, confidence in boxes:
                x1, y1, x2, y2 = box
                x1 = max(0., min(1., (x1*INPUT_SIZE-left)/new_w))
                x2 = max(0., min(1., (x2*INPUT_SIZE-left)/new_w))
                y1 = max(0., min(1., (y1*INPUT_SIZE-top)/new_h))
                y2 = max(0., min(1., (y2*INPUT_SIZE-top)/new_h))
                if x2 <= x1 or y2 <= y1:
                    continue
                observations.append({'second': round(second, 3), 'box': [x1, y1, x2, y2], 'confidence': confidence})
                count += 1
            cell['maxPeople'] = max(cell['maxPeople'], count)
            cell['evaluatedFrames'] += 1
            cell['framesWithPeople'] += int(count > 0)
            evaluated += 1
            index += 1
    finally:
        cap.release()
    if evaluated == 0:
        raise ValueError('No decodable reference frames')
    maximum = max(s['maxPeople'] for s in sections.values())
    report = {'version': 1, 'sourceSha256': sha, 'modelSha256': model_hash.hexdigest(),
              'backend': provider, 'sampledFps': fps/step, 'duration': duration,
              'framesEvaluated': evaluated, 'sections': list(sections.values()),
              'observations': observations,
              'status': 'NO_PERSON' if maximum == 0 else 'SINGLE_PERSON' if maximum == 1 else 'MULTIPLE_PEOPLE'}
    print(json.dumps(report, allow_nan=False))


if __name__ == '__main__':
    main(*sys.argv[1:4])
