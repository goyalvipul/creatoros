# Universal Reference Video Intelligence — P2/P3 initial rollout

This is a stacked follow-up to PR #133 (P0/P1). It is intentionally **opt-in and analysis-only** until P4 H3 target masking/replacement is tested.

## Actual tools by stage

| Stage                            | Running implementation                                                                                                                               | Future enhancement / boundary                                                                                                                                                              |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Ingest and transport             | Existing Telegram downloader, validated MP4, signed SHA-256-scoped Windows agent cache                                                               | No duplicate public downloader, agent or streaming port.                                                                                                                                   |
| Frame/scene analysis             | Existing FFmpeg, contact sheets and change-point candidates                                                                                          | Scene cuts from luminance are provisional, not semantic segmentation.                                                                                                                      |
| P1 person detection              | Commercially usable RF-DETR Nano (Apache-2.0) with PyTorch CUDA on RTX 3060; alternate licensed YOLO-compatible ONNX via ONNX Runtime                | 2 Hz person boxes and confidence; not face recognition or human identity.                                                                                                                  |
| P2 per-shot person association   | Deterministic IoU + centroid-distance, time-gated association using P1 boxes. Reset at all scene cuts; no guessed re-identification.                 | Upgrade to licensed ByteTrack/BoT-SORT with quantitative benchmark before relying on longer occlusions or cross-cut re-ID.                                                                 |
| P3 owner approval                | Kemokem Integration Activity → analysis → shot-wise person selection, reference image bounding boxes and motion-only approval for no detected people | Telegram sends a direct deep link to the owner-scoped approval screen and acknowledges a saved choice; interactive Telegram buttons and target cropping/segmentation are not yet included. |
| P4 H3 replacement (not included) | Existing separate face-first-frame and protected motion workflows unchanged                                                                          | Consume approved subject IDs, create per-subject masks, preserve other persons, enforce canonical creator identity and rollback on failed output.                                          |

## Approval invariants

- A human must approve **exactly one** tracked subject per occupied shot. Empty shots do not fabricate a person. The completely no-person case is explicitly approved as motion-only.
- Track IDs are scoped to a shot (`s1-p1`, `s2-p1` are _not_ the same identity). A face, body silhouette, or outfit cannot be trusted across a cut automatically.
- The server validates selected IDs against the source-SHA-bound analysis under an OWNER-scoped row lock. Approval is immutable for an analysis and does not trigger rendering. A new selection requires a new analysis request.
- No source performer video or identity is passed to H3 by this module. Production creator selection/face locking remains governed by its existing rules.

## Remaining work before calling P2/P3 production-ready

1. Merge and deploy PR #133 and this stacked PR, install matching Windows processing worker bundle on the existing scanner agent, and opt in to reference person detection.
2. Validate against real 0/1/multi-person and side/back views, repeated crossings, occlusions and cuts. Measure ID switches and verify box overlays align with actual frames.
3. Add Telegram-native inline choice / callback acknowledgement with explicit owner authorization and durable resumability if chat-side approval is required. The current approval is in Kemokem.
4. Integrate approved subject motion and masks into generation under P4. Do not confuse metadata approval with working H3 selective replacement.

Existing long-video input limits (20 MiB reference-only, 30-minute analytical budget) remain and require a separate scale-up design.
