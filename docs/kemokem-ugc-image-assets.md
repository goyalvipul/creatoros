# Executable UGC image assets (Director Kit 2.3)

Every asset registry entry can carry an `image_plan` object. The importer stores it on the asset as `imagePlan`. Existing V3 source-manifest prompts can be recovered from the Assets tab; importing an updated manifest with the same campaign and asset IDs updates metadata without replacing linked files, approvals, or video jobs.

Supported actions:

- reuse: select the canonical creator reference.
- original: use the source gallery or a genuine photograph supplied by the owner. Record the source and confirm usage rights. Never synthesize a product packshot.
- generate: dispatch a native ChatGPT image task with approved dependencies, exact prompt, aspect and canonical identity.
- cutout: remove a uniform edge-connected background from an approved original photograph without redrawing product pixels.
- composite: place a genuine product image on an approved campaign environment (environment first, original second in references).

An example registry entry:

```json
{
  "id": "S03_PRODUCT",
  "kind": "animation_product",
  "path": "cerave_s03_product_alpha.png",
  "image_plan": {
    "action": "cutout",
    "prompt": "Preserve the original packaging and label; remove only background.",
    "references": ["P_FRONT"],
    "aspect": "1:1",
    "role": "product",
    "sources": []
  }
}
```

References are campaign asset IDs, not filenames. They must exist and form an acyclic graph. All dependencies must be approved, and original photographs require owner-confirmed provenance. Generate missing images queues eligible missing assets and waits for dependency approval; incorrect existing assets can be regenerated individually. The native host must have an active verified subscription and available dedicated upload Library root. Requests use existing task limits and check headroom again at dispatch; no separate paid API fallback or guaranteed reservation. Image generation is followed by an independent review task. The verified candidate is linked only when the target and dependency bindings remain unchanged; manual approval is still required. Rejected/stale candidates can be inspected in history. Previous file IDs are retained (up to 20 per asset).

Original acquisition is intentionally source-guided and owner-reviewed rather than arbitrary server-side URL fetching. The UI provides direct upload and provenance, not independent authenticity or licensing verification. Cutouts are designed for clean uniform backgrounds; complex backgrounds need a manually prepared original cutout. Composites retain the genuine photograph when masking is unsafe.

Before rendering, a referenced asset can be replaced in its existing slot without removing the slot. Already-rendered or saved-edit references remain locked. Unused removable assets are labeled separately. Migration 0088 adds the durable queue. Deploy API, worker, web and migrations together; Windows rendering runtime is unchanged.
