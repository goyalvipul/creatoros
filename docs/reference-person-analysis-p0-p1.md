# Reference Person Analysis — P0/P1 (RTX 3060)

## Scope and safety boundary

P0 defines a versioned, source-hash-bound, engine-neutral person detection receipt (`personAnalysisSchema` in `@creatoros/domain`). P1 adds an **opt-in** local ONNX detector to the existing signed Windows `video-processing-v1` worker, reusing its verified SHA-256 cache and reference-only job path. No additional inbound port, custom auth token, cloud processing or model downloads. Processing occurs only on a deliberately selected `KemokemProcessing` root.

This detects person _boxes_, including zero, one or several visible people; it **does not** provide stable identities, cross-cut matching, face orientation, target selection, a side-profile classifier, pose estimation, or selective H3 replacement. Those are P2–P4. No selection or image-profile change is part of this PR. Existing Ananya/Mehak generation is untouched.

## Setup for the 12GB RTX 3060 machine

1. Deploy matching scanner-agent binary and `kemokem-video-worker.cjs` onto the existing Windows agent; do not run a second scanner. The existing dedicated `D:\KemokemProcessing` root must remain paired and online.
2. Install a dedicated Python environment with compatible `numpy`, `opencv-python` and `onnxruntime-gpu` (CUDA provider verified on that host). CPU inference can be selected explicitly for diagnostics. Do not install into VoiceStudio/Comfy/H3 environments.
3. Select and locally provision a legally usable **YOLOv8/11-style, fixed 640×640 ONNX 84-channel model** (COCO person class 0, no objectness). Confirm licence for commercial use and calculate its SHA-256; no weights are included in this PR. Other model output layouts need adapters, not guessed decoding.
4. Configure the existing scanner service environment with absolute paths: `KEMOKEM_PERSON_PYTHON`, `KEMOKEM_PERSON_MODEL`, `KEMOKEM_PERSON_SCRIPT` (deployed `infra/scripts/reference-person-detect.py`), and `KEMOKEM_PERSON_DEVICE=cuda`. A missing model or GPU provider fails explicitly; it never silently uses CPU or invents detections.
5. Enable the opt-in reference-analysis caller with `KEMOKEM_REFERENCE_PERSON_DETECTION=1` on Guardobox **only after P1 acceptance**. The flag affects analysis-only Telegram requests; it does **not** change creator production or H3 references. Leaving it unset keeps the existing reference workflow unchanged.

## Data and transfer contract

The backend verifies original bytes and SHA-256 then uses the scanner's signed cache (`source-0`) and existing job-scoped manifest. The Windows worker runs 2 Hz detection by default, stores only normalized bounding boxes, confidence, second-by-second occupancy and a model/source fingerprint. JSON results travel to Guardobox; no full video is returned. `NO_PERSON` is valid, and detection is attempted regardless of visible faces.

No target selection is inferred from the largest person. Person observations are **not** stable person IDs. Subsequent tracking/approval must explicitly establish identities and durable associations. Reusing the same content hash avoids an unnecessary repeated upload when the cache is retained.

## Acceptance criteria and release gate

- Validate 0/1/2+ person clips and side/back-facing examples; compare sampled boxes manually. Run the Python fixture decoder tests and domain schema tests.
- Verify SHA cache hit and miss on actual Windows agent, CUDA provider and 12 GB VRAM budget, memory pressure with competing jobs, offline/timeout/retry, cancellation, and worker version consistency.
- Benchmark download, transfer, detection and JSON return on three representative clips. Do not infer actual network costs from link rate alone.
- Benchmark accuracy and false positives/negatives before using results as an approval authority. The first PR is **not** production-ready subject selection; preserve the existing approval behavior.

## Known constraints

Sampling is 2 fps, not frame-accurate tracking; scene cuts and occlusions still need later stages. CPU/GPU execution and ONNX packaging must be verified on the actual machine. Job failure is isolated and does not fall back to raw video as H3 motion. The 20 MiB analysis-input limit is inherited from the existing reference-only path.
