# Creative Studio — Face Refinement (experimental)

Independent post-processing of uploaded or Library footage using the supplied masked H3 face graph.
Choose a 24 GB worker, a video and a canonical identity image (not needed for upscale only).
The three modes are face only, face then upscale, and upscale only. Natural defaults: denoise 0.35,
blend 0.85, 768 crop, VOSR2 facial enhancement, CRF 16, stored upscale factor 1.5.

Source bytes are retained under the organization/job attachment folder. The worker uses the existing
H3 queue and worker lock; face jobs are identified by their faceRefine settings. The server probes and
splits source frames at detected cuts and bounded chunk lengths, pads only the temporary H3 input,
verifies uploaded bytes, trims padded output, joins lossless intermediates and remuxes original audio
streams without transcoding. Final frame count, dimensions, rate and audio stream count must match
the selected output before success. Audio packets are also compared using stream-level SHA-256. Original and final files are independently accessible through
owner-only endpoints. VOSR2 accepts integer scales: fractional targets are obtained from its 2x
output with a Lanczos resize.

Initial limits: constant-frame-rate, unrotated square-pixel 8-bit SDR yuv420p, max 180 s and 250 MB;
MP4-compatible audio streams required. No silent fallback for unsupported input or failed output.
Requires FFmpeg/FFprobe on API and worker, VHS, H3 face tracker, SAM3.1, MVEx mask nodes, H3 weights
and VOSR2 on the selected ComfyUI machine. SageAttention and sparse attention patches are removed.
Stop finishes the current chunk then stops; retry resumes remaining chunks. No publishing.
The selected worker is checked for required nodes and advertised model choices before queueing.
Confirmed no-face tracker errors preserve the source core (or run upscale only in combined mode).
Within shots, chunks share 12 context frames on each available side; only core frames are retained.
This avoids double exposure from blending but does not guarantee visually invisible transitions.
Creator selection resolves the saved primary effective identity server-side. The Long Videos action
opens the tab with a materialized local take, without browser download/reupload. For automatic
Library import select a creator and an active indexed scanner root; the existing reference-video
import currently accepts MP4 up to 50 MB, 4096px per side and at most one audio track. If saving
fails, the verified final remains downloadable. The job tracks Library status separately.
Successful scratch cleanup is automatic; terminal jobs can manually remove disposable scratch
without removing source, identity or retained retry parts. No expiry policy or remote ComfyUI
scratch deletion is implemented yet. GPU behavior and installed custom-node compatibility must
be checked with a short source first.

Local FFmpeg smoke tests (without GPU refinement) exercised H3 padding for 24/25/30/29.97 FPS inputs and verified byte-identical AAC audio packets when remuxing a previous Kemokem clip. This is not an end-to-end ComfyUI test.

## H3 Fixed-3 baseline and adaptive processing (v2)

New jobs default to the original tested refinement settings: Pika 8-step, BlockSparseAttention sol-attn (tau 1.3, start 0.2, end 1, min 12288, extra 256, exact_kv_and_rows), no SageAttention, denoise 0.50, blend 1.00, fade_out, no explicit tracking reference, absent shots off. The reference still conditions the refinement model. Natural and identity-aware presets are experiments. Output quality and original audio verification remain unchanged.

Adaptive planning retains each continuous shot in one pass if it fits the initial 243-frame face-only budget (about 10 seconds at processing cadence 24 FPS); VOSR2 full-frame modes use lower resolution-aware limits. Longer shots use bounded within-shot context. Explicit single-pass mode rejects oversized sources instead of silently splitting. Explicit CUDA/HIP memory errors can trigger bounded subdivision of only the failed core, without changing image quality parameters. This is a heuristic, not a hardware benchmark. Actual GPU validation is required. Exact accepted ComfyUI prompts and execution snapshots are stored on the job; the JSON export includes graphs for every accepted attempt and the selected seed. The standalone graph differs from the supplied generation-plus-refinement graph at its inputs, outputs and runtime orchestration.

## Agent-local media execution (opt-in)

Register the exact ComfyUI input and output directories as separate active scanner roots on the rendering machine. Set KEMOKEM_FACE_INPUT_ROOT_ID and KEMOKEM_FACE_OUTPUT_ROOT_ID in that scanner agent's service environment; install the new agent binary and restart it. On the API and worker set FACE_AGENT_ROOTS to a JSON object mapping each GPU worker UUID to {"inputRoot":"scanner-root-uuid","outputRoot":"scanner-root-uuid"}. The mapping is explicit, not inferred from GPU names or untrusted paths. No ComfyUI upload-limit change is needed for agent-staged videos. Keep the input scratch directory accessible to ComfyUI and exclude kk_face_* temporary files from normal Library scan if desired.

