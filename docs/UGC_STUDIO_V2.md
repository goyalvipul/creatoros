# UGC V2 production pilot

The V2 editor is separate from legacy campaigns. It consumes the proposed `kemokem-ugc/2.0-proposed` JSON, preserving independent H3 segments, photo inserts, asset registry and ordered per-shot reference roles. Current pilot supports vertical 9:16 and a bounded 120-second final assembly. Existing drafts are not migrated.

## YSL V3 acceptance sequence

1. Select Mehak, Creative Studio, UGC V2. Import `kemokem_import_v2.json`.
2. Expect five timeline shots, four H3 jobs, nine assets, five speech recordings and 32 seconds.
3. Match eight uploaded files by exact filename or choose from searchable Library; inherit and approve the canonical creator reference. Approve every asset before rendering. Ambiguous matches must be manually resolved.
4. Confirm rights, select workers and saved voice. Generate all audio (project is created on first generation). Check actual speech lengths.
5. Select a supported binding for each independent H3 shot: reference mode passes ordered references with no literal first-frame guarantee; i2v passes only the approved start image. Simultaneous literal start and multiple conditioning references have not been verified on installed worker. Inspect S04 first.
6. Review every take with sound, accept or regenerate individual shots. Original S02 photo does not use H3.
7. Select licensed indexed instrumental music and optionally room tone and spray SFX, set spray time against actual footage. Assemble MP4 and review. The pilot normalizes each source to 1080x1920 at 30fps, uses a small raster zoom for photo inserts, keeps rendered locked dialogue, replaces VO clip audio with narration and adds continuous audio tracks. It applies a simple opening disclosure and product caption, not a general arbitrary edit-plan interpreter.
8. Download final MP4 before leaving the page. The export is a synchronous bounded CPU FFmpeg request, not a durable job or automatically indexed project output. Do not publish unless reviewed.

## Current limits and deployment gate

- Local browser campaign state, server audio/H3 receipts; no cross-device draft synchronization. Keep tab open during admission/assembly. No automatic retries after uncertain admission.
- Asset changes after a shot job are blocked to avoid silently invalidating earlier approvals. Create a fresh campaign revision for source changes. Individual shots can be regenerated using the same approved inputs.
- API image count remains eight per H3 request. The plan can retain more planning/QA images. Explicitly choose a supported binding rather than silently dropping references.
- No direct OpenArt/cloud calls, automatic AI quality judgment, arbitrary timeline interpreter or automated publishing.
- No physical worker test has been performed. Verify real H3 reference semantics, VoiceStudio speech duration and FFmpeg availability, fonts and proxy timeout before rollout. Synchronous export is a pilot and should move to a durable queue for unattended production. CI formatting, lint, typecheck and tests are required before merge.

## Production workspace redesign

The UGC entry point opens V2 directly; the former legacy tab is removed, but its old local storage records are not erased. Existing V2 data is loaded under the same storage key. Storyboard, Assets, Audio, Queue and Final edit are separate views, with sticky production actions and a settings dialog. The timeline distinguishes H3 speech from narration/music/room tone/SFX; final mix is not an input.

Generate complete draft submits missing audio and missing H3 shots, polls the project-specific job list, checks dialogue source and output audio signal, then assembles an unapproved MP4. Missing/failed jobs or silent dialogue block this process. Previously successful recordings and takes are reused. Keep the page open: orchestration is browser-driven and polling is bounded to 30 minutes per stage; already submitted server jobs survive leaving the page. Stop cancels identifiable queued speech and scoped queued/running H3 jobs using existing cancellation guards; it cannot forcibly cancel running VoiceStudio jobs or an already executing synchronous assembly. Failed/defective takes can be individually regenerated. Music is optional.

Audio diagnostics use recorded job submission settings and ffprobe/FFmpeg decoded peak level, not inference from job status. They show the requested input and lock and observed signal; these do not prove executed graph conditioning, correct speech content or lip sync. Review playback manually. Backend assembly rejects missing or near-silent dialogue and narration. For preexisting shots, use Inspect audio to populate evidence without re-rendering. Full worker integration, formatting, lint, build and real GPU/export tests are required before deployment.

## Independent H3 audio and final edit routing

Each H3 shot selects one source (native/no input, VoiceStudio, or one uploaded/indexed Library file), an independent audio lock flag and an audio purpose. Native mode has no attached recording and no lock. Locked narration is supported as an experimental generation path; exact speech, waveform preservation, and visual behavior still require real worker review. Existing drafts default to locked VoiceStudio dialogue and post-production VO; no forced rerender or migration. Choosing a different generation route marks an existing shot for regeneration while keeping its earlier job and recording. Generate missing / changed shots can submit these explicitly changed takes.

