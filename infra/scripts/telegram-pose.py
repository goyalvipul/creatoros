"""Optional CPU-only pose evidence. No model download or LLM call."""
import json
import math
import sys
import cv2
import mediapipe as mp
from mediapipe.tasks.python import BaseOptions
from mediapipe.tasks.python.vision import PoseLandmarker, PoseLandmarkerOptions, RunningMode

def angle(a, b, c):
    if min(a.visibility or 0, b.visibility or 0, c.visibility or 0) < 0.5:
        return None
    u = (a.x - b.x, a.y - b.y, a.z - b.z)
    v = (c.x - b.x, c.y - b.y, c.z - b.z)
    norm = math.sqrt(sum(x*x for x in u) * sum(x*x for x in v))
    if norm < 1e-8:
        return None
    return round(math.degrees(math.acos(max(-1., min(1., sum(x*y for x,y in zip(u,v))/norm)))), 1)

def main():
    source, model = sys.argv[1:3]
    max_seconds = min(1800, max(1, int(sys.argv[3]))) if len(sys.argv) > 3 else 60
    max_samples = max_seconds * 4
    cv2.setNumThreads(1)
    capture = cv2.VideoCapture(source)
    fps = capture.get(cv2.CAP_PROP_FPS)
    if not math.isfinite(fps) or fps <= 0:
        raise ValueError("Invalid frame rate")
    options = PoseLandmarkerOptions(base_options=BaseOptions(model_asset_path=model),
        running_mode=RunningMode.VIDEO, num_poses=1)
    output = []
    index, last, next_sample = 0, -1, 0.
    try:
        with PoseLandmarker.create_from_options(options) as detector:
            while len(output) < max_samples:
                ok, frame = capture.read()
                if not ok:
                    break
                now = index / fps
                index += 1
                if now > max_seconds or index > max_seconds * 120:
                    break
                if now < next_sample:
                    continue
                next_sample = now + 0.25
                timestamp = max(last + 1, round(now*1000))
                last = timestamp
                h,w = frame.shape[:2]
                scale = min(1., 640 / max(h,w))
                if scale < 1:
                    frame = cv2.resize(frame,(max(1,round(w*scale)),max(1,round(h*scale))))
                image = mp.Image(image_format=mp.ImageFormat.SRGB,data=cv2.cvtColor(frame,cv2.COLOR_BGR2RGB))
                result = detector.detect_for_video(image,timestamp)
                if not result.pose_landmarks:
                    continue
                points = result.pose_landmarks[0]
                output.append({"second":round(now,3),
                    "leftKnee":angle(points[23],points[25],points[27]),
                    "rightKnee":angle(points[24],points[26],points[28]),
                    "leftElbow":angle(points[11],points[13],points[15]),
                    "rightElbow":angle(points[12],points[14],points[16]),
                    "leftHip":angle(points[11],points[23],points[25]),
                    "rightHip":angle(points[12],points[24],points[26])})
    finally:
        capture.release()
    print(json.dumps(output,allow_nan=False))

if __name__ == "__main__":
    main()

