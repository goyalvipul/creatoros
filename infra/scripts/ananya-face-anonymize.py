"""Fail-closed full-head appearance anonymizer for H3 motion conditioning.

Face landmarks and expression blendshapes are extracted from the original video BEFORE
painting over the full head and estimated hair region. Motion and expression timing survive.
The original remains the private analysis source, never the H3 motion file.
"""
import json
import math
import subprocess
import sys

import cv2
import mediapipe as mp
import numpy as np
from mediapipe.tasks.python import BaseOptions
from mediapipe.tasks.python.vision import (
    FaceLandmarker,
    FaceLandmarkerOptions,
    RunningMode,
)

MAX_GAP_SECONDS = 2.0  # Tolerate brief turns, hair swings, or equipment occlusions via expanded interpolation.
SECONDARY_HOLD_SECONDS = 0.50  # Carry background-face masks across un-sampled frames between detections.
MAX_FACES = 5
MAX_SECONDS = 31
DETECTION_FPS = 20.0  # Capture short blinks without running expensive landmark inference at 60+ fps.
LABELS = {
    "eyeBlinkLeft": ("BLINK", 0.55),
    "eyeBlinkRight": ("BLINK", 0.55),
    "mouthSmileLeft": ("SMILE", 0.43),
    "mouthSmileRight": ("SMILE", 0.43),
    "jawOpen": ("MOUTH_OPEN", 0.38),
    "browInnerUp": ("BROW_RAISE", 0.45),
    "browDownLeft": ("BROW_FURROW", 0.50),
    "browDownRight": ("BROW_FURROW", 0.50),
    "eyeWideLeft": ("EYES_WIDE", 0.46),
    "eyeWideRight": ("EYES_WIDE", 0.46),
    "mouthPucker": ("PUCKER", 0.48),
    "eyeSquintLeft": ("SQUINT", 0.55),
    "eyeSquintRight": ("SQUINT", 0.55),
}


def face_box(landmarks, width, height):
    xy = np.asarray([(p.x * width, p.y * height) for p in landmarks], dtype=np.float32)
    left, top = xy.min(axis=0)
    right, bottom = xy.max(axis=0)
    w, h = max(1., right - left), max(1., bottom - top)
    if w < 8 or h < 9:
        raise ValueError("Face too small to anonymize reliably.")
    # Approximate a full hair/head envelope from the face landmarks: crown above
    # forehead, ears and side hair outside cheeks, chin and a short neck margin.
    # No source hair texture or head silhouette should remain near the face.
    # Hair cascading onto the shoulders can fall outside this conservative
    # envelope; a separate semantic hair segmenter is needed for that case.
    cx = float((left + right) / 2)
    cy = float((top + bottom) / 2 - h * 0.34)
    return (cx, cy, float(w * 1.25), float(h * 1.37))


def expressions(blendshapes):
    scores = {shape.category_name: shape.score for shape in blendshapes}
    active = sorted({label for category, (label, threshold) in LABELS.items()
                     if scores.get(category, 0) >= threshold})
    return active


def mask_head_only(frame, box):
    """Paint an opaque neutral head/hair oval without drawing synthetic expression features."""
    cx, cy, rx, ry = box
    x, y = round(cx), round(cy)
    radius_x = max(6, round(rx))
    radius_y = max(8, round(ry))
    h, w = frame.shape[:2]
    mask = np.zeros((h, w), dtype=np.uint8)
    cv2.ellipse(mask, (x, y), (radius_x, radius_y), 0, 0, 360, 255, -1)
    mask = cv2.GaussianBlur(mask, (3, 3), sigmaX=0.55)
    alpha = mask.astype(np.float32)[:, :, None] / 255.0
    neutral = np.full_like(frame, (137, 149, 162), dtype=np.uint8)
    frame[:] = (frame.astype(np.float32) * (1 - alpha) +
                neutral.astype(np.float32) * alpha).astype(np.uint8)
    return frame


