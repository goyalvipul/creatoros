# Creator profiles

Open Creator profiles in the owner sidebar (or Settings → Creator profiles). The creator list is derived from existing brands/workspaces, including newly created brands. The workspace default remains separate from individual creators. Save changes explicitly; JSON import previews a replacement draft before saving.

## Assets and defaults

- The Images tab retains ordered canonical identity references, with the primary reference first. Optional profile picture, wardrobe, location, prop and branding assets are separate from canonical identity.
- The Sounds tab stores reusable voice references, background music, intros, outros and other audio. These are Library references, not automatically mixed into a video.
- Select existing indexed Library files, or upload images/audio to a selected online scanner storage root. Uploads use the existing validated media importer and are registered in the Library before their permanent file IDs are attached to the draft profile. The current direct-upload path has a 5 MiB per-file limit. Save the profile after uploading; uploaded files remain in the Library even if the draft is discarded.
- VoiceStudio defaults store an approved locked profile, worker selection, exact revision, speed and usage-rights confirmation. In workflow configuration, choose the creator default or explicitly select a different approved voice. Inherited settings are resolved at new-run admission; existing run snapshots are not rewritten. No automatic Qwen fallback is introduced.
- Production preferences store a preferred engine (advisory; explicit workflow selection wins) and scene acquisition policy. Reviewed video workflows can reuse suitable approved scenes, generate fresh scenes, or explicitly use Library-only mode.

## Execution

Identity-preserving workflows require approved available canonical references at admission. Other supported identity modes can still generate new subjects. Optional style references are selected separately in the workflow, scoped to the creator, and included with role-specific instructions in image tasks. They must remain approved and unchanged; they do not become canonical identity references. A maximum of five optional style references can be selected alongside the existing canonical reference limit.

ChatGPT image generation continues through the existing task-bound upload and indexing flow. Fresh scenes, clothing, backgrounds and props do not need pre-existing Library assets. Generated images remain project assets and do not automatically replace permanent identity.

LTX reviewed-video asset planning must produce one SCENE asset covering all segments of that render. Instructions require a single coherent scene, not a collage or multiple panels. Render admission checks that exactly one starting image is used. H3 retains its existing reference mapping. Existing legacy workflows without independent asset review retain that behavior.

Publishing metadata continues to resolve the profile from the selected social account's channel and brand. No new Hosted MCP operation or credential is required. No production creator data is seeded.

## Deployment and acceptance

Apply migration 0077 using the normal deployment migration process. Deploy the updated services and web app together. Before enabling production:

1. Open a creator, select an indexed canonical image, upload another image/audio file, save, refresh and verify persistence and Library indexing.
2. Select an approved locked VoiceStudio profile; verify the inherited configuration in a workflow and check that a missing/changed voice cannot silently fall back.
3. Start an identity-preserving workflow without canonical assets; verify that admission blocks it with a clear error.
4. Run an authorized reviewed LTX workflow with optional wardrobe/location references and a fresh scene. Confirm one generated and indexed scene reaches the renderer with the intended VoiceStudio audio; inspect the final identity and lip-sync.
5. Run an H3 regression and verify dynamic generation without optional style assets.

## Remaining limitations

The profile avatar is saved as a categorized asset; global workspace avatar rendering is not changed. Canonical references remain ordered rather than individually tagged face/body/tattoo. Preferred engine does not rewrite workflow definitions. Optional style references are explicitly selected in the workflow, not discovered automatically. Reusable audio assets are not automatically mixed. Shared identity inheritance, profile duplication, voice-test UI and additional diagnostics remain follow-ups. Existing profile/brand writes are separate requests. Formatting, CI and live execution must be verified before merging.
