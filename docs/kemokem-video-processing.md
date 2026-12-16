# Kemokem Video Processing

## Topology

Ubuntu retains campaign state, media authorization, the job lifecycle, and final playable MP4s. The selected Windows scanner agent runs the same Smart Edit media core as Ubuntu using Node.js and FFmpeg. The operator may select CPU, NVENC or automatic encoder detection. Only one remote render runs per agent. The separate creative pass shares one Remotion composition between browser preview and server rendering.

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

The cache limit is a target enforced during preparation, not a strict disk quota; job inputs can temporarily exceed it. Interrupted transfers retry whole files, not byte ranges. Failed job scratch/logs may require manual cleanup. Only managed cache entries are evicted. Shared scheduling with VoiceStudio or other GPU jobs is not implemented; avoid overlapping heavy workloads. Server-side Remotion is a separate creative pass over a validated original or optimized export.
Before enabling Windows processing for production: merge the prerequisite UGC playback/audio fix, deploy the application and updated agent, verify Windows path handling and actual NVENC availability, run Analyze and Apply on a small real campaign, verify output duration/audio and indexing, then verify Ubuntu playback with Windows offline. Exercise cancellation and interruption recovery. The synthetic CPU test and cross-compiled binary are not a substitute for this live Windows test.

## Creative post-production (Remotion)

Final Edit → Creative post-production: select a completed original or optimized MP4, apply a preset or saved creator template, edit frame-timed overlay tracks, captions and beat markers, then render. The render produces a separate immutable creative export and stores the resolved composition with that export. Restoring a composition does not overwrite the source. The renderer receives only authorized local media through the existing checksum cache. Captions are transcribed against the completed source audio; background music may reduce accuracy. End cards occupy the tail of the existing video and do not extend its duration. Review every generated caption, CTA and statistical claim before publishing.

Windows: install the matching repository checkout with Node 22 and run pnpm install --frozen-lockfile (including dev dependencies, which supply Remotion renderer and bundler). Set the existing scanner-agent process environment:

    UGC_CREATIVE_RENDERER=<absolute path to checkout/apps/web/creative-renderer/render.mjs>
    UGC_CHROME=<absolute path to local Chromium or Chrome headless shell executable>
    UGC_WHISPER_PYTHON=<absolute path to Python 3.11/3.12 environment>
    UGC_WHISPER_MODEL=<absolute path to local faster-whisper CTranslate2 model directory>
    UGC_WHISPER_DEVICE=cpu

Provision faster-whisper in that dedicated environment (for example faster-whisper==1.2.1) and download/verify the selected model separately, then point to its local directory. For CUDA transcription choose cuda only after confirming the CTranslate2 CUDA/cuDNN requirements and GPU availability. Models are never downloaded by a render job. Ubuntu worker image includes Chromium and the Remotion runner; for local transcription provision a compatible Python environment and model and expose the same variables to that worker. No speech model is bundled. The creative renderer now uses the selected encoder too. NVENC requires a successful FFmpeg preflight and Remotion hardware-encoder probe; automatic mode can retry CPU on a hardware-specific failure. Required NVENC never silently falls back. Ubuntu stays CPU.

Preflight: run node apps/web/creative-renderer/smoke.mjs with UGC_CHROME set. Test actual speech transcription with the chosen local model, then compare the browser preview (guides disabled) and downloaded MP4 at several frames. The browser and renderer share layout, font files, caption grouping and timing; browser video decode and final H.264 encoding may still differ. Beat markers use spectral-flux novelty, autocorrelation tempo estimation and beat-phase tracking with local onset refinement; weak periodicity produces no markers. Review mixed speech/music and tempo changes. Creator-specific templates omit campaign photo IDs; add approved images after applying a template. The visual editor supports bounded declarative tracks, layer ordering and validated portable template JSON import/export. Arbitrary JavaScript execution is deliberately not supported. Review applicable Remotion licensing for your commercial usage.

The creative worker stages the source MP4 (up to 160 MiB) and selected photos, runs local transcription/onset analysis when requested, renders and verifies the final file, and requests indexing using the same processing root and existing durable run. The renderer caches a code-only bundle keyed by composition source, dependency lockfile and platform. Each job receives a separate copy and its own private assets. First render or a code change rebuilds the bundle. Set UGC_CREATIVE_BUNDLE_CACHE to a persistent writable private path if desired. Windows remote stages include actual Remotion rendering progress; Ubuntu fallback exposes the coarse creative-rendering stage. Do not enable production until the agent, migration, local model and Windows acceptance tests pass.

### Windows provisioning and verification

From the matching checkout, run the dedicated PowerShell script apps/web/creative-renderer/provision-whisper.ps1 (default multilingual small model, CPU; optional -Model medium or -Device cuda). It creates an isolated Python 3.12 venv under LOCALAPPDATA, downloads model files from the named Systran repository, tests model loading and prints the three agent environment variables. It does not change the agent service, VoiceStudio or shared Python. Set the printed variables on the existing agent and restart it after the upgrade. CUDA requires compatible NVIDIA libraries. Run the existing smoke test and actual speech transcription on the worker. In Final Edit, use Preview / final frame comparison to inspect the saved composition and encoded export at matching frame indices, with guides disabled. The browser and real campaign still require acceptance.

UGC clean exports: the workspace no longer injects a default disclosure overlay or reserves opening frames for it. Explicit assembly API text remains optional; users can add their own creative text overlays. Existing baked-in exports require reassembly from source shots. Publication disclosure controls remain separate and unchanged. Deploy the matching Windows worker bundle with the server.

