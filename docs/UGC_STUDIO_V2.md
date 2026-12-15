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

## Audio inspection and assembly recovery

Inspect audio reports progress, result, failure and last checked time beside each render. The API decodes the source and output to measure peak/mean levels and a bounded, gain-insensitive waveform correlation with small timing offsets. VoiceStudio staged filenames identify the actual attached source job, rather than whichever take is currently selected. If this is not identifiable, the comparison is labelled unverified. Low correlation may indicate changed audio, resampling, time shift, added soundtrack or other processing; it is not a speaker recognition test or proof of incorrect words. Compare the original WAV with the MP4 playback. Campaign voice consistency compares recorded profile ID, revision, worker and speed, not inferred identity.

Final edit lists all technical blockers with affected shot links. Preview assembly does not require manual shot approvals; it still requires valid media and applicable audio checks, and never submits new H3 jobs. Approved export requires manually reviewed shots and final playback checklist. The pre-existing final preview remains available while recording diagnostics or approvals change. If a take is marked outdated, Inspect audio reports differences; Revert to rendered audio is only available when the saved purpose, actual attached recording and lock are proven. Reverting does not regenerate media. An identical audio configuration selection no longer marks a take dirty. Old takes without evidence cannot be restored automatically.

This change targets the current main branch (browser-local UGC); PR #65's database-backed refactor must be reconciled before both are merged. Full repository checks and actual YSL worker validation are required.
