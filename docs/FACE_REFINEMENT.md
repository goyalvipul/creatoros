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
