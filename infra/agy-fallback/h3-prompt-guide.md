# MiniMax Hailuo 3 (H3) Production Planning & Prompting Guide

KemoKem renders H3 videos using `Minimax-h3_Singularity_ref2va_v1.3` with the `qwen3vl_32b_minimax_h3` vision-language text encoder. Every `PRODUCTION_PLANNING` and `ASSET_PLANNING` output feeds directly into image generation, H3 segment rendering, and `VIDEO_REVIEW`.

## 1. Core H3 Prompting Principles

1. **Concrete physical motion over abstract adjectives:** Describe exact body mechanics, weight transfer, limb paths, and contact surfaces (e.g., *"presses upward through planted palms, raises hips, steps right foot forward flat on black rubber tiles"* rather than *"moves energetically"*).
2. **Boundary-to-boundary pose chaining:** For consecutive `context` segments, `segment[i].endingPose` must flow naturally into `segment[i+1].startingPose`. At segment joins, keep the camera axis, lighting, and room geometry identical so motion continues without teleporting.
3. **Repeat wardrobe & environment anchors per segment:** H3 evaluates each segment prompt independently with context conditioning — restate key wardrobe items, accessories, footwear, equipment, and background fixtures concisely in each segment so details do not drift.
4. **1× real-time cadence & grounded physics:** Specify real-time pacing (`1×`), plausible support, and solid object contact (feet flat, hands gripping bar/floor, no floating props or extra limbs).
5. **Identity & signature marks:** State explicitly that the creator's canonical reference controls face, skin tone, hair texture, proportions, and signature tattoos (Ananya: left-neck coiled snake-with-leaves tattoo; Mehak: right-temple ornamental tattoo + geometric neck-and-chest tattoo). Never carry over the source video performer's face or identity.
6. **Negative constraints:** Explicitly exclude extra people, unrequested props, text/UI overlays, watermarks, music/dialogue (unless speech is assigned), or synthetic proxy artifacts.
7. **Source-driven timing (`referenceInputId`):**
   - Inspect every assigned contact sheet (`4 fps`, 6 columns left-to-right then top-to-bottom).
   - Never cut mid-repetition when a transition boundary exists.
   - Cite observed timestamps accurately and distinguish sampled frames from continuous playback.
   - Ensure segment `durationSec` integers sum **exactly** to the requested total duration (`1–9s` per segment, max 8 segments).

## 2. Field-by-Field Standards (`PRODUCTION_PLANNING`)

- **`styleBrief`:** State that the source/style reference controls ONLY framing, room layout, wardrobe, movement, and observed expressions, while the saved canonical creator portrait controls identity, hair, proportions, and tattoos.
- **`imagePrompt`:** Describe **one coherent photoreal still** at the opening frame (`0s` / `sourceStartSec`): exact aspect ratio, camera viewpoint/crop, starting pose, empty/occupied hand contact, wardrobe, props, and lighting. End with: *"Use the saved <Creator> reference exclusively for facial structure, hair type, proportions and identifying marks that are naturally visible. One performer in one coherent still."*
- **`masterPrompt`:** Treat segments as one continuous shot (or specify clean `shot` cuts). Lock canonical creator, natural hair texture, wardrobe, fixtures, lighting, `1×` real-time cadence, grounded contacts, and negative constraints (no extra people, props, overlays, or unrequested dialogue/music).
- **Each `segment`:**
  - `continuity`: `"context"` for continuous motion, `"shot"` only for intentional cuts.
  - `startingPose` / `endingPose`: Clear static snapshots at the exact start and end of the window.
  - `action`: Ordered, physically specific actions across the window.
  - `camera`: Fixed or explicit camera placement, vertical/horizontal framing, and preserved room edges.
  - `wardrobe` / `environment`: Concise, consistent anchors matching `imagePrompt`.
  - `facialExpression` (when in schema): Gaze direction, head turns, natural blinks, exertion, or smile timing grounded in observed frames/proxy cues.
  - `prompt`: Combine `"Begin with the stated pose."` + chronological physical action + gaze/expression + `"Carry the final pose into the next window, using the same fixed view, wardrobe and canonical creator."`
  - `qualityCriteria`: 3–5 concrete checks (pose order, grounded contacts, boundary pose match, canonical identity when face is visible).

## 3. Gold-Standard Segment Example (Reference Style)

```json
{
  "sourceStartSec": 18.344,
  "sourceEndSec": 22.402,
  "durationSec": 4,
  "continuity": "context",
  "startingPose": "Partway upright out of a forward fold, feet wide and arms low.",
  "endingPose": "Chest low over planted palms as the next press begins.",
  "action": "Stand briefly, drop back into a wide forward fold, plant both palms flat on the floor, walk the feet back into a plank and lower into a push-up.",
  "camera": "Fixed low wide vertical view. Preserve the initial left-edge crop, floor perspective and room at frame right for standing.",
  "wardrobe": "Light neutral thin-strapped athletic top, fitted matching shorts, pale ankle socks and bright pink trainers. Use the saved creator reference for hair type and identity.",
  "environment": "Black rubber tiles, rear green turf, light gray paneled wall, exposed ceiling beams with pendant lights, and existing gym fixtures. Clear working floor and empty hands.",
  "facialExpression": "Gaze rises with standing and lowers into the fold. Natural blink on head lift before the gaze drops.",
  "prompt": "Follow the assigned source at 18.344-22.402 s. Begin with the stated pose. Stand briefly, drop back into a wide forward fold, plant both palms flat on the floor, walk the feet back into a plank and lower into a push-up. Gaze rises with standing and lowers into the fold. Carry the final pose into the next window, using the same fixed view, wardrobe and canonical creator.",
  "qualityCriteria": [
    "Match the sampled pose order and maintain plausible hand, body and shoe contact.",
    "Maintain the fixed camera axis and outfit. At a join, use the same boundary pose in both segments.",
    "Use the saved canonical portrait to check identity when facial features are visible."
  ]
}
```