### Professional Caption Studio (candidate)

UGC Studio → Captions (adjacent to Final Edit) selects a completed uncaptioned UGC export. Generate captions independently from rendering: the Windows agent returns a validated JSON-only transcript, without publishing a duplicate MP4. The workspace saves up to 30 source-ID-specific drafts per campaign (2,000 words, 120 seconds per source, 30 fps). A new source gets a separate draft; style changes never call Whisper. Regeneration is explicit and replaces the selected source's words after confirmation. Speech language can be auto, English, Hindi or Punjabi. Punctuation comes from Whisper; all words, frame indices, phrase boundaries, emphasis and per-word colors are editable. SRT import estimates word timing uniformly within cue bounds; SRT export preserves grouped cue timings. Original/optimized and uncaptioned creative exports are supported; already-captioned outputs are excluded from the picker.

The 17 standard presets share a deterministic Remotion CaptionLayer (spring, moving pill, kinetic layout, progressive reveal, typewriter, underline, gradient, glitch etc.). Fifteen bundled font families include Noto Sans Devanagari and Gurmukhi. Typography has per-style controls and automatic measured fitting, with actual installed font weights used where available. Drag the caption anchor or use its keyboard arrows; safe zones are preview-only. Save draft persists to the workspace. Creator-scoped custom presets and default are stored using the existing database template library (no migration). Caption-only render uses the same preview component, source soundtrack, Windows processing engine and NVENC preference, returning a distinct MP4. No H3 rerender or automatic AI disclosure. Existing vertical UGC exports only; standalone library/upload and arbitrary aspect ratio are not part of this milestone.

Deploy matching web/API/worker images, updated Windows scanner executable and standalone worker bundle, and update the **actual configured Windows renderer checkout** including frozen-lockfile dependencies. Restart the existing agent once through its scheduler, not a second process. Prior agent rejects transcript-only receipts (no MP4); update is mandatory. Verify real multilingual speech, actual font shapes, live drag/preview, saved drafts, all 17 animations, NVENC and indexing with the YSL campaign. The CPU Whisper runtime previously installed remains adequate. Depth Layer/segmentation and other P1/P2 features are deferred.

### Caption Studio P1

The existing UGC Captions page adds per-word animation overrides (inherit, none, pop, slide, bounce, shake, spin, fade), frame-dependent motion blur and a deterministic SVG emoji/icon library. Icons are embedded renderer components rather than OS-dependent emoji fonts or downloaded images. Motion blur is a short movement-dependent visual blur, not multi-sample camera motion blur. All existing 17 presets continue to work.

The Language panel supports a reusable spelling dictionary (up to 60 entries), local Whisper vocabulary hints on explicit transcription and exact-token post-transcription corrections without retiming. Dictionary changes can be saved in creator presets; preferred words are hints, not guaranteed pronunciation recognition. Filler candidates are detected with a conservative lexical list and can be hidden/restored from captions without editing audio. Translation is a separate timed phrase track: original only, bilingual, or translation only. Translated SRT import/export is local. Optional translation uses the existing configured Gemini metadata model, allowance and credentials, only after explicit confirmation; only text is sent, never audio or video. Languages: English, Hindi, Punjabi, Spanish, French, German. Source word edits or hide/restore clear the translated track so old translations are not silently reused. Review translated text before export; translated phrases do not claim word-level speech timing.

Typography accepts a single licensed WOFF2, TTF or OTF up to 256 KiB per design (WOFF2 recommended), explicitly confirmed by the user, header/size checked and loaded through Chromium FontFace. Embedded font bytes travel in the private draft/preset/recipe; existing aggregate workspace and signed-job size limits apply. No font file is fetched from the network. Indic fonts remain the script fallback. Choose main words, emphasis words, or both.

Render & Download submits the same caption render job, records that exact run and campaign, and triggers a same-origin attachment download only after the matching successful export is available. Keep the workspace page open for automatic download; if the browser blocks it, the finished MP4 remains in Captioned exports. Render-only and download-existing actions remain available. No database migration or Go agent protocol change; deploy the updated server, Windows standalone worker and configured renderer checkout together. Depth Layer and unrelated P1/P2 sections remain excluded.

### Lightweight caption and creative previews

The gallery uses 17 small renderer-generated WebP thumbnails instead of mounting 17 Remotion players. One explicitly requested animation sample may play at a time. Desktop live previews load when visible; installed PWAs, mobile/touch devices and reduced-motion mode require an explicit Load preview or transcript seek. Unload releases the player. Hidden pages pause live playback and unmount gallery samples. The shared renderer dynamically imports required font faces and awaits loading before rendering. General Creative Editor uses the same preview policy; frame comparison keeps original-quality media.

Lightweight playback prepares a private, cached aspect-preserving 360p H.264 proxy on the Ubuntu API host with a bounded FFmpeg process, retaining frame timing and copying audio. A 35-second encode timeout, 125-second duration limit, 512 MiB source limit, and 16-entry/128 MiB in-process cache bound resource usage. Original-quality fallback remains available. Downloads and final render recipes still use the original media, never the proxy. Idle post-production workspace polling slows from three to twelve seconds, and unrelated periodic voice/H3 refreshes pause; active production keeps the three-second workspace polling interval. No database migration.

Validation: all 38 rendered acceptance frames (17 presets and Hindi/Punjabi cases, two frames each) matched the pre-optimization renderer exactly. Full-resolution P1 smoke render and 20 targeted caption/media tests passed. Real installed-PWA acceptance and full CI remain necessary before declaring production ready.
