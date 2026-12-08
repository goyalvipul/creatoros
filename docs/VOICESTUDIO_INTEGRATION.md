# VoiceStudio native Windows agent integration — draft

This supersedes the previous custom ComfyUI node approach in PR #29. No CreatorOS checkout,
Python node, separate Windows service, or VoiceStudio network exposure is required. Update the
existing paired scanner agent using the normal Kemokem agent distribution. VoiceStudio must run
on that PC at 127.0.0.1:3900. The agent polls the signed device-bound API and calls only the fixed
loopback VoiceStudio API. Qwen remains an explicit alternative, not an automatic fallback.
Creative Studio defaults to VoiceStudio. The selected PC must map uniquely to a paired Windows
device using the existing private GPU worker address and the device's reported host/addresses.

## Queue and GPU safety

VoiceStudio uses the existing generation_jobs table and the same gpu_workers row lock used by
H3, LTX and Qwen. The claim checks paused Resource Manager, all running GPU jobs, local images,
the existing ComfyUI video queue (including external queued/running video), profile revision,
and actual free NVIDIA memory. No speech is sent while any of those checks block. A video
running on a different physical GPU does not block speech on this GPU. If the video queue is
unreachable, or a prior model remains resident and free memory is insufficient, audio stays queued.
Speech itself does not run through ComfyUI. Avoid direct/manual GPU workloads outside Kemokem's
resource reservation; the app cannot enforce a system-wide GPU mutex over arbitrary processes.

After a completed speech response the agent calls POST /model/unload/sidecars, confirms the model
list is empty, and verifies nvidia-smi free memory is at least 8192 MiB and within 512 MiB of
the pre-synthesis reading. It retains the reservation until a signed result is persisted.
Timeout, crash, lost claim response, ambiguous synthesis or failed cleanup leaves RUNNING and
blocks subsequent Kemokem workloads on the worker. A durable local inflight marker and result
spool prevent speech replay. Only identical terminal results are idempotently acknowledged.
No automatic timeout-release or Qwen fallback. The current draft deliberately lacks an owner
recovery UI for ambiguous claims: do not release a reservation by deleting a marker alone.
A controlled recovery procedure/endpoint with proof that the worker and VoiceStudio are idle is
a release gate.

## Manual pilot

1. Apply migration 0074 through the usual deployment, and update the existing Windows scanner
   agent binary through the existing installer/update procedure. No repository copy on Windows.
2. Start VoiceStudio with VoxCPM2 installed, save approved voice profiles. The agent discovers
   the non-demo profiles and metadata fingerprint. Back up exact approved voice WAVs/transcripts;
   a metadata revision does not fingerprint external reference recording bytes.
3. Creative Studio > Audio > VoiceStudio (preferred). Choose the RTX 3060 worker, project,
   profile and script; confirm rights. Qwen remains available as an explicit tab.
4. Verify queue behavior with a video already rendering on that same worker. After video ends
   and free memory returns, speech starts. Observe before/after VRAM and model list.
5. Successful WAVs (up to 16 MiB per request) are validated, stored in the server attachments
   volume and accessible through the existing authenticated audio preview/download. With a project
   selected, the WAV is also attached as narration; this does not mutate publishing variants.
   Native scanner-indexed media assets and direct H3/LTX attachment handoff are follow-up work.
6. Test a different saved voice and ensure Qwen still works explicitly. Do not run the
   VoiceStudio desktop synthesis concurrently with Kemokem jobs.

## Release gates

Full CI, build/update of the existing Windows scanner agent, signed API tests, live physical
GPU queue and unload tests, connectivity loss/restart, result replay and blocked recovery.
No automated Agent Studio voice selection, creator default mapping, speech preparation,
or video lip-sync acceptance yet. Do not enable unattended VoiceStudio production or publishing.

## PR #27 — Creative Studio and Agent Studio

