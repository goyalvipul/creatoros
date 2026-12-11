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

Select **Design a voice from a description**, choose a compatible paired Windows worker, enter the description and script (script up to 4000 characters), set speed, confirm authorization and Generate audio. There is no Kemokem-specific description character limit; normal HTTP request-size and installed model/API constraints still apply. Descriptions are sent intact rather than silently truncated. Creator and project are not required or modified. Standalone history retains the description, script, speed, progress and downloadable WAV. Saved profiles and creator-bound automated narration remain unchanged.

The corrected Windows agent reports design protocol 2 and explicit compatibility status. It performs non-generating local GET discovery of the installed OpenAPI speech schema, API version, VoxCPM2 and saved-profile inventory. It recognizes the **description** field (including local schema references and allOf wrappers), not instruct or instructions. Missing schema, missing speech route, missing description, and failed model/profile discovery are distinct diagnostics. API admission and dispatch require the corrected protocol and a fresh compatible report; old positive reports do not qualify. The agent repeats discovery before synthesis. The exact request uses model=voxcpm2, voice=default (upstream reserved alias, not a saved profile), description, input, response_format=wav and speed. No bare-speech retry, saved-profile substitution, external endpoint or provider fallback. Schema compatibility does not prove that the installed engine honors the description; physical listening tests are mandatory before production use.

The web diagnostics show scanner version from the paired device heartbeat, design protocol, local API version from OpenAPI info.version, availability, free GPU memory and report timestamp. **Check connection (no generation)** refreshes the latest signed diagnostic report; the agent independently polls the local API periodically, so this button does not directly force a new agent poll or submit an audio job.

Deployment: rebuild API and web FIRST (the prior strict poll schema rejects the new report fields), then install/restart the updated paired Windows scanner agent on the RTX 3060. No database migration. Do not reinstall VoiceStudio merely because an old scanner protocol is reported. Verify the new protocol appears in Creative Studio, and if description is missing, inspect the installed local OpenAPI schema before deciding whether VoiceStudio itself needs upgrading.

Release gates:
- Run TypeScript and Go tests/CI; confirm saved profile synthesis works with both old and updated scanner agents.
- On RTX 3060, check connection without starting synthesis. Verify the reported API version and description support and verify that a stale or legacy report cannot admit a design job.
- Generate two contrasting original voices with the same short text, including a description longer than 1000 characters. Listen to confirm the description is honored and no saved voice is selected. Confirm full description is retained in history/reuse and no profile, project or publishing record changes.
- Verify playback/download, queue contention, cancellation, confirmed model unload/VRAM recovery, noise reduction, and conservative blocked behavior on an ambiguous response. No silent provider fallback.
- The physical compatibility and listening checks are not completed by static tests.

References: https://voicestudio.sh/docs/api-reference/audio and https://github.com/debpalash/VoiceStudio/blob/main/backend/api/routers/openai_compat.py.


## Project WAV export (candidate)

VoiceStudio project export candidate: new project-linked completed WAVs are automatically exported by the worker to the unique active Windows scanner root `D:\\VoiceStudio\\sounds`, in `project-<project UUID>` directories. The signed scanner upload can create only one generated WAV project directory; no existing file is overwritten. The enhanced WAV is registered as a project-linked Library asset and verified by checksum after reading it back. Production → Assets lists project recordings, playback, export state and Library links. Offline/missing/ambiguous roots wait; uncertain transfers require review, never blindly retry. Original and server playback copies are retained pending explicit retention migration; locked voice profiles and existing records remain untouched. Rebuild API, worker and web and update the scanner agent before acceptance. No deployment or live transfer claimed.