Browser uploads no longer contact ComfyUI at selection time. For mapped jobs the original source is still snapshotted server-side for analysis, immutable preview and final verification. The agent copies a same-device indexed source locally and verifies the checksum, or receives the original bytes once for remote sources. Fixed-purpose signed recipes prepare chunks, trim refined parts and assemble with source audio on the GPU host. Final output is transferred once to the server for validation and the existing Library/preview pipeline. Job-private scratch is removed after successful validation; failed/cancelled local jobs retain their files for diagnosis/retry. Agent configuration, output path and execution must be validated on a real GPU. Unmapped jobs retain the existing HTTP path with more efficient lossless encoding and explicit 413 diagnostics. The 250 MB source admission limit remains. Verified final files can be saved to Library up to the agent's 4 GiB limit, with local copy on the same host or streamed transfer to another scanner, without re-encoding.

### Stabilization and retention

Failed/cancelled face jobs retain retry scratch for seven days. After expiry the worker removes only job-owned intermediates, resets the chunk index, and preserves the original source and identity. Retry after expiry starts again from the original. An unreachable agent is retried by later maintenance; active jobs and completed Library assets are never expiry targets. Windows agent update and actual GPU smoke test must be performed on the paired host, not on a cloud CI runner.

### RTX 3090 rollout and smoke test

1. Verify that the GPU queue is idle. In Storage & Devices, add the exact ComfyUI input and output folders as active roots on the paired 3090 device. Obtain their root UUIDs and the GPU worker UUID from Settings/API. Do not guess the path or map a different machine.
2. After checks pass, build the Windows agent with `pnpm agent:build` or use the Windows validation workflow artifact. Stop the existing agent service or its specific scheduled task, back up its executable, replace only that binary, preserve the pairing data directory, configure the two root environment variables for its actual launch context, and restart it. Verify the new version and healthy agent at port 7755; do not re-pair or stop ComfyUI unnecessarily.
3. Set `FACE_AGENT_ROOTS` in the server deployment environment using the verified UUIDs; recreate API and worker to load it. Verify the input and output roots belong to the same online device.
4. Use Retry remaining on the prior 413 job. Verify that the submitted graph loads `kk_face_...mp4` locally, not an HTTP video upload. Check the completed output's resolution, FPS, frame count, and original audio. Test one Library source on a second agent and a final result larger than 50 MiB. Check Library playback and duplicate-safe save. CI uses fixture video and loopback HTTP, not the actual GPU or network.
5. On any failure, stop new face jobs. Preserve original video, identity and completed output. Restore the prior binary/config or remove the mapping and recreate API/worker to return to legacy mode; do not remove the stored pairing. Do not run two agents on the same port.


## Face Refinement workspace UX refresh

The standalone HTML mockup is a design reference only. The application uses the existing API, Library
records, worker selection, creator identity and job video endpoints. It does not embed the mockup,
remote CDN scripts, sample portraits, synthetic queue state or invented processing parameters.

- Desktop: compact scrollable setup rail, prominent queue action, actual before/after inspector
  above filterable job history. Smaller screens use a single-column layout.
- Theme: forest-green queue action, existing accent for selected references and controls, semantic
  status colors, dark video transport. Existing light/dark shell stays intact.
- Library / Upload tabs show real indexed files and accept drag-and-drop. Browser guards reject
  zero-byte and over-limit direct uploads; server validation remains authoritative. Original
  cross-worker staging, custom references and Long Videos scene handoff remain supported.
- Denoise and blend have paired range and numeric inputs. All existing options, ranges, defaults,
  conditional settings and queue payload fields remain unchanged.
- Actual comparison uses HTML video endpoints, native controls in side-by-side mode, linked
  playback, split position slider, centered 2.5x zoom, scrub, loop and approximate frame seeks.
  Zoom is centered, not face-tracked. Browser seek accuracy is not frame-exact.
- The footer reports local input selection only; the existing server admission performs the
  actual GPU preflight. No fake GPU health or preflight results are displayed.
- Existing stop, retry, execution JSON, first submitted graph, Library save/open, final download
  and scratch cleanup operations remain available.

Acceptance: compare all three modes, all preset and advanced choices against the previous
component; check actual submitted payload, workspace identity, custom reference, upload and
Library source, long-video handoff, cross-worker staging, failed/queued/succeeded job filters,
both video orientations, comparison playback/seek/loop, graph downloads and Library save.
Verify desktop at 1440px and 1024px, mobile at 390px, keyboard and dark mode. Run repository
formatting, lint, types, unit, integration, E2E and security checks before merging. Live GPU
and media playback require separate acceptance; no production job is triggered by this UI change.
