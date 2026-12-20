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

## Final Edit — preview-first Stitch extension

Use the supplied V1 Final Edit layout: preview left (roughly 28%), Smart Edit and cut protection center (33%), mixer/quality/exports right (39%). Containers: 12px radius, 16px padding, 16px gaps, existing warm neutrals and terracotta actions. At 768px container width preview and Smart Edit occupy two columns, inspector spans below; at 1100px use three asymmetric columns; below 768px stack. The full-width timeline is after the working panels, followed by expandable frame-accurate cut tools and the separate creative post-production editor. Keep touch targets 44px on mobile.

- Preview modes Original / Proposed / Optimized: use actual export IDs and actual media. Before assembly show the first linked reference frame explicitly marked as not rendered footage. No fabricated playback or duration. Empty optimized/proposed states explain the required step. Preserve fallback playback and revision labels. Assemble original is disabled only for hard blockers; inspection-only checks can be handled by the worker.
- Smart Edit: actual processing target, stage, transfers and failure reasons; settings link; actual planned/proposed/saved seconds. Shot readiness rows show actual failed/pending/verified/photo/Remotion state and navigate to appropriate issue. Full assembly diagnostics expand. Stale plan requires reanalysis. Protected animation timing and speech activity remain non-destructively locked against trimming; editable cuts, normalization, fades, J/L offsets and contact sheets are retained.
- Mixer: accessible shot selection plus compact per-shot panels, valid route options, clip gain only when clip sound contributes, narration gain only when narration contributes. Missing narration links to the audio editor. Expand campaign music, room tone and SFX, select real Library files in a modal. No duplicated narration. Final edit timeline distinguishes failed video, Remotion and audio routes and selects the shot. Timeline can scroll locally on small screens.
- Quality: report corresponds to the selected preview source; proposed cuts show the source report, not an unrendered claim. Exports count all saved campaign exports, including creative. Preserve historical previews and downloads; optional human quality notes are not approvals or export gates. Distinguish old snapshot from current plan.
- Additional state frames: no assembled export, failed shot or missing audio, successful original, proposed stale/valid, optimized result, failed processing, active processing, empty/history exports, optional review, collapsed ambient tools, small screen/dark mode. No fabricated cloud or GPU status.

## Captions — source-first Stitch extension

