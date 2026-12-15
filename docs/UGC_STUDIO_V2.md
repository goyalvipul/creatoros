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
