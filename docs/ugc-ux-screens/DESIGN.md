# Design System: Kemokem UGC Studio — Assets and Storyboard

## 1. Visual theme and atmosphere

A compact working creative studio, not a promotional landing page. Warm neutral canvas, real campaign photography, disciplined left-aligned headings, clear workflow status. Density 7/10, variance 4/10, motion 3/10; calm enough for long production sessions. The supplied Stitch Assets and Storyboard mockups establish the layout; preserve application behavior and actual media instead of copying mock data.

## 2. Color palette and roles

- Canvas Linen (#FAF9F6): quiet page background.
- Paper White (#FFFFFF): working panels and previews.
- Warm Mist (#F4F3F1): inactive wells and prompt surfaces.
- Charcoal Ink (#1A1C1A): primary text.
- Muted Stone (#59413A): secondary text.
- Subtle Border (#E3E2E0): structural separation.
- Terracotta (#AD503A): sole primary interaction accent.
- Leaf (#15803D): ready/success only; tint #DCFCE7.
- Amber (#B45309): missing dependencies and retry needed; tint #FEF3C7.
- Brick (#BA1A1A): actual failed/rejected operation; tint #FFDAD6.
- Slate Blue (#0051AF): processing or Remotion status, not a competing CTA.
- Dark canvas (#121412), dark surface (#1F201E), dark text (#E3E2E0): equivalent dark-mode roles.
  Implementation maps roles to existing theme variables. No competing accent system or global theme overrides.

## 3. Typography

Stitch target: Space Grotesk headings, Geist body, Geist Mono metadata; existing locally bundled sans and mono stacks in application until a shared font decision. Title 18–20px/24px, card title 14px/20px weight 650, body 14px/20px, metadata 12px/16px. Wrap long identifiers and file names, never shrink text to fit. No serif headings within these screens. Prompts are readable, with full text available on demand.

## 4. Components and state variations

- Header: real readiness count, primary Generate Missing action with count of eligible missing images; upload and tools secondary. Empty campaign shows import rather than fabricated content. No fabricated usage or quota.
- Asset gallery: compact 4:3 media wells with contain, not cover, to preserve product packaging and entire vertical frame; checkerboard for alpha assets. 12px rounded card, 1px structural border, 12–16px padding. No decorative shadows. Real source image opens full preview. Missing card uses image icon and next action.
- Selection history: current + recent actually selected files. Current has accent outline and text; click older selection to restore. Full history contains review evidence and unselected candidates; never show invented timestamps, version numbers or auto-select rejected images.
- Prompt: visible bounded excerpt, expand for full prompt; typed heading (creator identity, exact SKU/source, scene, alpha cutout/composite). Edit prompt/reference list in wide dialog; save/cancel. Reference selectors are functional, not ownership/approval checkboxes.
- Ready generated asset: Ready, regenerate, Library/upload replacement. Ready original SKU or creator: Ready, replace from Library/upload; never synthesize a substitute for exact packaging or canonical portrait.
- Missing original: source link (if provided), Upload original / Library. Missing generated prompt: Add prompt. Missing canonical: select existing creator image.
- Waiting: amber card note with exact missing dependency IDs; cancel request; keep other cards editable. Generating and reviewing: blue status with real stage and cancel; no fake percentage or ETA. An existing selection stays visible.
- Rejected: red-toned reason and candidate thumbnail; primary Regenerate image, auto-carry correction. If prior selected image exists, explicitly say it remains selected. Failed: actual error and Try again. Stale: changed reference warning, regenerate. Cancelled: neutral status, user can start again. Ready review result binds automatically. Temporary locks explain uncertain submission, never blanket-lock rendered history.
- History and source details, bulk import/recovery, exact filename matching and add additional asset are progressively disclosed. Library opens modal, not a remote block at end of page. Deleting only unused registration retains Library file. No ownership/approval checkboxes.
- Upload: exact existing slot for per-card uploads; batch exact unique missing matches or additional animation image. No online destination: explain scanner requirement. Unsupported type, too-large file, uncertain upload, server conflict and quota errors remain visible, not swallowed.
- Storyboard: left compact shot list, center portrait preview and human-readable error/retry, widest inspector with Audio / Refs & Prompt / Diagnostics. Only inspect rendered audio after successful render. Keep selected worker, never imply cloud fallback. Timeline segments proportional to seconds and clickable.
- Buttons: one primary generation action per context; outline replacement actions; touch target 44px on narrow screens. Inputs labeled above, error next to field, keyboard focus ring. Loading placeholders match real image well.

## 5. Layout principles

Container-based grid: single-column under 768px, two columns at 768px, three asset cards at 1050px available content width. Repeating three-column asset gallery is an intentional exception to generic marketing feature-card avoidance: users compare equivalent images. Storyboard switches from stacked to two panes to asymmetric three panes. No horizontal page overflow; local history strip may scroll. Min-width zero on grid children. Keep asset cards independent rather than stretching adjacent cards when an editor is opened.

## 6. Motion and interaction

Use 120ms opacity/transform state transitions, 200ms dialog entrance where supported. Reserve looping indicator for real active operations; static ready images do not animate. No autoplay, no cascade that delays access to assets, no continuous decorative motion. Respect reduced-motion preferences. Preserve keyboard tab navigation and native dialog focus/escape behavior.

## 7. Anti-patterns

Never use neon glows, decorative gradients, pure black, generic marketing hero, emoji icons, fake numbers, duplicate approval gates, fake cloud retry, external sample images, cropped package labels, silent loss of previous takes, or status conveyed by color alone. Do not add new font downloads or CDN dependencies just for one page. No generic placeholder product names in live UI.

## Stitch extension brief

Generate additional state frames using the same Asset Registry: (A) empty/missing original and missing prompt, (B) waiting on references / generating / reviewing with prior image retained, (C) rejected candidate with precise correction / failed worker / stale references, (D) prompt edit with reference selection and original-source details, (E) version history and library replacement, (F) narrow mobile and dark mode. Use real conditional labels and no fabricated provenance. These are semantic design instructions for further Stitch work; no live Stitch rendering is implied.

## Audio & Voice — Stitch extension

Keep the established warm neutral surfaces and single terracotta interaction accent. The supplied Audio screen uses a narrow identity/consistency column (roughly one third) and a wider stack of recording cards. Use a container breakpoint at 768px; below it, stack identity, consistency and recordings. Display a 16–18px heading, 14px script, 12px metadata and monospace duration. Every card has actual shot ID, audio purpose, shot length, job status and a real playback control (no simulated progress).

- Identity: show the selected saved profile, exact worker/revision and speed. Available means the selected profile can be used for future speech, not that all recordings match. Unavailable, loading and connection failures get explicit states. Do not substitute a new voice automatically.
- Consistency: compare selected recordings by worker/profile/revision/speed. Show matched only when every required/selected recording has complete equal metadata. Separately flag a rendered H3 receipt using a different take; failed video jobs are not rendered evidence. Compare opens actual playable current, previous and candidate recordings with metadata, not a fake acoustic score.
- Recordings: ready with valid duration, missing/script missing, queued/running, failed/cancelled, uncertain submission, unknown status/duration, too long, no speech required. Error text is inline and actionable. Keep previously saved speech and show whether a new take requires H3 rerender. Voice overrides and worker details collapse. Current take selection stays explicit for audio alternatives so users can listen before invalidating accepted footage.
- Use Generate missing audio for the existing non-destructive batch operation, not a misleading Regenerate All label. Individual regenerate produces a new take. Do not silently overwrite all approved recordings or imply unsupported bulk-retake scheduling.
- Playback: seek and elapsed time reflect decoded media events, not invented progress. Play/pause and retry on media failure, accessible labels, local controls and no autoplay. Do not request GPU work simply to compare takes.
- Additional Stitch state frames: missing script and offline profile; active and failed speech with original retained; over-duration take with actual seconds; metadata mismatch and rendered-old-take warning; comparison dialog; no-voice shot; mobile stacked layout and dark mode. Keep status colors semantic, not decorative. No approval/ownership checkbox.

## Render Queue — Stitch extension

Use a vertical operational stack of full-width, 12px-radius white panels with 16px padding and neutral 1px borders. Remotion scenes appear above the H3 queue, each with an actual render state, open/edit and render/retry action. Red borders and tint only for failed jobs; amber for uncertain or stale states. Keep one primary action per scene. On mobile, controls wrap and audio/continuity columns stack below 768px. No external fonts, fake cloud fallback, fake percentages or invented verification counts.

- H3 filters: All, Failed/cancelled, Not submitted, In progress, Needs review, Verified. Counts derive from real current receipts. Pending submission excludes active and failed takes; failed takes have individual retry. Show explicit incomplete status if pending pass skipped failed takes. Successful shots retain previous versions and diagnostics. Inspect audio only after video success; actual verification and job IDs expand on demand. No "unverified" error for footage that does not exist.
- Remotion: display animation status, script, narration selection/playback, per-shot narration gain, previous/next script and campaign music/ambience links. Missing script prompts authoring, not invented product claims. Use the selected campaign voice; first valid newly generated Remotion recording attaches automatically, while alternate takes remain selectable. The visual render is independent of narration: do not rerender animation when changing only narration. Existing imported narration stays intact. Scene mute means no scene speech; music/roomtone still mix during assembly. Explicitly label standalone animation preview as visual-only.
- Additional Stitch frames: failed Windows worker and raw receipt; queued/active/cancelled and status unavailable; audio-check-needed/success; changed-input rerender; no H3 scenes; Remotion missing script, missing voice, too-long/failed candidate, narrated ready, silent-with-soundtrack; mobile and dark mode. Keep previous and next lines visible for continuity without inventing narration. No unsupported per-scene file upload or fake cloud action.
