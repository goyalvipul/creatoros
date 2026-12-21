# Interactive production API (candidate)

The existing Kemokem REST gateway remains the sole external production control surface. This change does **not** make the ordinary owner-cookie API public, weaken task claims, create a second queue, or authorize publication.

## Independent credentials

1. Keep the existing hosted credential and exclusive Agent Studio execution enabled. Existing native subscriptions continue to use the hosted credential.
2. In Integrations → ChatGPT, configure the **separate local credential** and its independent scopes, without changing the active hosted mode. Rotate the local credential only if necessary; store it as a server-side secret, never in tool input or prompts.
3. In Agent Studio → Settings, explicitly enable **interactive control**. The local credential must belong to the same active owner as the hosted credential. Interactive control is off by default, mutually exclusive with parallel read-only access, and is reset by connection/credential changes. Disabling rejects pending local approvals; previously accepted jobs continue normally.
4. The adapter uses the local credential for interactive requests only. It must keep the hosted credential for signed task/event operations. Do not reuse a task claim or send the local token through the native subscription. Existing bearer tokens and original scopes retain their normal behavior.

This is separate from the hosted Site release. Refresh the existing private connector after deploying this PR, with the additional server-side interactive credential. Do not replace the live task subscription or its credential. A local CLI/client may call these endpoints over the same trusted TLS gateway; no operator password, SSH, browser automation, or new public origin is required.

## REST contract

All paths are under `/api/v1/ai-gateway`. Use `Authorization: Bearer <interactive credential>` for interactive calls. The live catalogue is authoritative. Do not derive tools from this document alone.

- GET `/status`: expect `mode=local`, `parallelControl=true`, `exclusive=false` and the configured scopes. The hosted connection continues returning `exclusive=true`.
- GET `/tools`: operation name, per-operation scope, strict input JSON schema, approval metadata. Do not fabricate unsupported tools. Use a scoped server-side dispatch adapter, not unrestricted arbitrary HTTP, path or URL fetch.
- POST `/invoke`: JSON body with `operation`, `input` and, for writes, a stable UUID `requestId`. Reuse the original UUID for reconciliation only; changing its input is rejected. For speech submissions the input's requestId must match the envelope UUID.
- GET `/requests/:id`: inspect the immutable request receipt and approval/failed state, same credential only. COMPLETED is an accepted operation, not proof of finished media. Never retry an uncertain write with a new UUID.
- Existing binary upload prepare/status/PUT routes support checksummed native image/audio bytes with fixed size, authorized indexed storage and scope. Local interactive credentials with `production.execute` and `media.upload.image` can prepare images in the configured dedicated Windows upload root without another approval; checksum, quota, scope, ownership and root checks remain. Other review-only uploads still need owner approval.

## Additional operations

All are discoverable with explicit scopes. New scopes are never auto-granted.

| Scope              | Operations                                                                      |
| ------------------ | ------------------------------------------------------------------------------- |
| audio.read         | audio.voices, audio.profiles, audio.jobs, audio.qwenStatus                      |
| audio.write        | audio.voicestudio, audio.qwenPreset                                             |
| audio.cancel       | audio.cancel (queued manual VoiceStudio jobs)                                   |
| media.upload.audio | audio.import (verified completed source job → indexed matching creator project) |
| ugc.read           | ugc.workspace, ugc.assetJobs                                                    |
| ugc.write          | ugc.save (revision protected, native campaign JSON)                             |
| ugc.execute        | ugc.start, ugc.stop, ugc.queueAssets, ugc.controlAsset                          |
| animation.read     | animation.catalog, animation.jobs, animation.sources, animation.projects        |
| animation.write    | animation.saveProject, animation.render, animation.renderVideo, animation.stop  |
| face.read          | face.studio, face.identity                                                      |
| face.write         | face.refine, face.control                                                       |
| generation.read    | generation.job (exact ID, not latest 100), generation.outputs                   |
| media.download     | media.downloadInfo (authenticated byte path)                                    |

Existing project, creator, media, long-video, H3, LTX, local image, publishing and durable plan operations remain unchanged. With `production.execute` and operation scope, saved-profile project speech and matching audio import have bounded automatic quotas. Voice design, standalone speech, UGC workspace writes (except revision-protected existing scene/product image file-ID-only replacements with matching creator/project) and whole production runs, animation render, face refinement, local images, paid provider operations, cancellation, externally sent messages and publication are owner-reviewed unless existing policy explicitly authorizes them. No bulk budget bypass or indefinite regeneration loop. Concurrent local H3/LTX generation also checks remaining Agent Studio render reservations before admission.

## Output retrieval and composition

- Wait for the exact generation job status to be SUCCEEDED, then use its output IDs or `media.downloadInfo` with kind and ID. It returns the authenticated download path, not a public signed URL. GET the returned path using the same interactive server-side bearer credential. Downloads provide original bytes, not base64 or fake preview URLs.
- Kinds: library (available image/audio/video, streamed up to 512 MiB), audio (Qwen/VoiceStudio success, up to 100 MiB), video (successful H3/LTX job, range supported), face (successful refinement job), ugc and animation (READY immutable export, range supported). Transport/path availability is not proof of playback; verify actual bytes.
- For H3/LTX speech inputs use `audio.import` to attach a successful generated audio job to an indexed creator/project root and retrieve a permanent fileId. Never pass a generation job ID where a library file ID is required. Preserve original bytes and use the verified file ID.
- For UGC use the current shared workspace revision and campaign JSON, queue assets as needed, then submit the native durable run with exact campaign/shot target. Read the workspace's run, FIFO queue, exports and animation jobs; do not issue duplicate browser-driven jobs. Export readiness is not publication approval.
- Report quality using actual observed video/audio and canonical references. If transfer, motion/audio inspection, or file indexing is not supported by the host, mark it unresolved, never pass based on job state alone.

## Release gates (no paid or live GPU calls in CI)

- Verify existing signed native task claim/complete while separate interactive credentials create a project; confirm hosted catalogue remains empty, read-only remains read-only, writes require scopes, repeated UUID does not duplicate, and disable invalidates pending approval.
- Verify actual connector capability discovery using its interactive credential, no leak into task calls, and native file transfer. A hostname or token cannot be supplied through a prompt.
- With owner authorization and online compatible workers: one saved-profile VoiceStudio audio → indexed asset/download; one H3, one LTX video with checked outputs; one UGC campaign with assets/audio/segments/export; one bounded failure and safe recovery (no duplicate job); no auto-publish.
- A separate private connector update, deployed migration and real-media checks are required before declaring autonomous production accepted.
