"""Find a usable face-bearing reference frame without changing the source video.

This is deliberately a small, CPU-only preflight. It uses OpenCV's bundled
frontal cascade so the Telegram worker does not need to download model weights
at runtime. A failure is reported to the caller, which can safely fall back to
the deterministic midpoint frame and keep the generation workflow available.
"""
import json
import math
import sys

import cv2


def main():
    source = sys.argv[1]
    max_seconds = min(60.0, max(1.0, float(sys.argv[2]))) if len(sys.argv) > 2 else 60.0
    capture = cv2.VideoCapture(source)
    fps = capture.get(cv2.CAP_PROP_FPS)
    if not math.isfinite(fps) or fps <= 0:
        raise ValueError("Invalid frame rate")
    detector = cv2.CascadeClassifier(cv2.data.haarcascades + "haarcascade_frontalface_default.xml")
    if detector.empty():
        raise ValueError("OpenCV face detector is unavailable")

    best = None
    index = 0
    next_sample = 0.0
    try:
        while True:
            ok, frame = capture.read()
            if not ok:
                break
            second = index / fps
            index += 1
            if second > max_seconds:
                break
            if second + 1e-9 < next_sample:
                continue
            next_sample = second + 0.25
            height, width = frame.shape[:2]
            scale = min(1.0, 640.0 / max(height, width))
            sample = frame
            if scale < 1.0:
                sample = cv2.resize(frame, (max(1, round(width * scale)), max(1, round(height * scale))))
            gray = cv2.cvtColor(sample, cv2.COLOR_BGR2GRAY)
            faces = detector.detectMultiScale(gray, scaleFactor=1.1, minNeighbors=5, minSize=(32, 32))
            for x, y, w, h in faces:
                # Prefer a large, reasonably centred face. This is a reference
                # selector, not an identity classifier.
                area = (w * h) / float(max(1, sample.shape[0] * sample.shape[1]))
                center = abs((x + w / 2) / max(1, sample.shape[1]) - 0.5)
                score = area * (1.0 - min(1.0, center))
                if best is None or score > best["score"]:
                    best = {"second": round(second, 3), "score": score, "faceArea": area}
    finally:
        capture.release()
    print(json.dumps(best or {}))


if __name__ == "__main__":
    main()
