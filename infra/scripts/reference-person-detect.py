
"""Opt-in P1 person detector for the Windows processing worker.

Supports a locally provisioned Apache-2.0 RF-DETR Nano checkpoint (.pth) on CUDA,
or a commercially licensed 84-channel YOLO-compatible ONNX. No model downloads,
remote calls, facial recognition, or persistent identity claims.
Usage: python reference-person-detect.py <video.mp4> <model.pth|model.onnx> <sha256>.
"""
import hashlib
import json
import math
import os
import sys

import cv2
import numpy as np

SAMPLE_FPS = float(os.getenv('KEMOKEM_PERSON_SAMPLE_FPS', '4.0'))
INPUT_SIZE = 640
CONFIDENCE = 0.35
MAX_PERSONS = 12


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
    model_hash = hashlib.sha256()
    with open(model_path, 'rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            model_hash.update(block)
    requested = os.environ.get('KEMOKEM_PERSON_DEVICE', 'cuda').lower()
    if requested not in ('cuda', 'cpu'):
        raise ValueError('Unknown person detector execution device')
    native_rfdetr = model_path.lower().endswith('.pth')
    if native_rfdetr:
        import contextlib
        import torch
        from rfdetr import RFDETRNano
        if requested == 'cuda' and not torch.cuda.is_available():
            raise ValueError('CUDA Torch backend unavailable on RTX 3060')
        backend = 'PyTorchCUDA' if requested == 'cuda' else 'PyTorchCPU'
        # Official Apache-2.0 RF-DETR Nano weights must already be provisioned;
        # loading a local checkpoint avoids runtime downloads on any request.
        with contextlib.redirect_stdout(sys.stderr):
            model = RFDETRNano(device=requested, pretrain_weights=model_path, cuda_graphs=False)
        def detect(frame, width, height):
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            with contextlib.redirect_stdout(sys.stderr):
                predictions = model.predict(rgb, threshold=CONFIDENCE,
                                            include_source_image=False)
            output = []
            class_names = predictions.data.get('class_name') if predictions.data else None
            for i, (xyxy, conf) in enumerate(zip(predictions.xyxy, predictions.confidence)):
                label = str(class_names[i]).lower() if class_names is not None else ''
                # RF-DETR pretrained COCO class 0 is person; class_name is preferred.
                if label != 'person' and (class_names is not None or int(predictions.class_id[i]) != 0):
                    continue
                x1, y1, x2, y2 = map(float, xyxy)
                box = [max(0., x1 / width), max(0., y1 / height),
                       min(1., x2 / width), min(1., y2 / height)]
                if box[2] > box[0] and box[3] > box[1]:
                    output.append((box, float(conf)))
            return sorted(output, key=lambda item: item[1], reverse=True)[:MAX_PERSONS]
    else:
        if not model_path.lower().endswith('.onnx'):
            raise ValueError('Unsupported person detector model format')
        import onnxruntime as ort
        from pathlib import Path
        site_packages = Path(ort.__file__).resolve().parent.parent
        cuda_dirs = [str(path) for path in site_packages.glob('nvidia/*/bin')]
        dll_handles = [os.add_dll_directory(path) for path in cuda_dirs] if os.name == 'nt' else []
        os.environ['PATH'] = os.pathsep.join(cuda_dirs + [os.environ.get('PATH', '')])
        if hasattr(ort, 'preload_dlls'):
            ort.preload_dlls(directory='')
        provider = 'CUDAExecutionProvider' if requested == 'cuda' else 'CPUExecutionProvider'
        if provider not in ort.get_available_providers():
            raise ValueError('Requested ONNX provider unavailable')
        session = ort.InferenceSession(model_path, providers=[provider])
        if session.get_providers()[0] != provider:
            raise ValueError('Person detector provider fallback is not permitted')
        inputs = session.get_inputs()
        if len(inputs) != 1 or inputs[0].shape[-2:] != [INPUT_SIZE, INPUT_SIZE]:
            raise ValueError('Expected fixed 640x640 detector input')
        backend = provider
        def detect(frame, width, height):
            scale = min(INPUT_SIZE / width, INPUT_SIZE / height)
            new_w, new_h = round(width * scale), round(height * scale)
            resized = cv2.resize(frame, (new_w, new_h))
            left, top = (INPUT_SIZE - new_w) // 2, (INPUT_SIZE - new_h) // 2
            padded = np.full((INPUT_SIZE, INPUT_SIZE, 3), 114, dtype=np.uint8)
            padded[top:top+new_h, left:left+new_w] = resized
            rgb = cv2.cvtColor(padded, cv2.COLOR_BGR2RGB)
            tensor = np.transpose(rgb, (2, 0, 1))[None].astype(np.float32) / 255
            raw = session.run(None, {inputs[0].name: tensor})[0]
            output = []
            for box, confidence in decode_persons(raw, width, height):
                x1, y1, x2, y2 = box
                new_box = [max(0., min(1., (x1 * INPUT_SIZE - left) / new_w)),
                           max(0., min(1., (y1 * INPUT_SIZE - top) / new_h)),
                           max(0., min(1., (x2 * INPUT_SIZE - left) / new_w)),
                           max(0., min(1., (y2 * INPUT_SIZE - top) / new_h))]
                if new_box[2] > new_box[0] and new_box[3] > new_box[1]:
                    output.append((new_box, confidence))
            return output
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        raise ValueError('Could not decode reference video')
    fps = cap.get(cv2.CAP_PROP_FPS)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    duration = total / fps if math.isfinite(fps) and fps > 0 else 0
    if not 0 < duration <= 1800 or total <= 0:
        raise ValueError('Invalid source duration')
    from reference_person_p2 import VisionAnalyzer, BotSortAdapter
    vision = VisionAnalyzer()
    tracker = BotSortAdapter()
    observations, sections = [], {}
    detector_ms = 0.0
    tracking_ms = 0.0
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
            h, w = frame.shape[:2]
            import time
            started = time.perf_counter()
            boxes = detect(frame, w, h)
            detector_ms += (time.perf_counter() - started) * 1000
            track_started = time.perf_counter()
            track_ids = tracker.assign(frame, boxes, second)
            tracking_ms += (time.perf_counter() - track_started) * 1000
            evidence = vision.analyze(frame, [item[0] for item in boxes])
            for item, track_id in zip(evidence, track_ids):
                if track_id:
                    item['trackId'] = track_id
            count = len(boxes)
            for item, (box, confidence) in zip(evidence, boxes):
                observations.append({'second': round(second, 3),
                                     'box': [round(float(x), 5) for x in box],
                                     'confidence': round(float(confidence), 5),
                                     **item})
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
              'backend': backend, 'sampledFps': fps/step, 'duration': duration,
              'framesEvaluated': evaluated, 'sections': list(sections.values()),
              'observations': observations,
              'status': 'NO_PERSON' if maximum == 0 else 'SINGLE_PERSON' if maximum == 1 else 'MULTIPLE_PEOPLE',
              'trackingVersion': 2, 'trackingBackend': 'botsort',
              'analysisPerformance': {'detectorMs': detector_ms, 'faceMs': vision.face_ms,
                                     'poseMs': vision.pose_ms, 'trackingMs': tracking_ms}}
    print(json.dumps(report, allow_nan=False))


if __name__ == '__main__':
    main(*sys.argv[1:4])
