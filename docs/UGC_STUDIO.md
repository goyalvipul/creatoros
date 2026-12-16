# UGC Studio — first production pilot

Open Creative Studio → UGC Studio in the selected creator workspace. Import the dialogue-revised production JSON (one campaign or a campaigns array); existing campaign IDs are skipped. Campaign editor supports manual creation, 1–8 segments, maximum 10 seconds per segment, effective creator identity, saved VoiceStudio profile override, separate workers, and original indexed images.

## First campaign

1. Select the workspace, import the manifest, open YSL Libre, and create or select its production project.
2. Select P2–P4 with each slot’s searchable visual Library picker or upload one original image directly to an online indexed folder. The stored file ID is attached to the campaign, not the creator profile. Existing images can be replaced or removed. The effective creator profile supplies P1; check the previews against the official product photos. The importer retains the expected filenames but does not upload or automatically match files.
3. Choose the video worker, audio worker and saved voice (the effective creator's default is preselected if available). Confirm usage rights.
4. Generate all audio. Each segment uses its own stable VoiceStudio request ID. Wait for all required speech to finish and listen to the previews. Speech exceeding the slot duration blocks H3; shorten the script or extend within 10 seconds, then regenerate. Natural-sound segments require no WAV.
5. Generate full H3 video. The UI stages the generated dialogue WAVs through the existing authenticated worker upload endpoint. Existing indexed dialogue audio can be selected instead. The owner-only UGC H3 endpoint submits one complete timeline with per-segment locked dialogue, no shared audio, and skipDraft. Narration is not fed into H3 because unlocked audio is not a guaranteed no-lip-sync mode.
6. Inspect H3 history and the output. Narration links and start offsets are provided in the campaign editor. Mix these in post-production and review continuity, identity, lip-sync and product accuracy before export. H3 SUCCEEDED is not final approval.

## Scope and limitations

This is a pilot, not an unattended production system. Drafts and admission markers are browser-local per creator; server generation jobs persist using existing queues. Leave the tab open until a batch admission or audio transfer finishes. Bulk buttons admit selected audio jobs or ready H3 campaigns; they do not autonomously advance audio to H3. Missing assets block only the affected campaign. Project creation and image assignment are explicit. No auto-publishing.

Unknown H3 admission outcome is marked pending; do not retry without reconciling the project in H3 history. Finished/failed known jobs may be revised as a new local draft with audio retained. VoiceStudio and H3 resource management remain authoritative. Worker compatibility, 36-second context render, actual mouth synchronization and audio alignment must be physically tested on the selected machines. No independent lip-sync boolean exists in the H3 form; the pilot uses the existing locked track semantics.

Follow-up: server-persisted campaign/batch records, ZIP and automatic asset mapping, durable scheduler, idempotent render admission/recovery, audio padding and automatic final narration mix, quality approval, cancellation and batch settings. Do not enable unattended production until these and the physical pilot pass.

## Acceptance checks

- Import the 12-brand manifest; 48 segments, 37 speech slots; repeat import without duplication.
- Confirm workspace switching, actual identity preview and voice override; manual H3 draft remains unchanged.
- One 36-second YSL timeline: S1 dialogue, S2 narration, S3 natural sound, S4 dialogue. Observe actual audio and video, and verify no mouth movement on S2/S3, no truncation or timing drift, exact product details.
- Check speech failures, overlength WAV, missing asset, worker disconnection, uncertain submission and job history. Do not label raw footage approved.