def motion_only_frame(frame):
    """Identity-safe coarse motion conditioning: no readable face or hair pixels.

    This fallback is used only when detection offers no reliable head location.
    Whole-frame low-pass filtering retains large body movements and timing while
    removing identity-bearing fine texture. Never substitute the raw frame.
    """
    height, width = frame.shape[:2]
    small_width = max(1, (width + 47) // 48)
    small_height = max(1, (height + 47) // 48)
    coarse = cv2.resize(frame, (small_width, small_height), interpolation=cv2.INTER_AREA)
    return cv2.resize(coarse, (width, height), interpolation=cv2.INTER_LINEAR)


def intervals(indices, fps):
    """Compact inclusive timestamp spans for detection gaps and fallback regions."""
    if not indices:
        return []
    groups = []
    start = last = indices[0]
    for idx in indices[1:]:
        if idx != last + 1:
            groups.append({"start": round(start / fps, 3), "end": round((last + 1) / fps, 3)})
            start = idx
        last = idx
    groups.append({"start": round(start / fps, 3), "end": round((last + 1) / fps, 3)})
    return groups


def proxy(frame, box, labels):
    mask_head_only(frame, box)
    cx, cy, rx, ry = box
    x = round(cx)

    # Standardized expression guide: positions do NOT come from facial feature
    # landmarks (identity). Only temporal blendshape states drive the shapes.
    ink = (58, 64, 70)
    lx, rx_eye = round(cx - rx * .32), round(cx + rx * .32)
    eye_y = round(cy - ry * .16)
    eye_h = max(1, round(ry * (.03 if "BLINK" in labels else
                                   .14 if "EYES_WIDE" in labels else .075)))
    for ex in (lx, rx_eye):
        cv2.ellipse(frame, (ex, eye_y), (max(2, round(rx*.13)), eye_h),
                    0, 0, 360, ink, -1)
        brow_y = round(eye_y - ry * (.24 if "BROW_RAISE" in labels else .16))
        brow_tilt = round(ry*.08) if "BROW_FURROW" in labels else 0
        cv2.line(frame, (ex - round(rx*.15), brow_y + brow_tilt),
                 (ex + round(rx*.15), brow_y - brow_tilt), ink,
                 max(2, round(rx*.035)))
    mouth_y = round(cy + ry*.39)
    mouth_rx = max(3, round(rx * (.18 if "PUCKER" in labels else
                                      .38 if "SMILE" in labels else .27)))
    mouth_ry = max(2, round(ry * (.23 if "MOUTH_OPEN" in labels else
                                      .09 if "SMILE" in labels else .035)))
    cv2.ellipse(frame, (x, mouth_y), (mouth_rx, mouth_ry), 0, 0, 180 if "SMILE" in labels
                and "MOUTH_OPEN" not in labels else 360, ink,
                max(2, round(rx*.035)) if "MOUTH_OPEN" not in labels else -1)
    return frame


def main(source, target, model):
    cv2.setNumThreads(1)
    capture = cv2.VideoCapture(source)
    if not capture.isOpened():
        raise ValueError("Cannot decode reference video.")
    fps = capture.get(cv2.CAP_PROP_FPS)
    width = round(capture.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = round(capture.get(cv2.CAP_PROP_FRAME_HEIGHT))
    if not math.isfinite(fps) or not 4 <= fps <= 120 or not 1 <= width <= 4096 or not 1 <= height <= 4096:
        raise ValueError("Unsupported video frame rate or dimensions.")
    options = FaceLandmarkerOptions(
        base_options=BaseOptions(model_asset_path=model),
        running_mode=RunningMode.VIDEO,
        num_faces=MAX_FACES,
        output_face_blendshapes=True,
        min_face_detection_confidence=0.40,
        min_face_presence_confidence=0.40,
        min_tracking_confidence=0.40,
    )
    tracked = []
    secondary_masks = []
    last_secondary = []
    last_secondary_second = -999.0
    last_ts_ms = -1
    detections = 0
    sampled_frames = 0
    detected_indices = []
    next_detection = 0.0
    timeline = []
    previous_state = None
    last_record = -1.
    index = 0
    try:
        with FaceLandmarker.create_from_options(options) as detector:
            while True:
                ok, frame = capture.read()
                if not ok:
                    break
                second = index / fps
                if second > MAX_SECONDS or index > MAX_SECONDS * 120:
                    raise ValueError("Reference exceeds face preprocessing duration limit.")
                if second + 1e-6 < next_detection:
                    tracked.append(None)  # Filled from adjacent measured head positions below.
                    active_secondary = (
                        last_secondary if second - last_secondary_second <= SECONDARY_HOLD_SECONDS else []
                    )
                    secondary_masks.append(active_secondary)
                    index += 1
                    continue
                next_detection = second + 1.0 / DETECTION_FPS
                sampled_frames += 1
                scale = min(1.0, 640 / max(width, height))
                small = cv2.resize(frame, (round(width * scale), round(height * scale))) if scale < 1 else frame
                rgb = cv2.cvtColor(small, cv2.COLOR_BGR2RGB)
                image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                ts_ms = max(last_ts_ms + 1, round(second * 1000))
                last_ts_ms = ts_ms
                result = detector.detect_for_video(image, ts_ms)
                valid_faces = []
                for face_idx, landmarks in enumerate(result.face_landmarks or []):
                    try:
                        cand_box = face_box(landmarks, width, height)
                        blend = (
                            result.face_blendshapes[face_idx]
                            if result.face_blendshapes and face_idx < len(result.face_blendshapes)
                            else []
                        )
                        valid_faces.append((cand_box[2] * cand_box[3], cand_box, blend))
                    except ValueError:
                        # Skip tiny background face noise when evaluating candidates.
                        continue
                if valid_faces:
                    # Largest visible face is treated as the primary performer; all other
                    # detected faces (mirrors, bystanders, posters) are masked silently too.
                    valid_faces.sort(key=lambda item: item[0], reverse=True)
                    _, primary_box, primary_blend = valid_faces[0]
                    others = [item[1] for item in valid_faces[1:]]
                    detections += 1
                    detected_indices.append(index)
                    state = expressions(primary_blend)
                    if state != previous_state or second - last_record >= 0.7:
                        timeline.append({"second": round(second, 3), "labels": state})
                        last_record = second
                        previous_state = state
                    tracked.append((primary_box, state))
                    if others:
                        last_secondary = others
                        last_secondary_second = second
                        secondary_masks.append(others)
                    else:
                        active_secondary = (
                            last_secondary if second - last_secondary_second <= SECONDARY_HOLD_SECONDS else []
                        )
                        secondary_masks.append(active_secondary)
                else:
                    tracked.append(None)
                    active_secondary = (
                        last_secondary if second - last_secondary_second <= SECONDARY_HOLD_SECONDS else []
                    )
                    secondary_masks.append(active_secondary)
                index += 1
    finally:
        capture.release()
    if not tracked:
        raise ValueError("No decodable video frames.")
    # The detector is always run even when zero faces appear. Split into measured
    # 1-second sections rather than assuming any performer must face the camera.
    section_stats = []
    for first in range(0, len(tracked), max(1, round(fps))):
        last = min(len(tracked), first + max(1, round(fps)))
        count = sum(1 for idx in detected_indices if first <= idx < last)
        section_stats.append({"start": round(first / fps, 3),
                              "end": round(last / fps, 3),
                              "faceDetected": count > 0})
    known = [i for i, entry in enumerate(tracked) if entry is not None]
    # Measured detection gaps are recorded even when interpolation can bridge them.
    gap_indices = [i for i, entry in enumerate(tracked) if entry is None]
    gap_times = intervals(gap_indices, fps)
    # Keep measured boxes when present. For short gaps interpolate with expanded
    # masks; for long/uncertain sections use identity-safe coarse-motion frames.
    # Neither case is allowed to return the original video to H3.
    from bisect import bisect_left
    fallback_indices = []
    for i, entry in enumerate(tracked):
        if entry is not None:
            continue
        pos = bisect_left(known, i)
        before = known[pos - 1] if pos > 0 else None
        after = known[pos] if pos < len(known) else None
        candidates = [j for j in (before, after) if j is not None]
        if not candidates:
            fallback_indices.append(i)
            continue
        closest = min(candidates, key=lambda j: abs(i - j))
        # Only a short, contiguous, well-bounded gap may extrapolate a head mask.
        # A distant box is not a defensible source-face location.
        if abs(i - closest) / fps > min(MAX_GAP_SECONDS, 0.35):
            fallback_indices.append(i)
            continue
        box, state = tracked[closest]
        if before is not None and after is not None and before != after:
            first_box = tracked[before][0]
            last_box = tracked[after][0]
            fraction = (i - before) / (after - before)
            box = (
                first_box[0] + (last_box[0] - first_box[0]) * fraction,
                first_box[1] + (last_box[1] - first_box[1]) * fraction,
                max(first_box[2], last_box[2]) * 1.12 + abs(last_box[0] - first_box[0]) * .5,
                max(first_box[3], last_box[3]) * 1.12 + abs(last_box[1] - first_box[1]) * .5,
            )
        tracked[i] = (box, state)
    fallback_set = set(fallback_indices)
    fallback_times = intervals(fallback_indices, fps)
    if len(timeline) > 360:
        raise ValueError("Expression timeline exceeds resource budget.")
    capture = cv2.VideoCapture(source)
    process = subprocess.Popen(
        ["ffmpeg", "-nostdin", "-v", "error", "-y",
         "-f", "rawvideo", "-pix_fmt", "bgr24", "-s:v", f"{width}x{height}",
         "-r", str(fps), "-i", "pipe:0", "-i", source,
         "-map", "0:v:0", "-map", "1:a:0?", "-c:v", "libx264",
         "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p",
         "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", target],
        stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        for frame_idx, (entry, others) in enumerate(zip(tracked, secondary_masks)):
            ok, frame = capture.read()
            if not ok:
                raise ValueError("Video frame count changed between analysis and anonymization.")
            if frame_idx in fallback_set or entry is None:
                rendered = motion_only_frame(frame)
            else:
                box, state = entry
                for other_box in others:
                    mask_head_only(frame, other_box)
                rendered = proxy(frame, box, state)
            process.stdin.write(rendered.tobytes())
        process.stdin.close()
        if process.wait(timeout=90) != 0:
            raise ValueError("Face-anonymized MP4 encoding failed.")
    except Exception:
        process.kill()
        process.wait()
        raise
    finally:
        capture.release()
    print(json.dumps({
        "mode": "EXPRESSION_PROXY" if detections else "MOTION_ONLY",
        "trackedFrames": len(tracked),
        "detectedFrames": detections,
        "coveragePercent": round(100 * detections / sampled_frames, 1) if sampled_frames else 0,
        "expressionTimeline": timeline,
        "sections": section_stats,
        "trackingGaps": gap_times,
        "motionOnlySpans": fallback_times,
    }, allow_nan=False))


if __name__ == "__main__":
    try:
        main(*sys.argv[1:4])
    except Exception as error:
        print(f"Creator head anonymization: {error}", file=sys.stderr)
        sys.exit(1)