The dedicated VoiceStudio tab uses the live creator catalogue and existing project picker/create flow, explicit saved voice, worker, script, speed, rights, queued cancellation, current result and creator history. Audio (Qwen) remains separate. The owner API and H3 V2 Agent Studio AUDIO_PREPARATION use the same VoiceStudio queue and mandatory cleanup. Workflow settings snapshot a creator-bound voice ID/revision and separate narration GPU, so H3 can render on another GPU. Existing Qwen configurations remain compatible. Workflow audio is measured/padded and imported using the existing indexed narration pipeline; longer speech blocks the render. Stop cancels queued narration only; in-flight synthesis must finish and unload. No unattended release until CI, physical tests and blocked-reservation recovery pass. Standalone audio-only and LTX narration workflow support remain outside the existing H3 V2 narration contract.

### Worker discovery diagnostics

The worker picker lists only agents reporting VoiceStudio capability; a single eligible worker is selected automatically. When none report in, show per-worker reasons (unmatched paired device, offline agent, no report, stale report, or unavailable loopback service). Do not hardcode a GPU model label or silently substitute another previously approved worker. Scanner service logs are in C:\ProgramData\CreatorOS\agent\agent.log. Restarting the old agent binary does not add the new capability; build and replace the paired scanner executable with the PR #27 build when validated.

## Automatic background noise reduction

Every completed VoiceStudio job (Creative Studio, owner API and Agent Studio narration) now runs the fixed CPU-only FFmpeg gentle-v1 filter in the shared API completion path, after valid WAV and confirmed GPU cleanup and before the output is made available. Filter: `highpass=f=80,afftdn=nr=8:nf=-45:tn=1`, PCM 16-bit WAV. No agent prompt, scanner update, additional GPU or user flag is needed. The API image already includes FFmpeg. Original and enhanced WAVs are retained separately for successful jobs; only the enhanced output is attached to the project and served through the normal audio endpoint. The job stores `noiseReduction`, original and enhanced checksums, and measured enhanced duration; the UI reports completion. Filtering is bounded by 30 seconds and the existing audio size limit; failure is terminal after confirmed GPU release, never silently publishes unfiltered audio. Previously completed jobs, reference audio and Qwen/music generation are unchanged.

Deployment: rebuild/redeploy API and web. Validate UI and agent narration with the same approved profile, playback/download/project attachment, unchanged duration, filter failure handling and result replay. Listening review remains required: noise reduction is not a guarantee of artifact-free audio.


## Standalone voice design (manual Creative Studio)

Select **Design a voice from a description** in VoiceStudio, choose a compatible paired Windows worker, enter the voice description (up to 1000 characters) and script (up to 4000 characters), set speed, confirm authorization and Generate audio. Creator and project are not required or modified. The standalone owner history keeps the description, script, speed, progress and downloadable WAV. Reuse script also restores the description. The saved-profile mode and creator-bound automated narration remain unchanged.

The new agent checks the installed VoiceStudio OpenAPI request schema for the fixed /v1/audio/speech JSON route's instruct or instructions property, reports capability, and dispatches VoxCPM2 with the documented default voice alias and the separate description field. No temporary profile, profile overwrite or external endpoint is allowed. An old agent does not advertise design capability. Discovery is a schema compatibility check, not proof of model behavior; verify the installed backend before enabling production. Generated voices are not identity locked and repeated synthesis may vary.

Deployment: rebuild API and web first, then update the paired Windows scanner agent. No database migration. Before merge/release, run CI and the scanner tests and perform a live test on the installed VoiceStudio version:
- Confirm the local OpenAPI schema supports the chosen instruction field and default voice alias with VoxCPM2; compare clearly different descriptions without any saved profile.
- Generate without a creator/project; confirm WAV playback, download, separate history and reuse after refresh. Check no profile or project was modified.
- Verify a saved profile still generates exactly as before and automated narration retains its approved profile requirement.
- Check unsupported/old agents block new design jobs, same-GPU video contention queues speech, and successful speech unloads sidecars and recovers measured VRAM before the existing denoise/validation path publishes the WAV.
- Check timeout/ambiguous response retains the reservation, queued cancellation, and no silent provider fallback.

Upstream references: https://github.com/debpalash/VoiceStudio/blob/main/docs/engines/voxcpm2.md and https://github.com/debpalash/VoiceStudio/blob/main/docs/agentic-voice.md.
