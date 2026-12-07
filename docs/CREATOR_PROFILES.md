# Creator profiles

Open Creator profiles in the owner sidebar (or Settings → Creator profiles). The creator list is derived from existing brands/workspaces, including newly created brands. The workspace default remains separate from individual creators. Save changes explicitly; JSON import previews a replacement draft before saving.

## Assets and defaults

- The Images tab retains ordered canonical identity references, with the primary reference first. Optional profile picture, wardrobe, location, prop and branding assets are separate from canonical identity.
- The Sounds tab stores reusable voice references, background music, intros, outros and other audio. These are Library references, not automatically mixed into a video.
- Select existing indexed Library files, or upload images/audio to a selected online scanner storage root. Uploads use the existing validated media importer and are registered in the Library before their permanent file IDs are attached to the draft profile. The current direct-upload path has a 5 MiB per-file limit. Save the profile after uploading; uploaded files remain in the Library even if the draft is discarded.
- VoiceStudio defaults store an approved locked profile, worker selection, exact revision, speed and usage-rights confirmation. In workflow configuration, choose the creator default or explicitly select a different approved voice. Inherited settings are resolved at new-run admission; existing run snapshots are not rewritten. No automatic Qwen fallback is introduced.
- Production preferences store a preferred engine (advisory; explicit workflow selection wins) and scene acquisition policy. Reviewed video workflows can reuse suitable approved scenes, generate fresh scenes, or explicitly use Library-only mode.

## Execution

Identity-preserving workflows require approved available canonical references at admission. Other supported identity modes can still generate new subjects. Optional style references are selected separately in the workflow, scoped to the creator, and included with role-specific instructions in image tasks. They must remain approved and unchanged; they do not become canonical identity references. A maximum of five optional style references can be selected alongside the existing canonical reference limit.

ChatGPT image generation continues through the existing task-bound upload and indexing flow. Fresh scenes, clothing, backgrounds and props do not need pre-existing Library assets. Generated images remain project assets and do not automatically replace permanent identity.

LTX reviewed-video asset planning must produce one SCENE asset covering all segments of that render. Instructions require a single coherent scene, not a collage or multiple panels. Render admission checks that exactly one starting image is used. H3 retains its existing reference mapping. Existing legacy workflows without independent asset review retain that behavior.

Publishing metadata continues to resolve the profile from the selected social account's channel and brand. No new Hosted MCP operation or credential is required. No production creator data is seeded.

## Deployment and acceptance

Apply migration 0077 using the normal deployment migration process. Deploy the updated services and web app together. Before enabling production:

1. Open a creator, select an indexed canonical image, upload another image/audio file, save, refresh and verify persistence and Library indexing.
2. Select an approved locked VoiceStudio profile; verify the inherited configuration in a workflow and check that a missing/changed voice cannot silently fall back.
3. Start an identity-preserving workflow without canonical assets; verify that admission blocks it with a clear error.
4. Run an authorized reviewed LTX workflow with optional wardrobe/location references and a fresh scene. Confirm one generated and indexed scene reaches the renderer with the intended VoiceStudio audio; inspect the final identity and lip-sync.
5. Run an H3 regression and verify dynamic generation without optional style assets.

## Remaining limitations

The profile avatar is saved as a categorized asset; global workspace avatar rendering is not changed. Canonical references remain ordered rather than individually tagged face/body/tattoo. Preferred engine does not rewrite workflow definitions. Optional style references are explicitly selected in the workflow, not discovered automatically. Reusable audio assets are not automatically mixed. Shared identity inheritance, profile duplication, voice-test UI and additional diagnostics remain follow-ups. Existing profile/brand writes are separate requests. Formatting, CI and live execution must be verified before merging.

## P1 — shared identities, profile tools and production visibility

The Identity tab now supports a single-level link to an existing creator with approved canonical images. Linked profiles inherit the source character name, canonical notes and ordered image IDs. Voice inheritance is a separate owner-confirmed option. Local identity references and voice settings remain stored for unlinking; content strategy, accounts, publishing links and optional assets remain independent. Self links, chained sources and missing canonical identity are rejected. No new database migration is required because the link lives in the existing production_defaults JSONB field.

Copy from another creator lets the owner select identity, reusable images/sounds, approved voice and creative instructions/preferences independently. The copy is an unsaved local draft until explicitly saved. It does not copy publishing accounts or duplicate physical files. Copying canonical identity creates an independent profile rather than a live link.

The VoiceStudio tab includes a standalone sample generator using the saved effective locked voice, test-only speed, explicit authorization, the existing VoiceStudio job queue, progress, cancellation for queued jobs and audio playback. It uses the existing Windows worker/VRAM/model-unloading safeguards; no production workflow or publishing is triggered.

The Readiness tab checks saved profile, canonical references, reusable asset availability, subscription, upload scanner, approved voice revision and configured GPU policies. This is a read-only configuration overview. The existing workflow-specific preflight remains authoritative for engine compatibility, worker reachability and budgets. A completed historical run is not proof of current readiness.

The shared effective identity resolver is used by workflow admission, image tasks, manual production reference preparation and the Agent Studio directory. New runs snapshot canonical IDs and identity source/name/notes. A source change, revoked reference or changed asset fails closed rather than silently substituting identity. Inherited voice and explicit workflow overrides are resolved at admission. Existing runs are not rewritten.

