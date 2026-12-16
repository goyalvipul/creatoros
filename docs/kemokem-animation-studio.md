# Animation Studio — shared declarative engine

Open Creative Studio → Animation Studio (`/comfy#animation`). Explore the 25 built-in configurations, customize a copy using actual Library product images, save reusable configurations or import/export validated JSON. The same AnimationEditor and AnimationScene are used for UGC Final Edit → Add Animation. Existing campaign footage and audio remain intact when a visual replacement or overlay is inserted; the clip is editable and its timing can be moved or resized.

## Research and library

The initial 25 configurations cover hooks, demonstrations, feature/benefit communication, visual proof, comparison, offers, product storytelling and conversion. They are reusable layouts, not a claimed statistical ranking of individual ads. Creative guidance: [TikTok Creative Center](https://ads.tiktok.com/business/creativecenter/) and [Meta creative guidance](https://www.facebook.com/business/ads-guide). Research the actual product, audience, positioning, competitors, verifiable evidence and visual style independently before selecting a configuration. Review the configuration against the research; never invent ratings, reviews, prices or benefits. Paste an independently researched brief in Explore to rank built-in and saved configurations by intent, style, feasible assets/effects, palette and duration. The resolver can recommend reuse, adaptation or creation. With explicit billable consent, configured Gemini settings and approved copy, generate an editable configuration or adapt a selected candidate; one schema-repair attempt is allowed. Research still happens upstream in the OpenArt Director Kit, not autonomously in Kemokem. The live catalog export contains the current schemas and available presets.

## Configuration contract

`@creatoros/domain/animation` exports the configuration, clip and campaign plan schemas, presets, dimensions and selection helpers. Configuration data is declarative, with no executable code or arbitrary asset URLs. Image slots bind to approved campaign assets or selected Library files. A configuration has up to 24 layers, six image slots, 30 keyframes per layer and a duration of 0.5–60 seconds at 30 fps. Effects include uniform-background cutout with tolerance and edge feathering, plus rotating cuboid packaging with six real face images. Complex AI segmentation and arbitrary 3D model reconstruction are not included. Saved configurations use the existing workspace-scoped template storage (100 saved templates per creator shared with other templates). Standalone renders support 1080×1920, 1920×1080 and 1080×1080; embedded UGC uses 9:16.

For V2 campaign import, optional `animation_plan` is an array of validated animation clips with campaign asset IDs and frame timing. In Final Edit apply the research plan only to the matching uncut original, after reviewing approved images. Smart Edit cut remapping is not implemented.

## Timeline and project integration

UGC Insert mode increases runtime and shifts subsequent timed elements while preserving the source. Insert only at a clean cut; an interval crossing a timed element is rejected. Source audio pauses over the inserted interval. Long Videos accepts a completed same-creator animation of matching aspect and sufficient duration as a B-roll take, retaining the previous take and original song. Production project links retain rendered animation assets. Usage reports completed exports, clips, duration and render failures, not attributed advertising conversions.

## Processing and deployment

Standalone render jobs use the existing selected Kemokem processing worker, staged source and photo inputs, optional soundtrack, Remotion renderer, validated MP4 and integrity report. Migrations 0085 and 0086 add durable job history and project links. Queueing requires explicit rights confirmation. Maximum three concurrent queued/running jobs per creator. API is workspace/organization scoped; output uses private range streaming. Transparent standalone backgrounds are flattened to black in MP4. Browser preview uses the same scene, but compressed video is not pixel-identical to preview.

Deploy only after database backup, migration validation and coordinated API/worker/web and Windows JS worker/renderer update. Check active renders before switching worker versions. Test one standalone render on the configured Windows machine and one real campaign export. A local renderer fixture can be run with `UGC_ANIMATION_SMOKE=1` and `UGC_CHROME` set to the supported headless Chromium executable. Set `UGC_ANIMATION_ASPECT` to `9:16`, `16:9` or `1:1` for standalone geometry checks.

## Remaining acceptance and limitations

- Live provider validation, production migration, Windows worker end-to-end validation, real campaign and installed PWA interaction testing.
- General AI product segmentation for complex backgrounds, arbitrary 3D asset/model import, advanced multitrack standalone audio editing, and ad conversion attribution.
- Independent OpenArt research runs upstream; the imported brief/configurations and campaign plan integrate with the editor. Smart Edit cut remapping remains unsupported.

## Editing existing video

Animation Studio opens to **Video Editor** by default. Upload video, select an indexed Library video, import a ready UGC/Animation/H3/LTX production output, or start a blank composition. Previously imported videos are reusable. Upload/import prepares a private H.264 MP4 copy with a 30 FPS timeline and metadata, real filmstrip images and decoded audio peaks. The source on the original device is not modified. Source preparation currently runs on the API host (FFmpeg CPU); final rendering uses the selected Kemokem Processing worker. Source and project storage are creator-scoped, and saved projects use a revision check.

Limits: 160 MiB per source (the ingress proxy can impose a smaller limit), 0.5–120 seconds, eight video layers, 12 animation clips, 12 image bindings and six additional audio tracks. Output is 1080×1920, 1920×1080 or 1080×1080; nonstandard source ratios are fit or cropped into the chosen canvas. Original upload bytes are discarded after a private normalized working copy is created.

Video layers support frame-based source trim, split at playhead, drag/resize timing, direct positioning, layer order, fit, rotation, opacity, volume and keyframed transforms. Entry/exit transitions: fade, slide left/right, zoom and wipe, combinable by overlapping layers. The same Remotion composition, animation track and text/audio editor power preview and render. Add original images as timed overlays or animation bindings. Source waveforms are decoded during import; additional audio waveforms can be decoded on request. These are sampled peak previews, not a sample-accurate DAW.

Save and reopen the entire timeline in Saved video projects. Export the full edited video or one animation alone. Render History is shared with standalone animation jobs. Use the existing Insert mode at a clean cut (split a video first if needed); in Video Editor inserted segments are normal clips and deletion does not ripple-close the gap automatically. Source audio is preserved by default, can be independently muted/adjusted, and is re-encoded with the output. Migration 0087 adds video-source and editable-project records.

Local acceptance: source preparation fixture, schema/staging and split/insertion tests; `UGC_VIDEO_STUDIO_SMOKE=1` renders two video layers and an animation with pixel and source-audio checks. Production upload limits, authenticated PWA interactions, database migrations and RTX 3060 render acceptance still require testing.

## Native UGC scene generation (research-first)

The normal UGC flow is still upload/approve assets → import V2 JSON → Generate Audio → Generate Final Video (draft) → review Smart Edit/captions → export. The existing worker now generates visual takes by scene type: H3, original photo, or Remotion. A Remotion scene does not submit an H3 job. It uses the approved campaign image assets and a validated animation recipe at the scene's exact duration. Narration is generated and mixed by the existing VoiceStudio pipeline, not by the animation renderer.

The backwards-compatible V2 JSON contract accepts a scene with `type: "remotion"` and `animation` containing a complete animation clip (id, absolute campaign startFrame/endFrame at 30 fps, replace mode, 9:16 configuration, and campaign asset ID bindings). A scene has 1–10 seconds and uses `vo` or `nat` audio mode. Legacy V2.1 `animation_plan` entries that exactly replace a single photo shot, with no conflicting overlap, are promoted to native Remotion scenes. Other overlay/partial-replacement clips remain in the campaign plan and are automatically rendered on the assembled source. Legacy H3/photo-only projects are unchanged.

In UGC Storyboard select a photo and click **Animate this product photo**. Preview/edit with the shared AnimationEditor, bind approved images, save the scene, and generate/regenerate its Remotion take. Changed config or asset binding invalidates its render receipt; unchanged successful takes are reused. Render history is independent of the H3 provider and visible in the UGC queue. A full native scene is baked into assembly; edit it at the scene level then regenerate and reassemble, rather than layering a second copy in Final Edit. The shared UGC Projects view in Animation Studio uses the same revision-checked UGC workspace; save the draft before switching studios. Separate standalone video editing projects are not merged into campaign state.

Smart Edit protects native animation scenes and all source shots intersecting remaining animation-plan clips, including narration offsets for those scenes. Earlier cuts shift planned intervals via the saved cut receipt; historical cuts removing planned frames require reanalysis instead of guessing. Final residual overlays use a distinct creative render/export ID, and the latest animation-bearing export becomes the caption source. Previous saved creative drafts are retained by source (up to eight). Actual production worker acceptance and PWA interaction testing remain required.

Local hybrid smoke test: `UGC_HYBRID_SMOKE=1` with configured `UGC_CHROME` and a local FFmpeg/font runtime renders a native Remotion scene and combines it with a synthetic H3 clip and a separate narration WAV, verifying runtime and decoded narration frequency. No paid H3 or VoiceStudio generation is invoked by this fixture.
