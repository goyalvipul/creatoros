# Kemokem Video Processing

## Topology

Ubuntu retains campaign state, media authorization, the job lifecycle, and final playable MP4s. The selected Windows scanner agent runs the same Smart Edit media core as Ubuntu using Node.js and FFmpeg. The operator may select CPU, NVENC or automatic encoder detection. Only one remote render runs per agent. Browser Remotion preview is unchanged.

## Windows installation

Build from the matching application checkout:
pnpm --filter @creatoros/api exec tsup --config tsup.video-worker.config.ts
pnpm agent:build
Deploy the resulting scanner agent Windows binary and kemokem-video-worker.cjs from apps/scanner-agent/dist to a stable application directory on the processing computer. Preserve the existing agent configuration, enrollment and scheduled task; do not run a second scanner. Install Node.js 22 and FFmpeg/ffprobe with drawtext and, for GPU mode, h264_nvenc support and a compatible NVIDIA driver. The agent's process PATH must include FFmpeg/ffprobe.
Configure the existing agent process environment:
KEMOKEM_VIDEO_PROCESSING_ROOT_ID=<indexed KemokemProcessing storage root UUID>
KEMOKEM_VIDEO_NODE=<absolute path to node.exe>
KEMOKEM_VIDEO_WORKER=<absolute path to kemokem-video-worker.cjs>
Restart the existing agent using its normal service or scheduled task. The root must already be granted to that agent. Do not point this at an arbitrary directory.
In Settings > Kemokem Video Processing, choose the Windows machine and indexed KemokemProcessing folder, choose Auto encoder, set the cache target and retention, and save. Ubuntu is the safe default until configured. Fallback is optional and only permitted before remote dispatch.

## Media and progress

Each input is identified by SHA-256 and size. Ubuntu authorizes and reads the source, then checks the worker cache and optionally a same-worker indexed exact-hash source before uploading missing inputs. Cache hits avoid a duplicate transfer to the processing worker; this does not yet eliminate the original source read to determine its checksum. Final output is verified by SHA-256 and returned to Ubuntu, while the Windows root retains a published MP4 and receives a scan request. The private .kemokem-processing directory is excluded from scanning.
Analyze Footage and Apply Smart Edit display the selected worker, actual stage, transferred and reused bytes, and final encoder. The UI continues polling persisted job state. Cancellation requests the remote worker to stop and waits for acknowledgement. No silent CPU fallback is permitted after dispatch.

## Boundaries and rollout

The cache limit is a target enforced during preparation, not a strict disk quota; job inputs can temporarily exceed it. Interrupted transfers retry whole files, not byte ranges. Failed job scratch/logs may require manual cleanup. Only managed cache entries are evicted. Shared scheduling with VoiceStudio or other GPU jobs is not implemented; avoid overlapping heavy workloads. Server-side Remotion export is not included.
Before enabling Windows processing for production: merge the prerequisite UGC playback/audio fix, deploy the application and updated agent, verify Windows path handling and actual NVENC availability, run Analyze and Apply on a small real campaign, verify output duration/audio and indexing, then verify Ubuntu playback with Windows offline. Exercise cancellation and interruption recovery. The synthetic CPU test and cross-compiled binary are not a substitute for this live Windows test.