Playground previews use the same workflow resolver, display assigned image thumbnails and resolved voice, and bind a new test's preview hash to the resolved context and reference fingerprints. A queued test rechecks the approved preview before dispatch. Previous stored tests without the new hash retain legacy behavior. Playground does not execute downstream native audio/video jobs; the standalone voice preview handles speech testing.

Run history exposes actual LTX starting-image file IDs and VoiceStudio job/profile information. Completed image generation results can be previewed and explicitly approved in the existing asset catalogue for future reuse. This is owner approval, not automatic canonical promotion. Existing bounded task recovery and safe upload reconciliation remain the mechanism for retrying failed stages without replaying uncertain writes.

### P1 acceptance checklist

- Link Hard Truths to Workout, optionally inherit voice, save and verify both original and linked profiles; unlink and verify local configuration is retained.
- Verify invalid links and missing/deleted source assets fail closed.
- Copy selected sections into a different profile and verify source and target remain independent; no physical file duplicates.
- Generate one authorized sample from the saved effective VoiceStudio voice; verify queue, playback, speed and exact revision.
- Verify Playground preview and task reference IDs, inherited voice, and stale preview rejection.
- Verify LTX still renders exactly one coherent starting image and run history shows the actual renderer input. Verify H3 reference mapping and targeted recovery.
- Check desktop and mobile layout; run formatting, lint, types, unit/integration/E2E and CodeQL before merge. Live GPU/audio/image acceptance is a separate owner-authorized test.

### Creator profile UX acceptance (P1 follow-up)

The profile screen uses one creator navigator, a compact summary and Overview, with existing tabs retained. Canonical references and creative assets are displayed as cards. Library search and uploads open on demand; the picker supports root filters and cursor pagination. Image preview errors show an explicit retry state rather than a broken image. A failed stream is not proof that the file is missing. Investigate the actual scanner/stream response if preview retries fail. Sharing and duplication are expandable identity controls. Save and discard are in the creator header, not an overlay.

Before merge, visually inspect the actual rendered page at 1440px, 1024px and 390px widths, including light/dark mode, keyboard navigation, a creator without references, valid and unavailable thumbnails, Library pagination, file selection/upload, image/audio categories, dirty-state switching, JSON, shared identities, voice generation and readiness. Confirm all P0/P1 actions remain reachable and that controls do not cover content. The UX is not accepted solely because source changes were committed.


## PR 49 — consolidated Creator Profile (P0/P1/P2)

This section supersedes the older tab layout above. Creator Profile now has four primary tabs:
Profile, Visuals, Audio and Instructions. Advanced contains production preferences, identity
sharing/duplication, JSON and owner-only configuration history. The global Save/Discard controls
remain explicit; switching creators retains the existing unsaved-change warning.

- Visuals keeps the canonical list ordered, with explicit Make primary, Replace, Move and Remove.
  A profile picture can be promoted only after explicit confirmation. Original file IDs and
  shared identity semantics are preserved. No legacy avatar is silently treated as canonical.
- Visual/audio assets support category filtering, replacement and profile-local friendly names.
  The indexed original file is not renamed. Existing drag-and-drop uploads, source verification
  and Library selection remain available.
- Audio combines locked VoiceStudio selection, sample testing and reusable audio assets.
  Saved worker/profile selections remain visible even when they are unavailable. Readiness checks
  saved state; a draft is not treated as saved. No automatic voice substitution is introduced.
- The always-visible readiness summary links configuration warnings to their relevant sections.
  Expanding it offers the real saved-workflow preflight using the existing owner-scoped,
  read-only endpoint; no runs, projects or credits are created by preview.
- Instruction templates fill only empty fields. Identity sharing remains single-level and explicit.
- Optional series cast links reference up to 16 other active creator profiles in the same workspace.
  Each member keeps independent canonical references and voice. The roster is management metadata,
  not a multi-character rendering contract. Existing workflows continue to use one resolved identity;
  per-shot multi-character binding and native executor support are not implemented by this change.
- Owner-only configuration history records redacted before/after snapshots in the existing audit
  table, transactionally with profile and brand saves. It lists the latest 50 saved changes from
  deployment onward. No rollback button or historical backfill is provided.

Cast and asset-label metadata are optional additions to the existing production_defaults JSONB
schema; existing profiles do not need a migration. Deploy API/services and web together.

### Release gates

- Run repository formatting, lint, type checking, unit/integration and CodeQL on the final head.
- Test the actual UI at desktop and mobile widths. Verify global Save/Discard, search, filtering,
  source verification, replace and order, optional fields and offline/error handling.
- Save/refresh Mehak with canonical images and the approved exact VoiceStudio revision; compare
  the saved effective profile, readiness and Face Refinement creator selector. An avatar alone
  is not a canonical reference.
- Verify cross-workspace cast references, duplicate cast members and self-links are rejected.
  Confirm roster links do not change canonical references or voice sent to existing workflows.
- Confirm history is owner-only, workspace-scoped, records successful saves, and does not record
  failed/rolled-back saves. Verify redaction and the absence of credentials.
- Run read-only workflow preflight and ensure no production job or charge is created.
- Live GPU, source storage, voice and browser validation remain separate deployment acceptance
  checks; a successful source commit does not prove them.
