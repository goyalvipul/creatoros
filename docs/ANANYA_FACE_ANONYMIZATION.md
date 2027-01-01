# Creator replacement: head-and-hair-anonymized H3 motion reference (experimental)

## Goal

Preserve a reference performance's **body motion and expression timing** without allowing H3 to see the original performer's face. This is a controlled experiment, not a promise of perfect identity transfer or lip sync.

## Scope

The exact enabled Telegram triggers `create ananya video` and `create mehak video` use the head proxy. This does not create a Mehak trigger or change unrelated/legacy triggers; Mehak must already have the exact enabled video trigger. The older `create ananya workout video` remains unchanged. New source uploads only; existing runs keep their historical snapshots.

## Machine and tools

- **Guardobox worker container**: local MediaPipe Face Landmarker 0.10.35 + OpenCV 4.12 (CPU) and FFmpeg. The Docker worker target installs these automatically at build time. The official face-landmarker task model is fetched during the Docker build with a pinned SHA-256 check; no model downloads at runtime.
- **RTX 3090**: continues H3 generation unchanged.
- **RTX 3060**: not needed for this first experiment; cross-machine transfer would increase dependencies and risk.

## Path, by stage

1. The original MP4 is downloaded and analyzed as today (contact sheets, scene cuts, original expression evidence).
2. Before any face obfuscation, MediaPipe tracks the face and saves time-labelled blendshape states (blink, smile, mouth opening, raised/furrowed brows, eye widening, pucker and squint).
3. Python decodes the source again and paints an opaque **generic full-head/hair-envelope proxy** estimated from the facial landmarks. Its generic eye/mouth drawings respond to measured expression states; the actual source's eye, nose and mouth texture/geometry is never used for the proxy. The body, gesture speed, head trajectory, framing and source audio remain.
4. On missing detections, the tracker reuses nearby landmarks for at most 0.70s. Untrackable frames, multiple faces, missing models or encoder errors **block** that Telegram input instead of silently sending the raw source to H3.
5. The original and anonymized MP4s are imported as **separate indexed files**. The original remains available for planning/analysis; the anonymized file ID and expression timeline are saved in the immutable run input manifest.
6. Ananya's canonical identity and the approved scene image remain H3's picture references. H3's `videoFileId` is switched **only** to the anonymized MP4. Timed expression cues are added relative to each H3 segment's source start.
7. Existing scene review, rendering, QA, approval and publishing stages remain unchanged.

No database migration is required: the additional metadata lives in the validated JSON source manifest. This does **not** change the existing 30-second Telegram production admission limit.

## Feature switch

`KEMOKEM_H3_FACE_ANONYMIZATION=1` (default in Compose) enables anonymization for **new** `create ananya video` inputs.

Set `KEMOKEM_H3_FACE_ANONYMIZATION=0` and redeploy the worker to test the previous raw-video conditioning path. This is an **explicit opt-out**, not an automatic failure fallback. Do not mix variants in the same experiment without noting the switch.

## Suggested verification before claiming success

1. Deploy the PR branch's **worker and API** images; verify the worker build installed the model and Python packages. Do not run migrations (none).
2. Send a **short 3–5 second** front-facing reference video with clearly visible face and visible smiling / blinking. Confirm the Telegram input detail says `Ananya expression motion proxy indexed`.
3. Inspect the indexed `telegram-motion-anonymized.mp4`: no original face should be visible, movements and duration should match, and proxy eyes/mouth should move in time with the performance.
4. Check the H3 production plan: `videoFileId` equals the anonymized media file, **not** the original; `imageFileId` equals the approved Ananya still, and the prompt includes `EXPRESSION TRACK`.
5. Inspect H3 frame **0**, **0.5s**, **midpoint** and **final frame**, plus expressions and motion at real speed. Review identity, tattoos, curls, pose, mouth/jaw and unnatural proxy leakage.
6. Compare to a short raw-source baseline of the **same reference**, settings and generation seed where possible. Only enable broadly if identity improves **without** worse expression transfer.

## Limits and operational warnings

- The default **opaque face proxy** protects facial appearance more strongly than Gaussian blur, but H3 might copy the proxy or ignore its expression cues. Evaluate actual render frames, not just plan prompts.
- Hidden faces / fast head turns / multiple people can block as a safety precaution. The pipeline must never route the raw MP4 to H3 on preprocessing failure.
- This version captures blendshape changes, not phoneme-level lip sync, gaze coordinates, or a full 3D head rig. Time labels are text conditioning; H3 is not guaranteed to honor each timestamp.
- Running MediaPipe on Guardobox uses CPU and memory. Do not concurrently run heavy analysis jobs on this small host during initial testing.
- Source hair, skin outside the face mask and body shape remain in the reference video. Further identity leakage may require a larger head mask or masked-motion conditioning if this test is insufficient.
- Nothing is automatically published; the owner still reviews the video and publishing assets.

## Hair expansion and limits

The landmark-derived masking region extends above the forehead to cover the crown and beyond the cheeks to cover ears and side hair; it uses an almost hard edge to prevent source texture blending. The ellipse moves with tracked head position. Timestamped expressions are extracted before any masking. Hair extending down onto shoulders or torso cannot be reliably removed without hair segmentation; those clips require visual source-proxy QA before rendering. The Mehak branch is opt-in only for an already configured `create mehak video` trigger. Creator-specific prompt contracts are derived only from the protected manifest (not free-form source text). Never substitute raw source video after a protected preprocessing failure.

## H3 locked soundtrack for protected creator runs

For new `create ananya video` and `create mehak video` inputs, the worker detects and extracts the original audio track **before** generation into a separately indexed MP3. The extracted track is padded/trimmed to the measured source video duration; H3 receives precisely trimmed locked audio per segment (including the correct source start offset) while keeping the anonymized video track unlocked for identity replacement. An explicitly selected creator song, narration, generated TTS or already prepared audio takes priority; the extracted soundtrack is only the default when no other audio is supplied. Silent references remain without a source audio track and H3 may generate sound normally. Audio extraction failures block admission rather than silently omitting an intended soundtrack. Existing runs retain their prior immutable snapshots; new inputs are required. Any captured source voices remain unchanged, not transformed into the creator's voice. Owner-confirmed usage rights remain required.
