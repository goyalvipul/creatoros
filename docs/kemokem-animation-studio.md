# Animation Studio — shared declarative engine

Open Creative Studio → Animation Studio (`/comfy#animation`). Explore the 25 built-in configurations, customize a copy using actual Library product images, save reusable configurations or import/export validated JSON. The same AnimationEditor and AnimationScene are used for UGC Final Edit → Add Animation. Existing campaign footage and audio remain intact when a visual replacement or overlay is inserted; the clip is editable and its timing can be moved or resized.

## Research and library

The initial 25 configurations cover hooks, demonstrations, feature/benefit communication, visual proof, comparison, offers, product storytelling and conversion. They are reusable layouts, not a claimed statistical ranking of individual ads. Creative guidance: [TikTok Creative Center](https://ads.tiktok.com/business/creativecenter/) and [Meta creative guidance](https://www.facebook.com/business/ads-guide). Research the actual product, audience, positioning, competitors, verifiable evidence and visual style independently before selecting a configuration. Review the configuration against the research; never invent ratings, reviews, prices or benefits. The preset matcher filters by supplied intent and available images and can return no match. New designs can be created in the editor or imported as validated JSON. This does not independently conduct research or automatically generate a new design.

## Configuration contract

`@creatoros/domain/animation` exports the configuration, clip and campaign plan schemas, presets, dimensions and selection helpers. Configuration data is declarative, with no executable code or arbitrary asset URLs. Image slots bind to approved campaign assets or selected Library files. A configuration has up to 24 layers, six image slots, 30 keyframes per layer and a duration of 0.5–60 seconds at 30 fps. Built-in effects are 2D; multiple original product views are supported but are not reconstructed 3D models. Saved configurations use the existing workspace-scoped template storage (100 saved templates per creator shared with other templates). Standalone renders support 1080×1920, 1920×1080 and 1080×1080; embedded UGC uses 9:16.

For V2 campaign import, optional `animation_plan` is an array of validated animation clips with campaign asset IDs and frame timing. In Final Edit apply the research plan only to the matching uncut original, after reviewing approved images. Smart Edit cut remapping is not implemented.

## Processing and deployment

Standalone render jobs use the existing selected Kemokem processing worker, staged source and photo inputs, optional soundtrack, Remotion renderer, validated MP4 and integrity report. Migration 0085 adds durable job history. Queueing requires explicit rights confirmation. Maximum three concurrent queued/running jobs per creator. API is workspace/organization scoped; output uses private range streaming. Transparent standalone backgrounds are flattened to black in MP4. Browser preview uses the same scene, but compressed video is not pixel-identical to preview.

Deploy only after database backup, migration validation and coordinated API/worker/web and Windows JS worker/renderer update. Check active renders before switching worker versions. Test one standalone render on the configured Windows machine and one real campaign export. A local renderer fixture can be run with `UGC_ANIMATION_SMOKE=1` and `UGC_CHROME` set to the supported headless Chromium executable. Set `UGC_ANIMATION_ASPECT` to `9:16`, `16:9` or `1:1` for standalone geometry checks.

## Outstanding scope

- Automatic product-specific research and AI generation of a new configuration when no match exists; integration with the actual OpenArt research skill.
- Direct insertion from Long Videos and Production Projects; insertion that increases duration and remaps audio, captions and subsequent clips.
- Automatic product background removal, genuine 3D rendering, per-preset performance analytics and advanced audio editing.
- Production migration, Windows worker end-to-end validation, real campaign and installed PWA interaction testing.
