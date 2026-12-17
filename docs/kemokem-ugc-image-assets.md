# Executable UGC image assets (Director Kit 2.3)

Every asset registry entry can carry an `image_plan` object. The importer stores it on the asset as `imagePlan`. Existing V3 source-manifest prompts can be recovered from the Assets tab; importing an updated manifest with the same campaign and asset IDs updates metadata without replacing linked files, approvals, or video jobs.

Supported actions:

- reuse: select the canonical creator reference.
- original: use the source gallery or a genuine photograph supplied by the owner. Use genuine source photography. Never synthesize a product packshot.
- generate: dispatch a native ChatGPT image task with linked dependencies, exact prompt, aspect and canonical identity.
- cutout: remove a uniform edge-connected background from an linked original photograph without redrawing product pixels.
- composite: place a genuine product image on an linked campaign environment (environment first, original second in references).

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

References are campaign asset IDs, not filenames. They must exist and form an acyclic graph. All declared dependencies must have a linked image. Upload or Library selection makes an image ready automatically; no separate approval or provenance confirmation is required. Generate missing images queues eligible missing assets and waits for missing reference images; incorrect existing assets can be regenerated individually. The native host must have an active verified subscription and available dedicated upload Library root. Requests use existing task limits and check headroom again at dispatch; no separate paid API fallback or guaranteed reservation. Image generation is followed by an independent review task. The verified candidate is linked only when the target and dependency bindings remain unchanged; accepted images are ready immediately. Rejected/stale candidates can be inspected in history. Previous file IDs are retained (up to 20 per asset).

Original acquisition is intentionally source-guided and owner-reviewed rather than arbitrary server-side URL fetching. The UI provides direct upload and optional source gallery links, not independent authenticity or licensing verification. Cutouts are designed for clean uniform backgrounds; complex backgrounds need a manually prepared original cutout. Composites retain the genuine photograph when masking is unsafe.

Referenced assets can be replaced in their existing slots, including after rendering or saving an edit. Existing generated videos and exported files stay intact; affected H3 takes are marked for rerender, Remotion checks its existing render key, and future edit renders use the current asset binding. Previous images remain in history. Only uncertain shot admission and active production temporarily prevent changes. Referenced slots still cannot be removed while in use. Migration 0088 adds the durable queue. Deploy API, worker, web and migrations together; Windows rendering runtime is unchanged.

Existing linked images, even those saved with legacy approved=false or missing provenance, are ready without editing metadata. Previous approval and rights fields remain compatible with stored manifests and render fingerprints. No migration is needed. Campaign generation and export no longer require a redundant rights checkbox. Automated review still retains rejected candidates for explicit selection, and uncertain-submission guards and file ownership/type checks are preserved.

### Regeneration

A successful review automatically selects the new image. Rejected attempts remain in history and never replace the previous image automatically. The card displays the rejection reason and a single Regenerate image action. The server carries the latest review feedback into the next requested attempt when the image plan is unchanged; no manual prompt copying or automatic retry charges. Generation instructions explicitly distinguish canonical identity, original product, environment and previous-scene continuity, and include the opening-frame context rather than the completed action. These controls improve first-attempt fidelity but cannot guarantee a perfect AI-generated image.