The same semantic design tokens (paper white #FFFFFF, warm mist #F4F3F1, ink #1A1C1A, terracotta #AD503A) and dark equivalents apply. Density 7, variance 4, motion 3. Use 14px body, 12px metadata, 18–20px heading, monospace durations. At 768px available content width use a narrow portrait preview and wider editing pane; stack on mobile. Sticky preview only on wide desktop, with pin/unpin and height-aware player. Native controls and reduced-motion behavior remain.

- Source bar first: select an actual uncaptioned export, language, generate/regenerate transcription. Actual timed words, phrases, duration and export count; source-specific unsaved draft status. No source: open Final Edit directly; render disabled. No timed words: styles available, explicit generate/import/manual transcript route. No fake transcript or default generated media.
- Editor: preserve template samples, Typography, Transcript, Language, Advanced, Timeline. Responsive tabs and template grid based on actual container width. Keep font upload, word timings, SRT import/export, emphasis, speaker detection, translation, depth matte and timeline editing. Preview uses the same real renderer, with direct drag and safe-zone guides; no autoplay. Captioned MP4 export and download remain distinct actions. No destructive change to source footage or original audio.
- States: transcribing/rendering/depth processing, stopped, failure with actual reason, source missing, empty transcript, draft, saved exports, loading and preview fallback. Preserve old exports; transcription replacement confirmation protects edits, not an ownership checkbox. No claims of verified quality solely from transcription. Additional Stitch frames use these states, narrow layouts and dark mode. Live Stitch screen generation not available in this integration; implement variants from these rules.

## Storyboard tonal zoning — Stitch refinement

**Atmosphere:** a calm, scan-friendly editing cockpit (density 7, variance 4, motion 2). Treat section shading as wayfinding, not as a second status system. The user should see the shot rail, media preview and inspector at a glance, and distinguish script text, the saved recording, and the render's input routing without examining every label. Preserve the existing three-pane layout, actual photography, native media controls, and locally bundled sans/mono fonts (Stitch target remains Geist and Geist Mono); neither a marketing hero nor decorative motion belongs in this workspace.

**Semantic surfaces:** mix the current theme's ink into its paper surface; the example values below are the exact production v5 light and dark palette (rounded sRGB). The same proportions adapt automatically to the legacy theme. Terracotta is the only interaction accent; green, amber and red remain actual status signals.

| Surface                                 | Ink blend | Light   | Dark    | Functional role                             |
| --------------------------------------- | --------: | ------- | ------- | ------------------------------------------- |
| Shot rail                               |        7% | #F0F1F0 | #26322F | Navigation workspace                        |
| Preview                                 |        0% | #FFFFFF | #182421 | Clean frame surrounding the actual footage  |
| Inspector                               |        3% | #F8F9F9 | #1E2A27 | Editing/control plane                       |
| Dialogue                                |        0% | #FFFFFF | #182421 | On-camera dialogue card                     |
| Original photo                          |        4% | #F6F7F7 | #202C29 | Static image insert card                    |
| B-roll                                  |       11% | #E7E8E8 | #2F3A37 | Non-dialogue H3 scene card                  |
| Remotion                                |       17% | #DADCDB | #3B4743 | Composited scene card                       |
| Script                                  |       13% | #E2E4E4 | #333F3B | Read-only spoken line                       |
| Voice recording                         |        0% | #FFFFFF | #182421 | Actual playback and future voice preference |
| H3 routing / prompt / technical receipt |        8% | #EDEFEE | #293431 | Input/audio configuration and diagnostics   |

- Stable shot-kind shades, not random zebra coloring or render-state backgrounds. Selection layers 9% existing interaction accent over the underlying card and uses a 2px combined outline; terminal failure keeps the existing error outline. Hover mixes another 4% ink. Never replace text and icon status labels with shade alone.
- Panels: 12px corners and 16px padding, 16px grid gap. Inspector subgroups: 10px corners, 12px padding and 1px structural border; input fields retain their native theme and focus behavior. Use 80% ink/20% paper for muted metadata on tinted surfaces, with stronger semantic text on shot cards. Header labels are 14px/20px with weight 600–650; metadata 11–12px with tabular/monospace timings. Native playback remains visually separate from the routing form.
- Refs & prompt: pale reference cards, a visibly distinct prompt well. Diagnostics: actual attached-audio playback on paper, tonal technical receipt. Missing speech, failed and uncertain submissions, active renders and disabled controls use existing actionable messages and status labels; do not add decorative badges, fictitious progress or extra controls.
- Responsive: retain the tested container-based 700px/1040px split points and horizontal shot rail only on small screens. No whole-page overflow, no overlapping, no reflow animation when selecting a shot. In dark mode, use the same relative tonal hierarchy (lighter neutral cards against charcoal) instead of copying light hex values. No new colors for status, external fonts, gradients, glows, constant decorative motion, or arbitrary rainbow palette.
- Stitch prompt: produce matching light/dark and mobile Storyboard frames using these roles, with the real labels and statuses listed above, selected and unselected Dialogue/B-roll/Photo/Remotion cards, saved/missing voice, H3 routing, prompt and diagnostics. This document is the bundled StitchDesign semantic design output; live Stitch rendering is not available from this integration.

## Shared tonal zoning — remaining UGC workspaces

Extend the Storyboard ink/paper scale, not the shot-kind palette indiscriminately. Use a single scoped surface vocabulary: paper (0%), subtle (3%), rail/command (7%), control wells (11%), scripts (13%) and media stage (17%). The existing accent denotes selection/focus; error, warning, success and progress badges retain their original semantics. The muted ink and structural border use the same 80% and 14% mixtures as Storyboard. Respect the legacy palette as well as v5 dark/light. Avoid decorative numbering and redundant thumbnails. Do not hide failed jobs, outstanding checks or primary controls behind a disclosure.

| Workspace    | Primary surfaces and grouping                                                                                                                                                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Assets       | Command/filters separated from creator, product and shot-frame cards; shaded prompt and alternate-image history. Do not repeat the current thumbnail when there is no alternate; retain the history dialog when receipts exist.                                                            |
| Audio        | VoiceStudio identity, consistency check and recording commands are distinct from paper recording cards. Spoken script has its own well; playback, editable script and technical take metadata are visually separate.                                                                       |
| Render Queue | Separate Remotion scene cards from H3 jobs; split Remotion's audio route and continuity. H3 command/filter well, status chips and expandable verification receipt remain distinct from the job card.                                                                                       |
| Final Edit   | Preview, Smart Edit and Inspector use distinct surfaces; mixer and quality checks remain reachable in their existing tabs. Selected mixer shot retains an accent outline. Creative post-production stays an optional disclosure.                                                           |
| Captions     | Source controls, opaque preview, editing plane, templates and captioned exports are distinguishable. Typography groups are Font & layout, Color & effects, Background & emphasis. Keep all existing editable controls, transcript, language, timeline, advanced states and sticky preview. |

Render queue and VoiceStudio workflow semantics, data, media and status messages do not change. No extra generation or GPU work. Preserve mobile container breakpoints and the permission/admission behavior of the preceding render concurrency fix. Test with real fixture states, not synthetic progress or sample credentials. Live Stitch generation remains unavailable; these rules extend the previously bundled Stitch design.

## Shared production workflow navigation

Distinguish the campaign controls and six-step navigation from neutral editing panels with an 18% current-accent/paper tint and a 42% accent/structural-border mix. The inner tab strip uses 5% current-accent/paper; selected tabs keep the solid primary accent, status treatments and current-step semantics. Preserve keyboard focus and wrap on mobile. This structural tint applies to both themes and all six workspaces; no generation behavior changes.