Generation and Final edit timelines are separate. Final edit may retain clip audio, replace with narration, mix native clip audio under narration, or mute, with bounded per-clip and soundtrack gain controls. Do not mix the same VoiceStudio input twice; native audio may include unexpected speech, not separable ambience stems. Audio-only gain changes do not require H3 rerender. Photo inserts bypass H3.

New H3 jobs record the exact submitted editor audio timeline and lock state with the acknowledged ComfyUI prompt ID. Inspect audio compares this receipt with requested inputs and checks source and output signal. Old jobs lack dispatch evidence; the inspector labels that explicitly. The receipt verifies the submitted graph, not internal latent execution or exact lip-sync. Validate the YSL S04 locked narration on RTX 3090 before switching other campaigns. Synthetic FFmpeg mix/mute checks passed locally; full repo build, regression execution, CI and GPU integration remain required.

## Regenerating individual speech recordings

Use Regenerate audio beside a shot's audio player in Storyboard or Audio. A new VoiceStudio job uses the existing script and selected saved voice profile, with a fresh request ID; uncertain submission retries reuse the persisted request and parameters. The original recording remains active while the new take runs. Preview the new take, check the measured duration, then choose Use this take. Earlier recordings remain accessible under Previous audio takes. A completed take must fit the shot before selection. Selecting replacement H3-conditioned speech marks only that shot for rerender; post-production-only narration needs a new final assembly, not a new H3 video. No automatic replacement or deletion of existing media. Current browser-local campaign storage remains unchanged in format except for optional take fields.

## Durable database-backed workspace (0082)

This section supersedes earlier browser-only pilot persistence and synchronous UGC UI assembly instructions. The server stores the exact campaign documents under organization and creator, including voice selections, take IDs, source manifests, reference assignments, rights and review records. GET returns the campaign JSON as a string so the web API's camelization cannot rewrite imported source keys. The web client serializes saves and supplies an expected revision; concurrent/stale writes return 409, never overwrite a newer device's copy. Edits are read-only across the creator workspace while a durable run is active. The PWA offline outbox does not replay UGC workspace writes or production commands.

### Migration / rollout
1. Back up the database and shared attachments volume. Apply the additive migration with the existing migrator and deploy the API, worker and web together. Do not clear browser site data.
2. Open UGC in the original browser/profile where the YSL campaign exists. Missing campaign IDs are migrated once to the shared workspace. Existing IDs on the server win; the original browser JSON is kept in a migration backup. No new render or project is triggered by migration.
3. Check Saved to database and verify project ID, assets, all voice and render take IDs, and the expected creator. If migration validation fails, do not discard the browser copy; use Download local recovery and correct the invalid links. If another device created a conflicting ID, do not overwrite its record automatically.
4. Open the PWA under the same organization and creator. Compare campaign, audio, jobs, review, and revision. Confirm rights once if a previous browser-only confirmation was never persisted.
5. Start an individual audio retake or missing shot, close the browser, verify the worker progresses and the other device sees the new job receipt. Test stop and restart in a staging environment.
6. Review a complete YSL draft; final MP4s are persisted to the shared attachments volume and listed in Final edit with export-specific reviews and authenticated range playback. Backups must include this volume. Older transient exports are not automatically reconstructed.

### Durable execution
The existing recurring BullMQ worker advances one bounded step per campaign workspace at a time. Audio, alternate takes, individual shots, batch missing/changed footage, complete drafts and final assembly all have persistent run status. Project creation and GPU job admission commit with campaign receipts under a row lock and savepoint. Existing jobs remain intact; an invalid or failed take blocks the run rather than triggering unbounded regeneration. Stop server scheduling halts further admissions; already submitted GPU jobs can be cancelled using existing scoped controls after stopping (running speech cannot be forcibly cancelled). CPU assembly is a bounded worker operation and cannot be interrupted mid-step; a worker crash can replay assembly for the same export ID. One active run per creator workspace prevents editing the snapshot while producing. A review is still manual, and an exported draft is not automatically approved.

### Deployment gate
New integration tests cover isolated organization/creator data, exact IDs and manifest keys, stale revision rejection, queued run continuation and single project creation. Unit regression covers non-overwriting migration. Run formatting, typechecking, integration tests, database migration on staging, concurrent PWA tests and physical VoiceStudio/H3/export acceptance before merging. No physical render has been submitted by this PR. A recovery copy is not a substitute for verifying the YSL migration; offline editing is intentionally not supported as a silent replay.
