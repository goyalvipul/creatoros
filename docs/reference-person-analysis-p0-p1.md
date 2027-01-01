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

## RTX 3060 provisioning performed (2026-12-29)

- Verified existing **12GB Machine** scanner device online, with active `D:\KemokemProcessing` root over the existing authenticated Tailscale route. No second agent or listener created.
- Created isolated Python 3.11 virtual environment at `D:\services\kemokem-person-detector\.venv` using the already available local Python 3.11 runtime; no dependencies were added to VoiceStudio or ComfyUI environments.
- Installed NumPy 2.4.6, OpenCV headless 4.14.0, ONNX Runtime GPU 1.26.0 with CUDA 12/cuDNN 9 wheels and transitive NVIDIA dependencies, and ONNX 1.20.0 for model diagnostics.
- Deployed `reference-person-detect.py` and standalone decoder test script to `D:\services\kemokem-person-detector`. Decoder fixtures passed (3/3), `pip check` passed, and a real ONNX Conv execution trace showed `CUDAExecutionProvider` on the RTX 3060 (CPU fallback was detected and corrected by adding Windows DLL search directories).
- **Still missing**: an approved commercially licensed person-detector ONNX model in `D:\services\kemokem-person-detector\models`, a real-video person-detection acceptance test, and the matched Windows scanner/worker release deployment. No production feature flag or service environment variables enabled yet. Keep PR #133 open until these gates are satisfied.
- After commercial model approval, configure the _existing_ scanner agent, not a new service: `KEMOKEM_PERSON_PYTHON=D:\services\kemokem-person-detector\.venv\Scripts\python.exe`, `KEMOKEM_PERSON_SCRIPT=D:\services\kemokem-person-detector\reference-person-detect.py`, `KEMOKEM_PERSON_MODEL=<absolute approved model path>`, `KEMOKEM_PERSON_DEVICE=cuda`. Set the Guardobox opt-in flag only after on-device acceptance.

## Commercially usable detector provisioned on RTX 3060 (2026-12-29)

The P1 runtime additionally contains RF-DETR Nano (`rfdetr` core package, not the `plus` extension), an Apache-2.0 COCO person detector. The official, MD5-verified `rf-detr-nano.pth` checkpoint is stored locally at `D:\services\kemokem-person-detector\models\rf-detr-nano.pth`. Native PyTorch CUDA 2.11.0+cu128 and TorchVision 0.26.0+cu128 run on the RTX 3060; no fallback to CPU is permitted with `KEMOKEM_PERSON_DEVICE=cuda`. RF-DETR is selected by the `.pth` suffix and reports `PyTorchCUDA`. An approved 84-channel ONNX model remains a separate optional alternative.

A direct detector smoke test on an existing locally stored 32-second video returned `PyTorchCUDA`, 64 sampled frames and 64 detections, with 2 visible persons in some sections. This is a technical execution test, _not_ a ground-truth accuracy benchmark or production end-to-end scanner acceptance. Zero-person and side/back/multi-person benchmark clips still need the full worker protocol tested. Model files and license notices must remain separately managed; weights are not committed to Git.

Prior runbook statements requiring commercially approved YOLOv8/11 weights are superseded by this Apache-2.0 RF-DETR Nano choice. The scanner's `KEMOKEM_PERSON_MODEL` should point to the `.pth` checkpoint above. No new agent or local server is required, and the production feature flag stays disabled until the matching worker bundle has been staged and accepted.

## Completed isolated worker acceptance (RTX 3060)

A matching Node 22 `kemokem-video-worker.cjs` was successfully bundled and copied to `D:\services\kemokem-person-detector\kemokem-video-worker.cjs` as a **staged copy**, not an overwrite of the live scanner agent's worker binary. Bundle checksum was verified after transfer. A private isolated job with the same version-1 `referenceOnly:true,personDetection:true` manifest structure and SHA-256 cache succeeded end to end on the 3060: FFmpeg decoded a 2-second no-person MP4, RF-DETR Nano returned `NO_PERSON`, `PyTorchCUDA` and four evaluated frames, and the worker emitted the verified analysis result with `referenceOnly:true`. Temporary test video, cache and job files were cleaned up afterward. The model's Apache-2.0 LICENSE text is stored beside the checkpoint.

**Still pending before production:** install the matched worker into the _existing_ scanner's configured path, configure its four `KEMOKEM_PERSON_*` variables and then restart that same agent once; perform a signed Guardobox-to-Windows analysis job using the live configured root; verify the new result in the Kemokem approval UI and benchmark tracking accuracy across real footage; only then enable `KEMOKEM_REFERENCE_PERSON_DETECTION=1`. PR #133 remains unmerged/undeployed. The staged local worker test does not substitute for the signed network path.
