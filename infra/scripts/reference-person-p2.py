

"""Optional P2 visual evidence for the existing person detector.

SCRFD/InsightFace and RTMPose are loaded only when their isolated models are
available. Missing faces are represented as detected=False, never as failure.
"""
from __future__ import annotations
import os
import time

class VisionAnalyzer:
    def __init__(self):
        self.face_app = None
        self.pose_model = None
        self.face_ms = self.pose_ms = 0.0
        if os.getenv("KEMOKEM_SCRFD_ENABLED", "1") == "1":
            try:
                from insightface.app import FaceAnalysis
                pack = os.getenv("KEMOKEM_SCRFD_PACK", "buffalo_l")
                self.face_app = FaceAnalysis(
                    name=pack,
                    providers=["CUDAExecutionProvider", "CPUExecutionProvider"],
                )
                self.face_app.prepare(ctx_id=0, det_size=(640, 640))
            except Exception:
                self.face_app = None
        if os.getenv("KEMOKEM_RTMPOSE_ENABLED", "1") == "1":
            try:
                from rtmlib import Body
                self.pose_model = Body(
                    to_openpose=False,
                    mode=os.getenv("KEMOKEM_RTMPOSE_MODE", "balanced"),
                    backend="onnxruntime",
                    device="cuda",
                )
            except Exception:
                self.pose_model = None

    @staticmethod
    def _inside(face, person):
        fx1, fy1, fx2, fy2 = face
        px1, py1, px2, py2 = person
        cx, cy = (fx1 + fx2) / 2, (fy1 + fy2) / 2
        return px1 <= cx <= px2 and py1 <= cy <= py2

    def analyze(self, frame, boxes):
        evidence = [{"face": {"detected": False}, "pose": {"detected": False}} for _ in boxes]
        if self.face_app is not None:
            t = time.perf_counter()
            try:
                faces = self.face_app.get(frame)
                for face in faces:
                    b = [float(v) for v in face.bbox]
                    norm = [b[0] / frame.shape[1], b[1] / frame.shape[0],
                            b[2] / frame.shape[1], b[3] / frame.shape[0]]
                    for i, person in enumerate(boxes):
                        if self._inside(norm, person):
                            evidence[i]["face"] = {
                                "detected": True,
                                "confidence": float(face.det_score),
                                "box": [max(0., min(1., v)) for v in norm],
                            }
                            break
            except Exception:
                pass
            self.face_ms += (time.perf_counter() - t) * 1000
        if self.pose_model is not None and boxes:
            t = time.perf_counter()
            try:
                import numpy as np
                keypoints, scores = self.pose_model(frame)
                kp = np.asarray(keypoints)
                sc = np.asarray(scores)
                if kp.ndim == 2:
                    kp = kp[None, ...]
                if sc.ndim == 1:
                    sc = sc[None, ...]
                for i, person in enumerate(boxes):
                    px1, py1, px2, py2 = person
                    points = []
                    for point_set, score_set in zip(kp, sc):
                        for point, score in zip(point_set, score_set):
                            x, y = float(point[0]) / frame.shape[1], float(point[1]) / frame.shape[0]
                            if px1 <= x <= px2 and py1 <= y <= py2:
                                points.append({
                                    "x": max(0., min(1., x)),
                                    "y": max(0., min(1., y)),
                                    "confidence": max(0., min(1., float(score))),
                                })
                    if points:
                        evidence[i]["pose"] = {"detected": True, "keypoints": points}
            except Exception:
                pass
            self.pose_ms += (time.perf_counter() - t) * 1000
        return evidence

class BotSortAdapter:
    """BoT-SORT wrapper; falls back to no IDs if optional ReID cannot initialize."""
    def __init__(self):
        self.tracker = None
        self.ids = {}
        self.next_id = 1
        try:
            from boxmot import BotSort
            self.tracker = BotSort()
        except Exception:
            self.tracker = None

    @staticmethod
    def _iou(a, b):
        x1 = max(a[0], b[0]); y1 = max(a[1], b[1])
        x2 = min(a[2], b[2]); y2 = min(a[3], b[3])
        inter = max(0., x2 - x1) * max(0., y2 - y1)
        aa = max(0., a[2]-a[0]) * max(0., a[3]-a[1])
        ab = max(0., b[2]-b[0]) * max(0., b[3]-b[1])
        return inter / max(1e-9, aa + ab - inter)

    def assign(self, frame, boxes, second):
        if not boxes or self.tracker is None:
            return [None for _ in boxes]
        import numpy as np
        h, w = frame.shape[:2]
        det = np.array([[b[0]*w, b[1]*h, b[2]*w, b[3]*h, c, 0] for b, c in boxes], dtype=np.float32)
        try:
            tracks = self.tracker.update(det, frame, timestamp_s=float(second))
        except Exception:
            return [None for _ in boxes]
        assigned = [None for _ in boxes]
        for row in np.asarray(tracks):
            if len(row) < 7: continue
            native = int(row[4])
            tb = [float(row[0])/w, float(row[1])/h, float(row[2])/w, float(row[3])/h]
            best, score = None, 0.0
            for i, (b, _) in enumerate(boxes):
                value = self._iou(tb, b)
                if value > score and assigned[i] is None:
                    best, score = i, value
            if best is not None and score >= 0.2:
                if native not in self.ids:
                    self.ids[native] = 's1-p' + str(self.next_id); self.next_id += 1
                assigned[best] = self.ids[native]
        return assigned
