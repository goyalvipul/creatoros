> H3 audio admission accepts verified available audio even when its duration is missing or shorter than the video. Segment cutting and final master assembly pad the missing tail with silence; video still must be complete. Existing blocked runs require owner resume. Rebuild API and worker; no migration. Live recovery remains unverified.

> Telegram scene task admission now applies the same verified input-scoped upload SHA-256 fallback used during scene preparation. Historical runs with metadata-only fingerprint drift can continue their accepted image; absent or changed content remains blocked. Rebuild API and worker; no migration. No automatic run start or generation.

> Blocked scene decision recovery after Telegram metadata drift: when the original extracted frame is verified against its input-scoped upload hash, Runs can resolve the earlier terminal correction from event history even if a newer Telegram block replaced run.detail. Only the exact failed correction and completed review are eligible; other blocks stay protected. The UI shows an explicit unresolved review state instead of hiding controls. Rebuild API and web; worker is unchanged. No migration or automatic resume.

> Telegram extracted-frame content proof: new gateway imports write their verified SHA-256 immediately and the Telegram frame reference uses that content hash, and historical metadata fingerprints may continue only if the current indexed bytes match the exact input-scoped upload audit hash and size. Changed or unverified files still block. This repairs the Mehak scene-approval metadata drift without retrying generation. Rebuild API and worker; no migration. Live run resume remains owner-controlled.

> Reviewed scene image fingerprint recovery: when a scanner metadata refresh changes the legacy fingerprint, owner review remains available only if the current file SHA-256 and size match the original completed scoped image upload for the same run and review. Different or unverified bytes still block acceptance. Rebuild API and worker; no migration. Live acceptance remains pending.

> Backup & DB retention: `pruneBackups` defaults to keeping 30 daily DB dumps (+ 4 weekly, 3 monthly) and `-attachments.tar.gz` for only the newest 7 backups. `createBackup` runs `pg_dump --snapshot=<snap>` and manifest counts inside one repeatable-read read-only transaction before running `tar`. `jobMaintenance` calls `pruneRetentionRows` (batched deletes: `scan_observations` >30d, `provider_webhook_events` `IGNORED` >7d and `PROCESSED` >30d; active/failed webhooks kept). No migration; rebuild worker (and API for manual backup path).
> The hosted execution gateway rejects a second callback while the workspace has an active production subscription for its current owner and credential. The same callback renews automatically through the execution host. If the active subscription expires, another verified callback can register. The API change requires a rebuild and no migration.

> Shared production subscription candidate: new Agent Studio runs resolve one active hosted subscription at admission; workflow-level legacy IDs are ignored for new admissions and existing snapshots/tasks remain unchanged. Missing or ambiguous connections block safely. Renewal remains the MCP host’s responsibility; the server does not create a callback or guarantee renewal. Rebuild API, worker and web. No migration; live subscription/renewal acceptance is pending.

> Agent Studio Runs shows the current segmented H3 job position in Motion & GPU and Compute & GPU using the existing board refresh. Rebuild API and web; no migration.

> Saved H3 shot recovery: blocked Runs can verify previously submitted scene images and the first completed MP4, then continue the existing segmented job without regenerating images. Rebuild API, worker and web; no migration. Live rendering remains unverified.

> Blocked Runs now places review actions beside matching scene evidence without a duplicate image. Historical reviews resolve from recorded tasks and owner acceptance is bound to the inspected image fingerprint. Unresolved reviews show an explicit status and reload action. Rebuild API, worker and web. No migration. Live acceptance remains unverified.

> Runs now shows blocked scene decisions beside the selected run header. The selected run resolves its current review directly, independent of the recent-task list limit. Rebuild API and web. No migration is needed for this fix.

> Long Videos supports Not a music video mode. Import the clip plan without a shared song, then upload audio on individual scenes. Image references still follow the JSON. Scene audio is used from time zero for H3 and padded or trimmed to each scene for export. Apply migration 0096 and rebuild API, worker and web. Live rendering remains unverified.

> Scene review owner actions: Execution Centre offers Accept and continue, Regenerate, and Edit instructions and regenerate on the current blocked scene review. Acceptance retains the exact fingerprinted image and original QA evidence. Regeneration reserves additional resources and reviews the new candidate. Rebuild API, worker and web. No migration. Live acceptance remains unverified.

> Source-video scene review now permits an uncertain identity when the face is cropped or hidden and all other required checks pass. Explicit failures still block. Original review evidence remains visible. Rebuild API and worker; no migration. Live acceptance remains pending.

> ComfyUI live H3 preview: owner-scoped, on-demand WebSocket relay displays standard sampler preview packets and step progress in MiniMax, Agent Studio Runs and production runs. H3 graph submissions allow default sampler previews alongside the node widget. Preview availability depends on ComfyUI sampler support and its launch preview settings. Stop targets the selected H3 job, requires a sole running prompt for interruption, and waits for confirmation. No media is uploaded or published. Rebuild API and web; worker rebuild is required for cancellation reconciliation. Live GPU acceptance remains pending.

> Telegram H3 scene preparation: new source-driven H3 runs require scene quality review. Scene generation uses the planned opening pose, framing and environment with canonical identity authority. Failed or uncertain scene reviews use the configured image correction allowance and otherwise stop before video dispatch. The original video remains an unlocked motion reference. Existing renders are unchanged. This change does not add a short GPU preview or guarantee H3 identity. Rebuild API and worker; live acceptance remains pending.

> Frame evidence reliability: QA/thumbnail gateway probes actual media duration, accurately decodes assigned frame slots, checks output existence and retries nearby when FFmpeg emits no frame. Returns explicit actualSecond for any adjustment while preserving assigned slot IDs. Shared extractor also records actual SEO sheet sample times. Missing/decode evidence returns a controlled error instead of ENOENT/HTTP500; never fabricates a pass. No migration; rebuild API and worker. Live generation acceptance still required.

> Owner retry count is unlimited. Legacy retrySlots remains prepaid capacity only; additional owner retries reserve and charge one task/image against configured workspace daily capacity, preserving future-stage reservations. Retry tasks do not consume the run's original task/image count ceiling. Original failure history, active-run isolation, duplicate retry protection, uncertain upload reconciliation and paid research restrictions remain. Existing blocked runs can use Retry failed step. No migration; rebuild API and worker.

> Thumbnail frame authorization fix: Agent Studio thumbnail IMAGE_GENERATION tasks explicitly assign the current indexed run video and four timestamps. Task frames endpoint accepts only this assigned evidence; admission validates run/creator/project/output and completion requires frame retrieval. SEO timestamp prose cannot authorize arbitrary frame access; thumbnail instruction chooses closest assigned sample. Standalone Generate SEO already has prepared scoped evidence and is unchanged. No migration. Rebuild API and worker. Existing failed thumbnail tasks need fresh assigned input before retry; no video regeneration required.

> Telegram H3 creator replacement: the original performer still is no longer an H3 appearance input (including clip edits); canonical identity and reviewed scene images remain, with the original video unlocked as motion, pacing, camera and expression guidance. QA now authorizes the exact fingerprinted run-bound source still for comparison, samples opening/early/cut/end frames within the existing four-frame contract, and blocks unverified identity without deleting the generated preview or starting SEO. Existing renders are unchanged; use a fresh run to regenerate. No migration or connector protocol change. Live H3 identity accuracy still requires a real generation. Rebuild API and worker.

> Direct project SEO candidate (PR #117): standalone owner task for any available project-linked video, creator-scoped accounts, shared draft writer and local background evidence preparation (16 visual samples in four 2x2 sheets, optional configured local Whisper). Existing draft text and sent posts are preserved; no automatic publication. Production has Generate SEO and a collapsed legacy Drive fallback until live acceptance. API, worker and web rebuild required; hosted executor skill update and live scanner/Whisper/connector acceptance pending. No deployment.

> SEO frame evidence candidate: generated-video SEO tasks may require scoped video frames before completion. Arbitrary linked-video admission, direct project UI, automatic draft persistence, audio/transcript, connector deployment and live acceptance remain pending. No deployment.

> Telegram reference workflow P4/P5 partial candidate: Runs exposes original video downloads. Telegram reports run stage transitions and project links and uploads a completed indexed video when available and within the upload limit. Oversized or inaccessible output falls back to the project link. Notification claims are recorded before delivery to prevent repeated uploads after uncertain responses. Offline tests cover video upload and failure boundaries, source planning validation and analysis durations. Live Telegram/GPU acceptance is pending. Per-clip editing/regeneration and a separate FFmpeg assembly stage on the processing worker are not implemented by this candidate.

> Telegram social-link downloader update: `parseSocialVideoLink` and the pinned yt-dlp path accept Instagram, Facebook and YouTube URLs. Authorized YouTube age-restricted downloads may use the local, read-only `.secrets` mount via the platform-specific `KEMOKEM_YTDLP_YOUTUBE_COOKIES_FILE` or `KEMOKEM_YTDLP_META_COOKIES_FILE` (with `KEMOKEM_YTDLP_COOKIES_FILE` as fallback); cookies are not stored in the repository, image or logs. No migration.
>
> Telegram reference workflow P2/P3 candidate: source-driven planning now requires bounded per-scene source timestamps, action, start/end pose, camera, wardrobe, environment and quality criteria; server validates chronology, non-overlap, source bounds and exact output duration. Scene details feed asset planning, H3 segment prompts and scene-by-scene video review. Existing image review/correction and bounded H3 quality retry remain in force. Source timestamps from contact sheets remain estimates, not continuous-motion evidence. No migration. Workflow-owner edit UI and live acceptance remain to verify.

> Telegram identity-safe reference follow-up: source preparation now selects a face-bearing anchor across the full clip when the configured local Python runtime has OpenCV; otherwise it falls back to the midpoint. H3 receives canonical identity first, the selected frame as pose/style-only, and the source MP4 as unlocked motion/camera context. A source subject must never become the final character by pass-through. No migration; rebuild API and worker and verify one real Ananya/Mehak reference run.

> Runs owner action: accept one successful indexed video as imperfect. Persist the disposition on run, job and project, finish without SEO or publication, leave project IN_PROGRESS for manual review. Other render attempts stay attached and visible in Runs.

> Reference fingerprint fix: new workflow snapshots prefer SHA-256 content hashes, with strict legacy fallback. Canonical, selected style and Telegram frame changes report separately. Runs displays indexed video outputs, including earlier render attempts. Existing mismatched legacy snapshots require a new run; no automatic reapproval or migration.

## Workflow rerun controls

Runs can start a fresh execution from the current saved workflow, retaining the original Telegram reference binding when applicable. The original run remains unchanged. Blocked hosted tasks use the existing reserved retry and upload reconciliation path. Blocked native operations require owner inspection and reuse their original job payload. Uncertain external writes and paid research must be reconciled before replay. Native GPU failures without a recoverable task require a fresh run. Verify CI and live behavior before deployment.

> Telegram execution diagnostics candidate: Execution Centre lists owner-scoped Telegram requests, including pre-admission blocks. New failures retain safe application error messages and reconcile committed runs. Historical generic errors cannot be reconstructed. No automatic retry or deployment.

> Integration activity UI: Settings → System → Activity log filters Telegram and ChatGPT with paged owner-only history. Pending ChatGPT approvals appear at the top of Today; old integration approval links redirect. No migration.

> Telegram text-then-video candidate: migration 0092 adds a 10-minute owner-scoped pending MP4 request for enabled VIDEO commands, with /cancel and revision checks. Deploy API and worker after migration and verify a paired private-chat run. No live generation or publishing performed.

> Reference analysis candidate: see [Telegram workflow ingress](TELEGRAM_WORKFLOW_INGRESS.md) for Windows worker setup, analysis-only behavior, limits and release checks. Live Windows acceptance remains pending.

> Telegram ingress P0/P1 candidate: [setup, security and release gates](TELEGRAM_WORKFLOW_INGRESS.md). Migration 0090 adds owner-only bot pairing, revision-pinned exact workflow triggers and durable requests. Native local MP4 preparation, optional CPU pose evidence and scoped planning-frame retrieval reuse Agent Studio. No production activation, paid calls or publishing. P2 workflow authoring and live acceptance remain pending.

> Long-video plan verification (PR #92): applying a clip plan now verifies every persisted prompt, label, timing, render mode, ordered pictures, actual reference rows and existing take paths. The editor suspends stale scene saves, waits for outstanding writes, discards drafts whose server baseline changed, and compares a fresh project read with the verified import receipt before allowing rendering. A failed readback blocks rendering in that editor until a successful reapply. Existing takes are not regenerated or deleted. The 70-section integration regression exercises the real import service; deployment and live project verification remain separate.

> Interactive image approval fix (candidate): local owner credentials with `production.execute` and the image scope may use the configured dedicated Windows upload root without manual review. Existing UGC scene/product slot file-ID-only replacements may execute with `ugc.write`, `production.execute`, a matching revision and available same-project indexed images. Other workspace changes, publication, paid generation and destructive actions keep their existing rules. No migration; rebuild API after tests and merge. Existing pending/rejected requests are not silently approved.

> Studio production project pickers (web-only): offer Draft and In-Progress only, hiding Ready, Published and Archived. Shared LTX, MiniMax H3, Qwen and VoiceStudio selectors clear a stale finished selection; UGC campaign settings retain an existing linked project without offering finished projects for new selection. Production, History and existing media remain intact. No migration or GPU jobs; rebuild/recreate web only.

> Interactive production control candidate: see [API contract and release gates](INTERACTIVE_PRODUCTION_API.md). Migration 0089 adds opt-in separately scoped local interactive control while the hosted Agent Studio credential stays exclusive. New audio, UGC, animation, face and authenticated download operations reuse the same production services. Existing task claims, review gates and resource reservations remain; deploy and refresh the private connector with distinct credentials before any live acceptance. No production actions performed.

> UGC playback/audio hotfix candidate: direct authenticated range streaming (no JSON envelope), audible proposed preview, and locked recordings for new H3 dialogue and narration. Natural-only H3 needs an explicit library audio bed; photos keep post narration. Existing exports are not rewritten. Verify live range playback and worker audio before release.

> VoiceStudio PWA layout candidate: explicitly bounded single-column grid below desktop, shrinkable cards and controls, wrapping connection/history text and constrained audio player. Saved voice and standalone design behavior, approval, queue and API remain unchanged. Mobile regression checks card/control bounds at 360px with long worker and job text. Web-only; no migration, GPU execution or deployment. Rebuild web after review and merge.

> Agents UX: reusable roles are the default searchable category/usage-filtered library with a selected inspector, immutable revision history, exact saved workflow pins, JSON import/export/template, cloning, offline fixture validation and direct pinned-role Playground navigation. Native operations remain visible but not live AI-testable. Legacy agent-owned configurations are retained under collapsed Workflows compatibility tools, including configuration, schedule, run, history, clone, import and export; no records or schedules are deleted or changed. Overview no longer expands legacy cards.

> Playground UX candidate: owner-scoped creator context and read-only typed preview; optional pinned workflow/node with saved upstream DAG outputs; test-only execution remains isolated, never runs routing, GPU or publishing. New test_config column retains original fixture and workflow binding for reuse. Keep authorization and paid-credit confirmation explicit, re-resolve context server-side at admission. Historic rows retain resolved input and results.

> Native event result contract correction: task.get returns a task-specific JSON Schema generated from the strict Zod result validator and a scoped creator context (brand fallback, configured AI profile, channel goals; approved creator lessons for Playground only, workflow-pinned learning remains in instructions). Completion returns safe field paths for rejected shapes and preserves the claim for one corrected submission; never repeat provider operations. Playground shows creator context, request ID and lifecycle timestamps. Hosted Site must forward the resultSchema and safe validation error details rather than reducing failures to INVALID_ARGUMENT. Existing Site/event subscription must be retained. Signed callback tests are simulated transport, not actual Work acceptance; no production media or paid calls for verification.

> Draft workflow and bundle imports validate scoped worker identity, not current GPU compatibility. New H3 runs snapshot the Queue default segment duration (8 seconds, configurable 4–9) unless overridden in the workflow; final remainder may be shorter. Planning instructions override illustrative imported timing and the plan is validated before assets/render. GPU allocation evaluates the longest actual H3 segment, not the assembled video duration. An unavailable or incompatible worker leaves the render waiting; saved worker limits are not changed automatically. Existing run snapshots without the new timing field retain legacy timing. Migration 0069 is additive.

> Workflow regex security candidate (PR #27): user-configured workflow matching uses pinned RE2JS 2.9.1 (non-backtracking) for both compilation and evaluation, while retaining the existing 100-character pattern and 2000-character input bounds and explicit rejection of nested quantifiers, backreferences and lookaround. Keep adversarial regression tests. RE2 syntax differences can reject previously accepted JavaScript-only expressions; revalidate existing regex definitions before enabling. Candidate code is not deployed; CodeQL and CI must confirm.

> Shared skill JSON import/export (PR #27 candidate): Skills accepts one portable `{"name":"...","instructions":"..."}` file at a time (100/4000 character limits), previews it in the existing editor and saves through the owner-only skill API. An exact unique name match creates a new immutable version only on explicit save; ambiguous names are rejected. Existing pinned revisions and inline workflow skills are unchanged. The V2 starter kit individual `skills/*.json` files use this shape; the catalogue is reference-only. Remove equivalent inline skills before pinning shared versions (maximum five resolved skills). No migration or deployment.

> Agent Studio Queue reuses the existing MachineOverview and machine-monitor service, Windows task restart route, worker registry and live ComfyUI queue. Never use last_ok (a historical model inventory check) for automatic or pinned render admission. Policies default to suggested values based on existing primary/secondary roles; explicit Save is required, and LTX compatibility must be confirmed. One GPU job per worker remains fixed. No new Windows agent, device pairing, credentials or migration.

> Workflow Engine V2 candidate (PR #27): [architecture, configuration and acceptance gates](WORKFLOW_ENGINE_V2.md). Migration 0068 adds durable DAG node state, GPU policies, native queues, reference approvals and live playground runs. Existing v1 workflows remain supported. No deployment or live acceptance claimed. P2 remains deferred.

> Workflow orchestration extension: [candidate implementation and release boundaries](WORKFLOW_ORCHESTRATION_COMPLETION.md) describes dependency-ready task admission, conditions, context mappings, authorized MP4 import, reference audio extraction, visual editing and fixture validation. P2 is deferred; live acceptance and unrestricted DAG/role execution remain unverified or outside this candidate.

> Architecture correction: [Reusable agents and independent workflows](REUSABLE_AGENT_WORKFLOWS.md) describes migration 0067, independent workflow definitions, pinned creator-independent role revisions, import/export bundles, legacy adoption, scoped parallel and conditional execution, approved indexed audio and outstanding release gates. Preserve prior contracts and do not start P2 until accepted. This is candidate code, not deployment evidence.

> Commit quality (2026-11-28, PR #27): Prettier and ESLint keep their existing configuration. Run `pnpm hooks:install` once per local checkout; the hook auto-fixes fully staged files and blocks lint errors or partial staging. GitHub API changes must pass Code quality on a candidate branch before advancing the PR. See [AGENTS.md](../AGENTS.md#commit-quality). No runtime or deployment changes.

> Security source audit (2026-11-16, `security_check_comprehensive`, NOT DEPLOYED): Signed file media URLs are now tenant-scoped (v2), with ownership verified before token creation and on every streaming request. Existing v1 links cease to work after deployment. Livestream library lookups include organization scoping. Direct AI, long-video, content and ComfyUI mutations use configured-origin CSRF checks. Fastify trusts one Caddy proxy hop. Review `docs/security-review-comprehensive-2026-11-16.md` for CI, residual risk and rollout requirements. Run typechecks, unit and integration tests, and verify media ingestion and app origins before merging. No live host was modified.

> Security review (2026-11-15, branch `security_review`, not deployed): password creation/reset now requires 12 characters; existing credentials continue working. CSRF validation accepts only configured `APP_BASE_URL`/`ALLOWED_ORIGINS` for requests with an Origin header, and livestream multipart upload now calls the same validator. Review and set allowed browser origins before deployment. Run `pnpm check`, `pnpm test:integration`, and `pnpm test:e2e`; no tests or deploys were executed by the GitHub connector session.

# Creator OS — agent handoff (read this first)

One-file briefing for a new AI agent or a person picking up this repository. It says what the product is, where the code lives, how a change is made, which commands deploy it, and what is true right now.

Deeper detail, when you need it: `AGENTS.md` (short rules), `docs/PRODUCT_SPEC.md` (full intent), `docs/ARCHITECTURE.md`, `docs/DECISIONS.md`, `docs/IMPLEMENTATION_PROGRESS.md` (ledger), `docs/OPERATIONS.md` (backup and the scanner), `docs/EXTERNAL_PREREQUISITES.md`, `docs/TEST_MATRIX.md`, `FEATURES.md`.

**Keep this file current.** If you change a screen, an API, a migration, a command, or what is actually running, update the matching section here in the same change. Do not leave the next agent reading yesterday's behavior.

Last updated: 2026-11-07, on the Ubuntu host `guardobox`.

The preview worktree and port 8444 are gone. This folder on `main` is the live site, `https://os.goyalfamily.ca`. Branch `old_os_ux` is the rollback.

## Current Agent Studio handoff — 2026-11-28

**Status: draft PR #27, branch `feat/agent-studio-chatgpt`. Application implementation is not live production acceptance.** The owner wants a niche-agnostic autonomous production engine, with Kemokem controlling scheduling, durable state, media, rendering and readiness, and ChatGPT executing scoped creative tasks via the existing private MCP Site. The initial creators are Ananya (fitness H3 Shorts) and Mehak (music LTX Shorts). New channels should eventually be configurable without writing new application code.

### Read only the relevant source of truth

- [Agent Studio implementation and release gates](AGENT_STUDIO_IMPLEMENTATION.md): workflows, budgets, isolation, P0 and rollback.
- [Agent task contract](AGENT_TASK_CONTRACT.md): versions 1–3, signed events, claims, native image transfer, typed results and hosted connector requirements.
- [Production skill](connectors/kemokem-production/SKILL.md): task execution and existing interactive creative workflow.
- [Durable creative production](DURABLE_CREATIVE_PRODUCTION.md), [MCP creative execution](MCP_CREATIVE_EXECUTION.md) and [H3 continuation](H3_PRODUCTION_CONTINUATION.md): existing render, review and publishing paths. Reuse these rather than replacing them.

### Application functionality implemented in the branch

- Owner-only `/agents` dashboard: disabled agent creation, creator/subscription selection, immutable configuration revisions, inline skills and owner-approved memory, manual and daily Vancouver schedules, configurable videos per run, history, pause/resume/stop and resource settings.
- Supported workflows: STRATEGY, SCRIPT, IMAGE, H3_SHORT and LTX_SHORT, optionally preceded by vidIQ research. Short duration is 3–30 seconds; LTX requires approved audio and LoRA. H3 can reserve up to two corrective renders. The backend owns render submission, exact indexed output, review, SEO, thumbnail, publishing draft/cover and authoritative READY transition. READY always requires human review before publication.
- Native webhook event `kemokem.task.requested` carries request ID, task type and schema version, not private creative context. Stable task IDs, signed principal, claim leases, bounded delivery attempts, typed completion, exact media proofs and late-result rejection are enforced. Preserve the independently verified historical diagnostic event `kemokem.diagnostic.requested`. Do not use polling or legacy ChatGPT schedules as a substitute for native event execution.
- P0 scene planning uses the creator-approved searchable image catalogue. Each short can request up to three scene/wardrobe/location/equipment assets (one starting image for LTX). Every scene has its own mapped SCENE reference; supplementary assets can overlap. Canonical reference fingerprints, creator ownership and current asset fingerprints are checked. New images are not automatically approved for future reuse.
- P0 independent IMAGE_REVIEW retrieves the actual candidate and canonical references, records six distinct checks (identity, wardrobe, equipment, setting, anatomy, artifacts), requires declared checks to pass and blocks uncertainty or failure. Optional one confirmed correction per asset; no render before the review gate. H3 receives per-segment references. VIDEO_REVIEW is frame-based and must not claim to have observed continuous motion, spoken audio or lip-sync.
- P0 whole-run reservations account for all videos, tasks, image attempts, corrective renders, optional research and owner retry slots before admission. Atomic debits, unused capacity released on completion/stop, no refund of admitted attempts. Current-day reservation expires at the Vancouver day boundary. Defaults: 12 admitted tasks/day, 2 active tasks, 24 image uploads/day, 2 render reservations/day, 20 vidIQ credits/day; configurable where supported. These are local controls, not provider-side or hardware-wide guarantees.
- P0 stage recovery reconciles verified completed uploads or retries an eligible terminal task using reserved capacity without erasing history. Uncertain scanner writes, paid research, failed GPU renders and unknown side effects are not blindly replayed. Offline workers wait rather than duplicate jobs. Persistent capability evidence is per subscription and expires after seven days; scheduled runs require fresh required evidence and a completed manual run of the same revision/subscription. Existing notification delivery settings govern deduplicated blocked, completed and schedule-admission notices.

### Agent JSON import/export

Use the Agent Studio header to download a template or import a version-1 JSON configuration. Export JSON from an agent card. Optional creator/worker names resolve only to a unique current workspace record; other references require real IDs. The owner-only `POST /integrations/ai-gateway/agent-studio/agents/import-preview` route validates without persisting. The existing Review and Save path creates a disabled agent with an immutable workflow revision. No migration, credential import, execution, schedule activation or publishing occurs during import. Integration and browser tests cover malformed files, invalid dependencies, preview without writes, disabled creation and export.

### Source map

- **Agent configuration, stage registry and budgets:** `packages/services/src/agent-studio-contract.ts`.
- **Scheduler, durable run orchestration, stage recovery:** `packages/services/src/agent-studio.ts`.
- **P0 resource reservations, asset catalogue, capability evidence:** `packages/services/src/agent-p0.ts`.
- **Typed v1/v2/v3 tasks:** `packages/services/src/agent-task-contract.ts`.
- **Task claims, delivery, authorization and completion:** `packages/services/src/mcp-agent-tasks.ts`.
- **Owner dashboard API:** `apps/api/src/routes/agent-studio.ts`.
- **Signed MCP task routes and native uploads:** `apps/api/src/routes/ai-gateway-agent-events.ts`, `ai-gateway-binary.ts`, `ai-gateway.ts` (same directory).
- **Owner UI:** `apps/web/src/components/agent-studio-card.tsx`, `agent-asset-catalogue.tsx`, `agent-tasks-card.tsx` (same directory).
- **H3/LTX and READY finalization:** `packages/services/src/production-plan.ts`, `production-external.ts`, `production-quality.ts` (same directory).
- **Notifications:** `packages/domain/src/notification-events.ts`, `packages/services/src/notifications.ts`.
- **Migrations:** `packages/db/drizzle/0062_agent_tasks.sql`, `0063_agent_studio.sql`, `0064_agent_quality.sql` (same directory).
- **Regression coverage:** `packages/services/src/agent-studio-contract.test.ts`, `agent-task-contract.test.ts` (same directory); `tests/integration/test/agent-studio.test.ts`, `mcp-agent-tasks.test.ts` (same directory).

### Safety and release status

- Keep exclusive hosted mode distinct from ordinary interactive access. Current design is mutually exclusive; special signed routes remain available when generic catalogue is empty. It does not isolate all host plugins. Never relax claims, scope checks, tenant isolation or approval rules to make a test pass.
- Optional vidIQ research is owner-opted-in: one 5-credit outlier call and optionally one 10-credit Short analysis per reservation. Host-reported receipts are not independent provider enforcement. Never invent receipts, spend outside authorization, add an automatic paid fallback or automatically publish. Keep canonical creator identity intact.
- Last owner-supplied deployment report: Guardobox at `56010c5`, migration 0063 applied (0062 intact), private Site v20 live, v22 staged for v1/v2, installed skill 1.1.6 with 1.1.7 candidate. These are historical reported values, not a new live inspection. P0 migration 0064 and v3 contract changes are in the draft branch; no live application, Site or skill deployment was performed during P0 or commit-quality work. Do not assume the deployed version matches the branch.
- Latest verified quality checkpoint: commit `9a6e4b8` passed repository-wide Prettier, ESLint (zero errors; existing warnings visible) and 3/3 hook tests in [Code quality run 46173251309](https://github.com/goyalvipul/creatoros/actions/runs/46173251309). Earlier P0 CI reached browser E2E after integration; recheck exact current CI before reporting acceptance.
- Keep PR draft and native schedules disabled until full release validation, matching application/Site/skill, actual production subscription and end-to-end H3/LTX projects through READY are demonstrated. Historical diagnostic completion alone does not establish production execution. Use the release gates and rollback procedure in the implementation document.

### Remaining approved scope

P0 core application implementation is committed; live semantic image review, uncertain-write recovery and failed-render handling remain limited or unverified. Finish code defects, CI and controlled acceptance rather than calling it production-grade.

P1 application candidate: [P1 scope and acceptance](AGENT_STUDIO_P1.md) records migration 0065, bounded dependency-validated graph editor, shared immutable skill versions, creator feedback/approval/revocation, weekly and same-day run-event triggers, verified analytics snapshots and pending learning, and opt-in separate local read-only access during hosted exclusive execution. Full simultaneous hosted interactive writes, multiple time slots, arbitrary external triggers and unrestricted DAG execution remain outside this candidate; do not claim complete isolation or full automation. Native contract v4 and live acceptance remain pending. P1 logic: `packages/services/src/agent-p1.ts`; UI: `apps/web/src/components/agent-knowledge.tsx`, `agent-workflow-builder.tsx`.

P2: native long-video orchestration using existing long-video editor, song timelines and scene-specific references, narration/TTS capability where authorized, faceless workflows, B-roll, captions, audio and automated assembly. Confirm actual provider and production capabilities before claiming support. No new infrastructure, mandatory Gemini, local LLM, Hermes or n8n without an explicit evidence-based decision.

### Development and quota policy

Do application development, migrations, UI, tests, CI diagnosis, documentation and MCP contract source through the existing GitHub branch when possible. Reserve Codex for hosted MCP implementation, native attachment bindings, private Site publication/installed skill and local/server operations inaccessible here. Consolidate hosted changes into one handoff after application scope is ready; do not repeatedly spend Codex quota on application changes or premature release loops. Keep existing services and migration history intact. No new PR or private Site for this project unless the owner requests it.

Install local hooks once with `pnpm hooks:install`. Use `pnpm quality:staged:fix` before a local commit, `pnpm quality:staged` for staged validation, and `pnpm check` for format/lint/type/unit. Remote GitHub API commits bypass hooks: validate on a `quality-preview/` candidate branch using the read-only Code quality workflow before fast-forwarding the existing PR with the expected original head. Do not skip checks or suppress lint rules. Keep full CI and live acceptance separate from formatting success.

## 1. What this product is

Creator OS is a private, self-hosted app for one owner. The owner runs a virtual singer, **Mehak**, and will add more brands later. The daily question is: what have I created, on which machine, where has each version been posted, which message or payment needs a reply, and what should I do next.

It must stay useful with zero third-party credentials. Nothing is posted, emailed, or paid until the owner presses the button for that one action. Indexing never moves, renames, or deletes original media. Those three happen only when the owner confirms that one file in the library, and only on the PC that holds it.

Today it is a single owner. Every owned row is scoped by `org_id`. Roles are VIEWER < EDITOR < OWNER.

### How the owner's world is organized

```
Brand (Channels page: Mehak, and later others)
  └─ Channel (a purpose under that brand, for example the main Mehak channel)
       └─ Social account (YouTube, Instagram, Facebook, TikTok, …)
            linked to a provider connection in Integrations

Creative project (Production) and logical asset (Library → Assets)
  └─ Distribution variant, called a "title" on the Publishing plan
       └─ Attached library videos (file instances on a Windows PC)
            └─ One publish action per file per account
```

Brands, channels, and accounts are created on **Channels**. Production projects and Publishing titles can belong to a brand. A new brand does not appear in Publishing until it exists on Channels. Its accounts show up as columns only after they are added under that brand's channels. Those columns, and the other compact account chips, show the platform mark from `apps/web/src/components/platform-logo.tsx` plus the handle. Dropdowns, field labels, and sentences still spell the platform name. Rebuild with `docker compose up -d --build web`.

## 2. Rules that do not bend

1. Indexing never modifies, moves, or deletes original media. Rename, move, and delete run only after the owner confirms that one file, on the PC that holds it, inside a folder that PC already indexes. A confirmed folder delete removes that folder and the files inside it, and it cannot remove the whole indexed root. An upload from a publishing title writes one new file into a folder that PC already indexes and does not overwrite a file already there.
2. Nothing is sent, posted, or paid without an explicit owner action on that item. A clear collaboration email can open a pipeline item and a draft production project; it does not create a deal, send a reply, or post anything.
3. No fake data. An unconfigured integration reports `NOT_CONFIGURED` or `BLOCKED_EXTERNAL` and the next human step. Demo rows are labelled DEMO and can be removed.
4. Postgres and Redis are not published beyond loopback. No default password. Secrets live only in `.env`, never in code, logs, chat, or git.
5. Counts come from their own tables. Never count by joining file instances × publications × deliverables.
6. A file is "missing" only after complete scans plus a grace period. Offline is not missing.
7. Say what you ran and what you did not. A written test that was not executed is not evidence.

## 3. Where the code lives

```
apps/api            Fastify REST under /api/v1. Routes: src/routes/{core,content,storage,work,socials}.ts
apps/worker         BullMQ. Scheduled jobs in src/jobs.ts. On-demand jobs (sync, backup, publish) in src/main.ts
apps/web            Next.js App Router PWA. Screens in src/app/(app)/*. The installed phone app draws under the status bar (`viewport-fit: cover`). The top bar has a `safe-top` spacer (`env(safe-area-inset-top)`); the bottom nav uses `safe-bottom`. Kemokem logos and icons are the named files in `apps/icons`, served from `public/brand`.
apps/scanner-agent  Go. Windows service, a Mac left running in Terminal, or Linux systemd. `pnpm agent:build` writes the Windows exe and `creatoros-agent-darwin-arm64`. Scans are read-only. Confirmed rename, move, and delete are the only writes.
packages/domain     Enums, Zod, pure rules
packages/db         Drizzle schema in src/schema/*, SQL migrations in drizzle/*.sql plus drizzle/meta/_journal.json
packages/services   All business logic. The API, the worker, and tests call this. Do not put rules only in a route.
packages/connectors Platform HTTP: Google, YouTube, Gmail, Meta, publish uploads, Postiz, Todo
packages/ui         Shared UI bits (the app's own components are apps/web/src/components/ui.tsx)
infra/docker        Dockerfile (one file, targets migrate / api / worker / web) and Caddyfile
infra/scripts       dev, backup, restore, diagnostics, restart-test, tailscale, agent build
tests/integration   Vitest + real Postgres
tests/e2e           Playwright, desktop and 360px
```

HTTP: `makeRouter` in `apps/api/src/http.ts`. GET defaults to VIEWER; other methods default to EDITOR. Responses are `{data, meta, error}`. Viewer-private GETs are the `PRIVATE_GET` regex in that file.

UI components used everywhere: `PageHeader`, `Select`, `Button`, `ActionButton` (confirm + toast), `FormDialog`, `useApi`, `post`, `put`, `del`, `refresh` from `@/lib/api` and `@/components/ui`.

### Screens

| Path                                                                            | What it is                                                                   |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `/`                                                                             | Today command center: plan, focus, review, capacity, and the workspace photo |
| `/today`                                                                        | Inbox and today                                                              |
| `/content`                                                                      | Ideas                                                                        |
| `/production`, `/production/[id]`                                               | Projects, scenes, checklists                                                 |
| `/library`                                                                      | Files across machines. Filters, upload marks, Extra tag                      |
| `/publishing`                                                                   | Plan matrix: titles × accounts for the selected brand                        |
| `/publishing/[variantId]`                                                       | One title: link videos, publish each file to one account                     |
| `/calendar`                                                                     | Publications, deadlines, commitments                                         |
| `/collaborations`, `/collaborations/threads/[id]`, `/collaborations/deals/[id]` | CRM, email, invoices                                                         |
| `/collaborations/invoices/new`, `/collaborations/invoices/[id]`                 | Invoice document: from, to, lines, bank details                              |
| `/socials/*`                                                                    | Comments, inbox, leads, scheduled. Not the email inbox                       |
| `/channels`                                                                     | Brands → channels → social accounts                                          |
| `/storage`                                                                      | Devices, scan roots, pairing. Folder rows have Edit and Scan now.            |
| `/integrations`                                                                 | OAuth and opt-in scopes                                                      |
| `/analytics`, `/workflows`, `/settings`                                         | Reports, automations, health, demo data                                      |

### Route files

| File                             | Owns                                                                |
| -------------------------------- | ------------------------------------------------------------------- |
| `apps/api/src/routes/core.ts`    | Auth, health, settings, search                                      |
| `apps/api/src/routes/content.ts` | Brands, projects, assets, publishing, publications                  |
| `apps/api/src/routes/storage.ts` | Devices, roots, library, file stream, library marks                 |
| `apps/api/src/routes/work.ts`    | Integrations OAuth, mail, CRM, backups, jobs, Today board and cover |
| `apps/api/src/routes/socials.ts` | Social inbox, comments, workflows                                   |

### Migrations

Hand-written SQL in `packages/db/drizzle/NNNN_name.sql`, plus a new entry in `packages/db/drizzle/meta/_journal.json` (next `idx` after the last one). Update the matching Drizzle table in `packages/db/src/schema/`. Do not edit a migration that has already been applied on the server.

The `migrate` container runs these once, before the API starts. It does not run again just because you rebuilt the API. Current last migration: **`0038_brand_cover`** (`brands.cover_path`). A workspace is a brand. The sidebar name (and More on a phone) switches or creates one. `GET /today/board?brandId=`, `GET /calendar?brandId=`, and `GET /publishing/matrix?brandId=` follow it. The oldest brand keeps the organization photo; a new workspace starts with no photo. `POST /today/cover` with `brandId` stores `covers/b-{brandId}.*`. Library stays unfiltered. Tasks stay in `internal_actions`. `/today` is still the inbox. Rebuild with `docker compose up -d --build --force-recreate migrate api web`.

## 4. How to change or add a feature

1. Read this file and the service you will touch. Follow an existing function instead of inventing a new pattern.
2. If the database changes: next SQL file, journal entry, Drizzle column. Prefer a nullable column or a new table over rewriting history.
3. Put the behavior in `packages/services`. Routes stay thin.
4. Add the route with `makeRouter`. Side effects that must not double-run go on a BullMQ job with `attempts: 1` and a claimed database row (see publish).
5. Build the screen in `apps/web/src/app/(app)/`. Empty, error, and offline states are part of the screen. Keep it usable at 360px.
6. Add an integration test under `tests/integration/test`. The owner sometimes says not to run it; still write it, and say you did not run it.
7. Update this file and `docs/IMPLEMENTATION_PROGRESS.md`.
8. Deploy with the command in section 6. `docker compose build` alone does not change the site the owner is looking at.

Do not commit unless the owner asks. Do not push. The owner pushes.

## 5. What is true right now (2026-10-19)

These behaviors are in the working tree. They are on the running site only after the deploy command in section 6 has been run since the edit.

### Today on a phone

Settings → AI shows ChatGPT plan as approval required. Prompt buttons do not call OpenAI, and `OPENAI_API_KEY` is not used. The interest form is `https://openai.com/form/sign-in-with-chatgpt-interest/`. Gemini still uses `GEMINI_API_KEY`. The guide is `docs/AI_INTEGRATIONS.md`. Rebuild `docker compose up -d --build --force-recreate api web`.

The desktop sidebar wordmark sits close to the top of the rail and close to YOUR WORK. The extra space was padding on the rail (`pt-2`), under the logo (`pb-1`), and above the first group label (`pt-2`) in `apps/web/src/components/shell.tsx`. Rebuild `web`.

The chosen workspace stays selected when you change pages. The header shows `Workspace / {name}` next to a search labeled `Search workspace`, on the phone as well as on a wide screen. That name opens the list and can add a workspace. Settings → Workspace can add one too. The bottom-left name is the same switcher. It lists brands and can add one. Today, Creative Studio, Production, ideas, Publishing, and Calendar show that brand. The library stays the full index. The phone’s bottom bar is Today, Studio, Production, Publishing, and More. The same switcher is at the top of More. Studio opens Creative Studio (`/comfy`). Content stays under More. Light-theme text stays dark when the phone’s own appearance is dark. The workspace photo fills the Today banner on a narrow screen. The notification list opens under the header across the width of the phone. The installed status bar uses the app’s theme color (`default`, not translucent white). Rebuild `web`. A phone may keep the old status-bar style until the home-screen app is removed and added again.

### Publishing

- The plan dropdown is **brands** from Channels (`GET /catalog`), not creative projects. `GET /publishing/matrix?brandId=` limits both the account columns (via `channels.brand_id`) and the title rows.
- A title created while a brand is selected stores `distribution_variants.brand_id`. Older titles were backfilled from the asset's brand or the project's brand. A title with no brand shows only under **All brands**.
- Each row has an **×** on the right. `DELETE /variants/:id` removes the plan row. The file is not deleted. A publication that already went out stays (`variant_id` is set null).
- Opening a title goes to `/publishing/[variantId]`. **Link a file** lists every video in the same folder on the same machine as that title's asset (`GET /library?kind=VIDEO&assetId=&sameFolder=true`). A folder asset already holds those files. A title whose asset only has one of them still offers the rest of that folder. Unlink does not delete the file or a post already sent.
- **To match** lists posts imported from a connected account that are not attached to a plan. Each row opens the library file when one is stored (`/library?file=`), and opens the platform URL otherwise. **Link to plan** calls `POST /publications/:id/link-variant`. The plan list follows the brand filter.
- **Publish** is per file and per account. Same `requestId` does not upload twice. Worker job name `publish`, queue `requests`, `attempts: 1`. The draft row is claimed from `QUEUED`. States: `QUEUED`, `UPLOADING`, `PUBLISHED`, `FAILED`, `UNCERTAIN`. Uncertain means bytes may have arrived; do not auto-retry.
- **Schedule** on a plan cell (`POST /publishing/schedule`) asks for the same fields as Publish for that platform, plus a local date and time. The draft stays `SCHEDULED` (`publish_drafts.scheduled_at`, migration `0021_publish_schedule`) until the worker job `publish-due` (every minute) claims it and runs the same upload. The plan cell shows **Scheduled** and that date and time. The PC that holds the file must be on at that time. Rebuild `migrate`, `api`, `worker`, and `web`.
- The worker streams the file from the online Windows agent with the same signed URL as `/files/:id/stream` (`packages/services/src/agent-file.ts`). If that PC is off, the draft becomes `FAILED` and is not marked published.
- YouTube needs opt-in scope `youtube.upload` (**Enable uploads** on Integrations). Privacy must be chosen; nothing defaults to public. The publish dialog also asks for Video or Short (`publish_drafts.content_form`, migration `0015_youtube_form`). YouTube has no upload flag for that: a Short is a vertical or square file of at most 3 minutes, and choosing Short adds `#Shorts` to the title. Description is the description only. Tags go to `snippet.tags` and are not copied into the description. Playlists are listed with `youtube.readonly` and created with `youtube.force-ssl`; the video is added to the checked playlists after upload. AI use Yes/No is `status.containsSyntheticMedia` (`publish_drafts.ai_use`, migration `0031_youtube_playlist_ai`). The file is streamed with `duplex: 'half'`; without that, Node rejects the body before YouTube sees it. Facebook Page video needs opt-in `pages_manage_posts` (**Enable Page videos**). That scope is not part of a normal Page reconnect. The upload goes to `graph-video.facebook.com` as form fields (Graph ignores a JSON body) and declares the byte length actually read, in the `end_offset` chunks Facebook returns. Declaring the older scanned size makes Facebook return error 6000 / 1363045. A failed or uncertain upload keeps **Try again** enabled. Only an in-progress upload or a published post locks the button. Instagram Login does not accept the file bytes (`upload_type=resumable` is ignored and Instagram answers `video_url is required`). The worker gives Instagram a 30-minute signed `GET /api/v1/files/:id/stream?token=` on `APP_BASE_URL`. Instagram downloads it while the owning PC stays on. The original is not copied. The link expires. After publish, the stored link is the platform `permalink`, not `instagram.com/reel/{numeric id}`. A post with no title shows its caption on the calendar. TikTok stays disabled (audit). **Add a live post** is still the manual path.
- A socket `EPIPE` used to exit the worker about once a minute and leave the draft on `UPLOADING`, so Publish spun with no error. The worker now logs that and stays up. On startup it marks any leftover `UPLOADING` draft `FAILED` so Try again is available.
- The variant card icons (`apps/web/src/components/publish-board.tsx`) show `active/attached`. `active` is the number of attached files on that account whose draft is published, scheduled, or sending, plus a published record for that file. A draft that was only typed does not count. `publishingMatrix` in `packages/services/src/publishing.ts`. Rebuild `api` and `web`.
- Publish this video keeps the title, description, and the other fields on each social icon while you switch among them. The saved draft is loaded the first time that icon is opened. Typing after that stays until you leave the page. Code: `apps/web/src/app/(app)/publishing/[id]/page.tsx`. Rebuild `docker compose up -d --build --force-recreate web`.
- A video thumbnail is chosen under the live preview on the publishing title and under the Production publishing preview (`apps/web/src/components/publish-cover.tsx`). Six frames are grabbed in the browser from the file stream, or the owner uploads a JPEG, PNG, or WebP under 2 MB. One choice is stored on that attached file (`publish_items.cover_path`, `cover_offset_ms`, `cover_source`, migration `0037`). YouTube `thumbnails.set` and Facebook `/{video-id}/thumbnails` get the picture after the video is up; a refusal stays on the draft and does not unpublish. Instagram gets `thumb_offset` for a frame, or `cover_url` for an upload at `GET /api/v1/publish-items/:id/cover?token=` (signed, no cookie). TikTok gets `video_cover_timestamp_ms` for a frame only. Threads picks its own frame. Rebuild `docker compose up -d --build --force-recreate migrate api worker web`.
- Code: `packages/services/src/publishing.ts`, `packages/services/src/publish-run.ts`, `packages/services/src/publish-cover.ts`, `packages/connectors/src/publish-upload.ts`, `apps/worker/src/jobs.ts` (`jobPublish`), `apps/web/src/app/(app)/publishing/`.
- Test written, not run: `tests/integration/test/publishing-upload.test.ts`. Not live-verified against YouTube, Instagram, or Facebook.
- Instagram Publish stays available for the form that has not been sent. A reel and a trial reel are two posts of the same file (`publish_drafts.sent_posts`, migration `0051_instagram_sent_posts`). Checking **Post as a trial reel** after the reel is published turns Publish back on. The form that already went out stays disabled. Rebuild `docker compose up -d --build --force-recreate migrate api worker web`.
- Live Instagram for @mehakviking has been Meta `API access blocked` (OAuthException 200). The button should show that error. Reconnect does not clear a Meta block.

### Content ideas

- Status path on each card: New → Start researching → Approve, Reject, Archive, or Delete. **Bring back** restores an archived idea to the status it had before archive (`ideas.archived_from`), and a rejected idea to New. Delete sets `deleted_at`. It hides the idea and leaves any Production project that was already created.
- **New idea** and **Edit** are pages (`/content/new`, `/content/[id]`), not a dialog. The form opens with every field filled in. Saving an idea that already has a project does not change that project.
- Pitch is no longer a separate box. **Detailed concept** is the writing field at the top. Old pitches are shown in that field the first time you edit them. Search looks at the concept text. **Dictate** on that field uses the browser speech service (Chrome or Edge); other browsers show the control disabled. Caddy must send `Permissions-Policy: microphone=(self)`. `microphone=()` blocks the laptop prompt; phone browsers often ignore it. Restart Caddy after changing `infra/docker/Caddyfile`.
- Unsaved writing is stored in this browser (`localStorage` key `cos-idea-draft:`). Closing the app and opening New idea or that idea again restores it. **Discard** clears it. **Capture** or **Save** clears it after the server accepts the idea.
- Extra fields: song title plus an optional library audio file, detailed concept (bold, italic, underline, lists; emoji is plain text), audience, competitor, hook, narrative, and distribution. Detailed concept is stored as HTML and sanitized in `packages/domain/src/rich-html.ts` (those tags only, no attributes).
- **Make a project** copies those fields onto the project, along with the brief and concept the project already had. Production → Details → Edit changes the project copy. Later idea edits do not follow it.
- Code: `packages/services/src/projects.ts` (`createIdea`, `updateIdea`, `deleteIdea`, `convertIdea`), `apps/api/src/routes/content.ts`, `apps/web/src/app/(app)/content/page.tsx`, `apps/web/src/components/creative-fields.tsx`, `apps/web/src/app/(app)/production/[id]/page.tsx`. Migration `0012_idea_brief`.

### Production board

- `/production` is a five-lane board: Draft, In-Progress, Ready, Published, Archived (no stage tabs). Drag a card onto another lane to call `POST /projects/:id/stage`. Ready and Published still need the required checklist unless the owner overrides (recorded). Owners see an **X** on each card that soft-deletes (`DELETE /projects/:id`, `deleted_at`); files and posts stay. Old stages APPROVED/GENERATING/EDITING/QA map to In-Progress; DISTRIBUTING maps to Published (migration `0020_project_board`). Rebuild `api` and `web` after migrate.
- Code: `packages/domain` (`PROJECT_STAGE`), `packages/services/src/projects.ts` (`changeStage`, `deleteProject`), `apps/web/src/app/(app)/production/page.tsx`.

### Library

- List rows include tags (`packages/services/src/library.ts`). The page uses those for YouTube / Instagram / TikTok marks and the Extra tag (`PUT /library/marks`). A missing `tags` array must be treated as empty. Calling `.some` on it crashed the whole Library page.
- Library opens on Assets, then Files, then Duplicates. Opening an asset lists that folder’s files with the same row actions and file detail as the Files tab (`GET /library?assetId=`). **Add to title** on a video attaches it to a publishing title for that asset, or creates the title first (`POST /variants`, then `POST /variants/:id/files`). Nothing is posted. Versions still unlinks a file from the asset without touching the original.
- File detail → **On this PC** can rename, move, or delete that one original. Move stays on the same drive and inside a folder that PC already indexes. Delete removes the file from the disk (not the Recycle Bin) and hides it from the library; posts already sent stay. The change is queued (`file_operations`, migration `0017_file_operations`) until the agent on that PC polls `GET /agents/file-operations` and reports `POST /agents/file-operations/result`. The agent binary on each Windows PC has to be replaced and the service restarted before this runs. `docker compose` does not update those PCs. Unlink still does not touch the file.
- Library Files (and files inside an Asset): owner can **swipe the row right** to reveal Delete, then confirm in a dialog (no typing “delete”). Same `POST /files/:id/operations` `{ kind: 'DELETE' }` as the detail panel. Rebuild `web`.
- Opening a scanned folder asset shows **Delete folder** for the owner. Confirming queues `DELETE_FOLDER` (`POST /assets/:id/delete-folder`, migration `0045_delete_folder`). The agent removes that folder and everything inside it, including subfolders, and does not follow a shortcut. The indexed root itself is refused. Files disappear from the library after the PC reports success. Posts already sent stay. The Windows agent has to be rebuilt (`pnpm agent:build`) and the service restarted. `docker compose` does not update those PCs. Rebuild `docker compose up -d --build --force-recreate migrate api web`.
- Library → Assets builds one asset per folder, machine and file kind. The title is `folder_machine` (`devices.display_name`, so the 12GB and 24GB PCs stay separate). Folder is the parent directory of the file. Kinds are Videos, Images, Audio, Document, Project. The list is newest file modification first and can be filtered by machine (`GET /assets/machines`, `GET /assets?deviceId=`). Identity is `logical_assets.folder_key` + `device_id` + `kind`, source `folder`. Migration `0014_folder_assets`. Opening the tab or finishing a scan runs `syncFolderAssets`. **Sync now** (`POST /library/sync`) asks every active folder to scan on the next agent check and links files already indexed, including a finished video onto its publishing list. Original files are not moved.

### ComfyUI / LTX

- **AutoGen** is the Creative Studio tab immediately before Settings (`#autogen`, `apps/web/src/app/(app)/comfy/autogen.tsx`). `POST /comfy/autogen` takes one song (library or upload), start times in seconds, one reference image, and one prompt. The prompt box opens filled with the Mehak vocal prompt. Each start becomes an LTX Shorts clip. The RTX 3090 renders 30 seconds and the RTX 3060 renders 20, shorter when the song ends. `dispatchAutogen` runs at the start of the LTX worker pass and gives the next waiting clip to whichever enabled PC is free. A failed clip is tried once on the other PC. The song name reuses the Production project and its Publishing row. Finished videos attach there and are not posted. Migration `0050_autogen`. Rebuild `docker compose up -d --build --force-recreate migrate api worker web`.
- **Live Studio** is a Creative Studio tab. Videos come from the library or an upload. Live Studio always uses the RTX 3060 and reads `C:\MehakLive` on that PC. Normalized files go in `C:\MehakLive\normalized` and the stream file is `C:\MehakLive\stream\live.mp4`. Go live uses `C:\MehakLive\stream\live.mp4` when that file is already there. A saved master stays on hold until Go Live, and hold does not start FFmpeg. Go live is the step that opens YouTube and sends that file. The page does not keep asking the server while you are only choosing videos. The Kemokem server does not encode. Run `apps/stream-agent` on that PC. When YouTube has `youtube.force-ssl`, it creates a broadcast with the Live Streaming API. The browser timer is computed from the stored YouTube start. Closing the page does not stop the encoder. The 10-hour notice and the 10-hour-55-minute stop are `LIVE_NOTIFY_AFTER_MINUTES` and `LIVE_AUTO_STOP_MINUTES`. The stop cannot pass 11 hours. Age restriction, paid promotion, mid-roll ads, and embedded captions are on the form. Live chat moderation and automatic captions stay in YouTube Studio. A Creative Studio refresh keeps the current tab through the page hash. Go live pins the session on the machine and the agent job stays `stream` (or `hold` until the ingest key is saved). A retry reuses that Upcoming broadcast. Kemokem shows LIVE only after YouTube reports `lifeCycleStatus=live`. Stop and Force stop end that broadcast. Force stop has the Windows agent kill the FFmpeg process tree. The stream file is left in place. A real broadcast was not run from this session. See `docs/LIVE_STUDIO.md`. Rebuild `docker compose up -d --build --force-recreate migrate api worker web`. Restart the streaming agent on the Windows PC.
- MiniMax sends the aspect names the PC’s node accepts (`16:9 (Widescreen)`, not `16:9 (Landscape Widescreen)`). A saved older name is rewritten before the job is posted. A project that has no workspace still appears in Recent on this tab. A long-video section name over 80 characters, or a length outside 1–120 seconds, is told on the page and is not sent. Prompts on LTX, MiniMax, Audio, and Long Videos are saved and sent in full. Rebuild `docker compose up -d --build --force-recreate api worker web`.
- Left nav **ComfyUI**, page `/comfy`. Inside it, **LTX** is the working tab. **Audio** clones a voice with `Mehak_Qwen3_External_VoiceClone-2API.json` (`Qwen3ExternalVoiceClone`). **MiniMax H3** runs `MINIMAX H3 Motion Context FINAL API.json` as a timeline. Each segment has its own pictures, prompt, length, and speech. A picture marked **Every prompt** is on every segment. **Picture 1** in the prompt is the first photo. **Lock** and **share** sit on each audio clip and each video clip. Share on the audio row explicitly copies the source to every segment; toggling Share off clears propagated copies from other segments. Without sharing, each segment can select, upload, trim and remove audio independently. Removing a shared audio tile clears all copies; removing an unshared audio tile clears only that segment. The audio lock is per segment: locked files go onto the locked audio track only for their matching frame ranges, while unlocked audio references stay on an unlocked audio track, allowing MiniMax to generate sound for those tasks. Old drafts fall back to the previous timeline-wide audio lock when the segment property is absent. This does not override audio carried by an independently locked video track. A segment with no audio file is left empty and unlocked so MiniMax makes the sound. A reference video on the orange row is sent on the workflow video track for motion and camera. Trim that video and only the slice is sent. **Project** is on LTX, MiniMax, and Audio. **New project…** creates one from that form. Empty leaves Production and Publishing alone. The first clip for a project creates one publishing variant; the next clip on that same project, from LTX, MiniMax, or Audio, joins the publishing row that project already has. A finished video is also added to that page’s upload list once the file is in the library. **Size** is Max or Match. A × clears the prompt. Photos picked from the library or uploaded to the PC show again after the page is reopened. Generate marks that PC busy until the clip is Ready or Failed. MiniMax clips are listed on **History**. Aspect and megapixels set the frame. The song-trim nodes in that file are not sent. Save Video takes the combined clip from the project node. Models, LoRAs, steps and the 1.5 upscale stay as written in the workflow. Each part can be at most 20 seconds. Playback is the same video route as LTX. **Settings** is where the PCs are added, checked, and removed. **Windows tasks** on that same tab watches Task Scheduler names on a paired PC (ComfyUI, Telegram, or any other name the owner types). The agent only queries that name and, when asked, stops and starts it. `docker compose` does not update the agent: rebuild it with `pnpm agent:build` and replace `creatoros-agent-windows-amd64.exe` on each PC, then restart the service. LTX only chooses which saved PC to run on. PC labels read `24GB (3090)` / `12GB (3060)`. A green or red dot is that PC’s ComfyUI queue, checked when you choose it (`GET /comfy/workers/:id/queue`). The choice is kept in this browser (`cos-ltx-worker`, Audio uses `cos-qwen-worker`, MiniMax uses `cos-h3-worker`) so a refresh leaves the same PC selected. The option text does not say “free”. Under the form, **Last run on this PC** shows that machine’s latest job, its progress, and a player plus a library link when the file exists. Rebuild `migrate`, `api`, `worker`, and `web`.
- Audio: reference clip. The dropdown includes `mehakdeepvoice.wav`, `MehakDeep.wav`, `MehakNormal.wav`, and `MehakNatural.wav`. Choosing Mehak Deep, Mehak Normal, or Mehak Natural fills the words spoken in that file. Mehak Natural requires `docs/comfy/MehakNatural.wav` in the API and worker build context; add the owner-provided WAV before deployment. A library or upload file is still available. Generate queues `comfyui-qwen-tts`. A chosen project gets the voice on that project's publishing row. The worker uploads the wav and posts the API graph. Playback is `GET /api/v1/comfy/jobs/:id/audio`. The worker copies that file into `voices/` when the PC finishes, because the preview file ComfyUI returns is temporary. A voice that was not copied is not requested. That reply is 16-bit WAV with byte ranges, so an installed phone can play it. The Python path and model stay as written in the workflow. Rebuild `migrate`, `api`, `worker`, and `web`.
- **History** keeps the last 10 generations, with machine and project name, progress, and playback. The LTX tab no longer lists jobs. **Use in the form** copies that clip’s settings back onto LTX. Nothing is sent until Generate.
- Status poll: after a render finishes, ComfyUI can leave the queue before `/history/{id}` shows the prompt. The worker also reads the full history list and matches `CreatorOS/ltx_<job>` filenames, waits up to 45 minutes before failing, and rechecks recent “no longer running” failures against history so a finished video is not left as Failed.
- Number boxes on the LTX form can be cleared. They do not snap back to 0 while you are typing. The audio card plays the trimmed start and length only (`apps/web/src/lib/audio-clip.ts`). It waits until the file can skip to that start, then stops at the end of the trim. Rebuild `docker compose up -d --build web`.
- **Long Videos** can apply a clip plan: one JSON file plus the pictures for the whole video. The file is a list of `clip_name`, `images_attached`, `clip_duration` (seconds), `vocal` (`yes` or `no`), `prompt`, `song_details`, and `image_details`. The prompt is stored as parsed, with nothing removed. A picture whose file name is on every clip is attached once as a shared picture. Any other picture is attached only to the clips that name it, in the listed order. Details on each section is collapsed and shows the song lines and the picture notes. The project PC becomes the 3090. A section whose final length is 5 seconds or less selects the 3060. New long video takes the song, the dance video, the JSON, and the pictures before the project is opened, and builds the sections from that file. The same upload remains inside an existing project. The song can be chosen from the library or uploaded. Upload the song first when it is not already in the library. Each section keeps the song range from song_start_ms and song_end_ms, or from Song time. clip_duration is ignored when those times exist. video_start_ms null attaches no reference video. When it is set, video_end_ms trims the uploaded dance video onto that section. A "(1)" copy suffix still matches, and one uploaded dance video is used when the plan names a different file. Play trim plays only that range. A plan with no song time still uses clip_duration. Upload dance video once, and a v2 motion_tracks entry maps that video onto the song. Generate sends the silent trim with the matching audio. The sections together may run up to 15 seconds past the song, or end up to 15 seconds before it. Rebuild `docker compose up -d --build --force-recreate api web`.
- **Long Videos** is a new Creative Studio tab. It does not change the MiniMax form or its saved draft. A scene becomes a normal MiniMax job (`comfyui-h3`) for the existing worker. Generate all skips a section that already has a video. Generate on one Context section walks back to the shot that starts that chain and sends only that chain. The button shows a spinner and reads Generating… while the batch is running. The section name, prompt, Vocal or B-roll, Context, seconds, and PC are saved on that scene, including when you refresh or leave the page. The project list can edit or delete that long video. Delete stops a render still in progress and leaves the song on the PC. A generating section can be stopped, and a picture can be removed. A new picture is added after the ones already there, and that order is what MiniMax receives. Changing a section length slides the song into the next section, or takes the next section's start, without a gap or an overlap. The last section trades with the one before it. A section with no PC of its own uses the project PC. Every scene sends its slice of the song. Download all scenes saves each section video as its own file inside one zip. The control stays disabled and reads Downloading… until the zip is ready. The zip uses a plain header with each video’s size. Windows was saving those videos as 0 KB when the header used a trailer or the UTF-8 flag. A section Download saves that video only. Rebuild scenes uses the seconds typed beside that button, from 4 to 15, for every section. The rendering PC saves the videos in easy_media/projects/{project name}_longvideo. The long video also creates one Production project and one Publishing row, and finished videos link there after that PC is scanned. Rebuild `docker compose up -d --build --force-recreate migrate api worker web`.
- MiniMax **Trim this audio** is optional. Off sends the whole file and leaves the shot length alone. On, the shot length matches the trim: changing the trim or the Length box updates the other. The worker cuts that start and length before upload, and the blue bar shows that slice. Rebuild `docker compose up -d --build web`.
- The song player starts at the start time and stops at the end of the duration. It does not play from the beginning of the file.
- The clip form can change width and height (a chart lists Shorts 576×1024, 16:9 960×540, and square 576×576; both must divide by 32), the LoRA file name, and the upscale size (Shorts 1152×2048, normal 1920×1080). LoRA names are read from the PC you picked (`GET /models/loras`).
- An image or song can be chosen from the library or uploaded. An upload is saved in that PC’s ComfyUI input folder and a copy is kept in Creator OS. Generate sends that copy to the PC selected at that moment, on LTX, Audio, and MiniMax. A file uploaded before the copy existed has to be uploaded once more before it can move to another PC. A library file is read from the scanning PC. Rebuild `docker compose up -d --build --force-recreate api worker`.
- A running job on History shows whether it is sending, waiting, or rendering. That line updates about every 15 seconds, and a bar appears only when ComfyUI reports a count. The finished video plays on History. Once the output folder has been scanned, **Open** shows that library file there. Migration `0019_ltx_form`.
- The RTX upscale node (609) sends `strength` 1 and `image_encoding` `8-bit RGB`. Newer ComfyUI on the 3090 requires both. The 3060’s older node does not, so the worker asks that PC which inputs it accepts and drops the two when they are not listed.
- If that upscale fails and the original clip was saved, History stays Ready, links that original video, and says Upscaling Failed. Rebuild `docker compose up -d --build --force-recreate api worker web`.
- Generate posts `docs/comfy/LTX_IA2V_Production (API).json` to the selected PC’s `/prompt`. The editor graph is not sent. The job is queued (`generation_jobs`, provider `comfyui-ltx`), the worker uploads the library image and audio, then polls `/history`. The mp4 stays in that PC’s ComfyUI output folder. The page plays it through `/api/v1/comfy/jobs/:id/video`.
- When Generate is tied to a Production project, a successful job creates a logical asset and a publishing variant titled with that project name, and links the video file when the scanner has indexed it. The Production page shows those variants above Details. Rebuild `api` and `worker`.
- The first visit with an empty machine list adds the 3090 at `http://100.85.189.23:8188` (preferred) and the 3060 at `http://100.113.189.17:8188`. Both answered from this server. A public address is still refused. **Check** does not render. **Validate** does not call the PC. The 12GB card can be selected; the form warns that this graph was built for 24GB.
- Defaults from the API file: 576×1024, 30 fps, 30 seconds, start at 48 seconds, LoRA `mehaklora-ltx.safetensors` at 0.88. The worker polls every 15 seconds (`ltx` on the jobs queue) and also takes the `ltx` request as soon as Generate is pressed. The Docker image does not copy `docs/`, so the same API file is also at `packages/services/ltx/`. A missing file shows the form and says Generate cannot start; it does not blank the page. Rebuild `api`, `worker` and `web`.
- Creates and edits made while the phone is offline (a workflow, an idea, a draft) stay on that phone and sync when the connection returns. The banner says they are on the phone until the server accepts them. Generate, publish, pay, file delete, and turning a workflow on are not queued. The service worker is registered as `/sw.js?v=9` and does not answer requests. It handles push and notification clicks, and it does not set the icon badge from a push. Production serves that script from the Caddyfile. It replaces the older worker that saved pages. A stuck browser opens `/api/clear-site` once. Restart `caddy` after changing that file. The shell fix needs a web rebuild.

### Mail, invoices, socials (already in earlier commits)

- Collaborations inbox is email and pasted threads. Social threads stay in Socials.
- Socials → Trends runs only when you press Analyse. It groups stored DMs and comments (last 7, 30 or 90 days, up to 2,000) by kind and by a phrase they share, and says how many still need a reply. Open a group to read every message in it. Each message opens that conversation in the inbox. Create workflow is on that page: an inactive approval draft with no accounts. Spam and criticism do not get a reply workflow. `POST /socials/trends`, `GET /socials/trends/:id`. It does not call Instagram, Facebook or YouTube.
- Workflows can be created from scratch or imported from a template. The detail page has Builder, Activity, Versions, and Settings. Conditions in one group all have to match. Another group is an alternative. Match options include contains, whole word, the entire message, and emoji. Nothing is sent unless the workflow is Fully automatic and that account is allowed to send. The approval queue can send every waiting reply at once; each box is sent as written, and a reply that is no longer allowed stays in the queue. Ignore all closes every waiting reply without sending. A workflow can apply to a connected Instagram account, Facebook Page, or YouTube channel. Facebook runs on a new Page message or comment. YouTube runs on a comment newer than the first import and has no direct messages. The first YouTube import stays historical. Rebuild `api`, `worker`, and `web`.
- Editors and viewers do not see Publishing, Calendar, Collaborations, Socials, Workflows, ComfyUI, Analytics, Channels, Storage & Devices, Integrations or Settings. The nav hides them and those API paths require OWNER. They still have Home, Content and Production. Editors also have Inbox & Today and Library. Viewers do not.
- Analytics is stored platform metrics, not a publishing count. Refresh metrics forces a sync of every stored Instagram, Facebook, YouTube and Threads post. Instagram reads likes from the media object and asks insights only for metrics that post type accepts. YouTube adds the 28-day analytics report (watch time, average view, shares, subscribers gained). Facebook adds clicks, reaction types and the latest page-day totals when `read_insights` is on the saved login. Threads reads views, likes, replies, reposts, quotes, shares and followers when `threads_manage_insights` is on its own login. Extra figures are in `publication_metrics_snapshots.provider_meta.metrics`. The public media kit is `/kit/:slug`. Migrations `0033` and `0034`. Rebuild api, web and worker.
- Threads connect is Integrations → Connect Threads. It is not the Facebook Page token. Facebook, Instagram, and Threads Connect and Reconnect open a checklist. Only checked permissions are requested. The required profile permission stays on. Leave off any permission Meta has not approved, or the whole login fails. Callback `{APP_BASE_URL}/api/v1/integrations/threads/callback`. Uninstall `POST .../threads/deauthorize`. Deletion `POST .../threads/data-deletion` with Meta `signed_request`. The publish screen sends a Threads image or video after you confirm that one file. Text, one topic, who can reply, and the AI label are saved with the draft. App credentials fall back to the Facebook app id and secret.
- Settings → Team: an owner can permanently delete another person (`DELETE /members/:id`). That removes their sign-in. Files, posts and deals stay. You cannot delete yourself, and the last active owner stays.
- TikTok URL prefix `https://os.goyalfamily.ca/` is verified by `GET /tiktok0UrAw5La8GcDJDrdA5wk8dSnwzey02mT.txt` (exact bytes, no login, no redirect). Caddy serves it. `docker compose up -d --force-recreate caddy`.
- Integrations no longer shows Postiz or the legacy Instagram token card. Connected cards come first. A later empty connection does not mark a provider Not configured. Instagram, Facebook, and TikTok use the same two-column cards as the others. Rebuild `api` and `web`.
- Snapchat on Integrations is the Public Profile API. Connect shows a Public Profile checkbox, then opens `https://accounts.snapchat.com/login/oauth2/authorize` with `scope=snapchat-profile-api`. The login redirect is `https://os.goyalfamily.ca/api/v1/integrations/snapchat/callback`. A missing Snapchat allowlist stays a partial connection with a clear message. Posting and analytics stay off until a call succeeds. Rebuild `api` and `web`.
- TikTok on Integrations is Login Kit. Connect opens TikTok. The login redirect is `https://os.goyalfamily.ca/api/v1/integrations/tiktok/callback`. There is no access-token box. Webhook: `POST https://os.goyalfamily.ca/api/v1/integrations/tiktok/webhook`. Signature is `TikTok-Signature` over the raw body with `TIKTOK_CLIENT_SECRET`. Events are stored and applied by the `social-events` worker. Account removal clears the token. Posting status updates a publication only when its external id matches. Direct posting is on when the saved login includes `video.publish`. Schedule and Publish now upload the file from the PC that holds it. The caption, who can watch, and comments, duet, and stitch are on the publish form. TikTok often limits an unaudited app to Only me. Rebuild `api`, `worker`, `web`, and `caddy`.
- Workspace OS publishes tasks into Today. Integrations → Todo app stores the address, the `creatoros` access token and the `wos_whsec_` signing secret. The webhook is `POST /api/v1/integrations/workspace-os/webhook` (raw body HMAC, 5 minute skew, deduped by `X-WOS-Event-Id`). Completing a received task is patched back. A missed webhook is filled by listing `/api/v1/integrations/creatoros/tasks` (`items`, also accepted as `tasks`) on the fast sync. Details: `docs/TODO_ADAPTER_CONTRACT.md`. The running site shows this only after `docker compose up -d --build`.
- `GET /socials/platforms` fills the social tabs. Stored Instagram diagnostics are attached only when an Instagram connection exists. Do not run that probe on the first account in the list: a Facebook or YouTube connection makes the probe throw `Social account not found` and every tab fails.
- A social reply is not blocked by a 24 hour window. Send stays available. Nothing is sent until the owner presses Send. `sendEligibility` in `packages/services/src/social.ts`.
- Gmail: starred sync, invoice search, full message text, per-message reply, live CAD totals. Sending mail needs **Enable sending** (`gmail.send`).
- YouTube comments need **Enable comments** (`youtube.force-ssl`).
- Invoice amounts in CAD use a stored FX rate (Frankfurter, then open.er-api). If both fail, the last rate is kept. Nothing is invented.
- Home highlights open the record they were counted from. A thread opens `/collaborations/threads/[id]`, an invoice opens `/collaborations/invoices/[id]`, a deal or deliverable opens `/collaborations/deals/[id]`, a planned post opens `/publishing/[variantId]`, and a task you typed or that arrived from Workspace OS opens that row on Today (`/today?action=`). The count tiles use the same filter as the number: Need a reply is `state=NEED_REPLY&linked=deal` (those threads are often already in the Pipeline folder, so the folder is not forced to Inbox), Possible collaborations is triage `POSSIBLE` plus category `COLLABORATION` with no opportunity yet, Overdue invoices is the invoices tab on `OVERDUE`, Posts to match opens Publishing on To match, Due today filters Today to that local day. Instagram messages inside the possible-collaborations count stay in Socials. `actionSourcePath` in `packages/services/src/actions.ts` builds the link at read time, and a refresh of an open action also rewrites `deep_link`.
- An invoice status is chosen on the Invoices table (`POST /invoices/:id/status`): Issued, Confirmed, Paid, Sent, Overdue, Void. A new invoice is Issued. An Issued invoice whose due date has passed becomes Overdue on that save and on the existing worker pass. Confirmed, Sent, Paid and Void stay as chosen. Paid status counts the whole invoice amount as received. There is no separate Paid column. **Expenses** logs business costs, including a receipt photo, and shows earnings as Paid minus those costs. **Personal taxes** logs a separate set of personal costs by year and does not change earnings. Migration `0029_expense_scope`. Void is refused when a payment exists. **Split** (`POST /invoices/:id/split`) keeps the first amount and due date on the same invoice number and creates one or more invoices for the other amounts and due dates. Deal, currency and billing details are copied. New numbers come from `INV-year-####`. Migration `0016_invoice_status` adds `SENT` and `CONFIRMED`.
- An invoice document is a page: `/collaborations/invoices/new` and `/collaborations/invoices/[id]`. From, to, dates, number, currency, lines (description, quantity, unit price, tax percent) and bank details are editable. Line amount, subtotal, tax and amount due are calculated; amount due is stored as `invoices.amount_minor`. Lines live in `invoice_lines`. Creating without lines (email suggestions, tests) still sends `amountMinor` only. Migration `0013_invoice_document`. Code: `packages/services/src/crm.ts` (`createInvoice`, `updateInvoice`, `getInvoice`), `apps/api/src/routes/work.ts`, `apps/web/src/app/(app)/collaborations/invoice-editor.tsx`.

## 6. Commands

Run these from the repo root: `~/workspace/creatoros` on the Ubuntu server, or the clone on the Windows PC.

### Deploy so the owner actually sees the change

`docker compose build` only creates images. The containers already running keep the old image. `docker compose restart` starts those same containers again. It does not load new code or a changed `.env`.

After application code changes, including a new migration:

```bash
docker compose up -d --build
```

That rebuilds api, worker, web, and migrate, runs pending migrations, then starts the new containers. Postgres data is kept.

If you only need some of the services, include **migrate** whenever a new SQL file exists. The API will query columns that do not exist yet if you skip it.

```bash
docker compose up -d --build --force-recreate migrate api web
```

`--force-recreate` replaces those containers even when Compose thinks nothing changed. Use it when a rebuild did not show up in the browser.

Check:

```bash
docker compose ps
docker compose logs migrate --tail 30
curl -sS http://127.0.0.1:8080/api/v1/health/ready
```

Web, API, and worker should have been created just now. Migrate should say it exited after "migrations applied". Then reload the browser page. A reload asks the server for the page. The service worker does not keep a copy of it.

### Day to day

| You want                                       | Command                                                                                                                                                                                                                                 |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                                         | `docker compose ps`                                                                                                                                                                                                                     |
| Follow one log                                 | `docker compose logs -f api` (or `worker`, `web`, `caddy`, `migrate`)                                                                                                                                                                   |
| Stop / start the same containers               | `docker compose stop` / `docker compose start`                                                                                                                                                                                          |
| Restart without new code                       | `docker compose restart`                                                                                                                                                                                                                |
| Apply a `.env` change (not `API_INTERNAL_URL`) | `docker compose up -d`                                                                                                                                                                                                                  |
| `API_INTERNAL_URL` changed                     | `docker compose up -d --build web`                                                                                                                                                                                                      |
| Change still invisible                         | `docker compose up -d --force-recreate`                                                                                                                                                                                                 |
| Health                                         | `curl -sS http://127.0.0.1:8080/api/v1/health/ready`                                                                                                                                                                                    |
| Support bundle, no secrets                     | `pnpm diagnostics`                                                                                                                                                                                                                      |
| Backup / restore                               | Automatic backup is once a day, 03:15 America/Vancouver. `pnpm restore ./backups/<file>.dump` checks; add `--yes` to replace the live database. Scheduled dumps are in the `worker` container at `/data/backups` (`docker compose cp`). |
| Prove restarts keep data                       | `pnpm restart-test`                                                                                                                                                                                                                     |
| Tailscale HTTPS                                | `pnpm tailscale enable`                                                                                                                                                                                                                 |

Do not change `POSTGRES_PASSWORD` after the first start. Changing `ENCRYPTION_KEY` makes stored OAuth tokens unreadable; reconnect integrations after that.

### Develop and test

Prefer tests on a machine with more than this server's 3.8 GB RAM. The Ubuntu box is the running app.

```bash
pnpm install --frozen-lockfile
pnpm dev                         # local API + web; needs the dev compose profile for Postgres/Redis
pnpm check                       # format, lint, typecheck, unit
pnpm typecheck
pnpm --filter @creatoros/web typecheck
pnpm test:integration            # real Postgres. Unset TEST_DATABASE_URL first so the harness starts its own DB
pnpm test:agent                  # Go
pnpm test:e2e                    # Playwright. Do not run bare playwright after pnpm build
pnpm build
pnpm db:migrate
pnpm agent:build                 # Windows exe and Mac Apple silicon
pnpm agent:build -- --all      # also Linux
```

On Windows, before any `docker` command in an agent shell: `. .\infra\scripts\docker-env.ps1`. If that changes the directory, `cd` back to the repo.

`pnpm test:e2e` builds the web app against the test API. A bundle from `pnpm build` points at another API and every browser test fails at sign-in.

### Git

```bash
git status
git log --oneline -15
git diff
```

Commit only when the owner asks. Do not chain `git commit` with other commands. The owner runs `git push`. Remote: `https://github.com/goyalvipul/creatoros.git`, branch `main`.

## 7. Runtime

- pnpm 12, TypeScript 5.9 ESM strict, Node 22 in the images. Postgres 17, Redis 7, Caddy 2, Go for the scanner, ffmpeg/ffprobe.
- Compose project name `creatoros`. Services: `db`, `redis`, `migrate`, `api`, `worker`, `web`, `caddy`. Host port **8080**. Profile `dev` adds loopback-only `db-proxy` (5432) and `redis-proxy` (6379).
- Memory limits: db 1g, api 768m, worker 768m, web 512m, redis 384m, caddy 128m.
- One Dockerfile, `infra/docker/Dockerfile`. Building the web target still compiles the API and the worker in the build stage. Next.js bakes `rewrites()` at build time, so `API_INTERNAL_URL=http://api:4000` is set in that stage.
- `AGENT_LOOPBACK_HOST` rewrites `127.0.0.1` / `localhost` in agent listen URLs so the API container can reach an agent on the Docker host. On this Linux server set it to the bridge address (often `172.17.0.1`) if the default `host.docker.internal` mapping is not enough.
- Auth: session cookie, Argon2id, CSRF, login throttling, optional TOTP. No public sign-up. The first visit is the setup wizard.
- Jobs the owner triggers (sync, backup, publish) go on the BullMQ queue `requests`. Repeating jobs go on `jobs`.

### This server

- Host: Ubuntu `guardobox`. Checkout `~/workspace/creatoros`. LAN `192.168.1.151`, Tailscale `100.108.120.8`. About 2 cores and 3.8 GB RAM. No GPU. Do not run the full integration or Playwright suites here.
- Public URL in use: `https://os.goyalfamily.ca` (Caddy on 8080 behind that name). `APP_BASE_URL` and `ALLOWED_ORIGINS` must be that origin or the browser gets a cross-site error.
- Scanner PCs (Tailscale): 12 GB GPU at `100.113.189.17`, 24 GB GPU at `100.85.189.23`.
- The other Ubuntu box `intelnuc` runs Nextcloud on 8080. Do not deploy Creator OS there.
- Google OAuth redirect must be exactly `<APP_BASE_URL>/api/v1/integrations/oauth/callback`, the same in `.env` and in Google Cloud. Google rejects a raw IP and plain HTTP except localhost.
- Secrets: `.env` only. Losing `ENCRYPTION_KEY` (documented in `.env.example`; the compose file uses that name) makes stored tokens unreadable. Back it up apart from the database dump.
- Windows dev PC, when used: `D:\creatoros`, PowerShell. That machine could not push by itself. Confirm `git log origin/main..main` before assuming GitHub matches the server.

## 8. Scanner, in short

- Commands: `pair | run | install | uninstall | start | stop | status | reset-state | systemd-unit`. Service install is Windows. Linux prints a systemd unit.
- Listens on 7755. Identity is the UUID in `agent.json`, not the hostname.
- Pair with a one-time code from Storage. Requests are HMAC-signed.
- Stream: `GET {listenUrl}/v1/stream?root=&path=&exp=&sig=`, with Range. The path must stay inside the granted root.
- A COMPLETE scan must list every file still present. Missing an entry starts the missing-candidate path. An empty complete scan of a root that had files is treated as unreachable, not as "everything was deleted".
- Stop with `creatoros-agent stop` or `systemctl stop`. Do not kill the process and walk away.

## 9. Traps

- `docker compose build` does not switch the running site. Follow with `up -d`, or use the single `up -d --build` command.
- Rebuilding `api` and `web` without `migrate` skips a new migration. The new API then errors on the missing column.
- `docker compose restart` does not reload `.env` or a new image.
- Library and Publishing are client pages. A type error fails `pnpm --filter @creatoros/web build` inside the image (`next build --webpack` type-checks). The webpack flag is required: Next 16 builds with Turbopack by default, and that build cannot load Inter from `next/font/google`. `Badge` accepts `className`. Do not call `.some` on a field the list API does not return.
- PowerShell cannot `cd` into `(app)` or `[id]`. Use the editor tools or `-LiteralPath`.
- PowerShell `Set-Content -Encoding UTF8` writes a BOM. Use the editor tools.
- Notification tests must read the `notifications` table. Quiet hours hide non-critical rows from the visible list.
- Counts, publish cells, and "published / attached" are separate queries. Do not join files to posts and count the product.
- Facebook `pages_manage_posts` and YouTube `youtube.upload` are opt-in. Do not add them to the default connect scopes or a normal reconnect drops or widens permissions by surprise.
- Instagram "API access blocked" is a Meta app problem, not an expired token.

## 10. What a new agent should do first

1. Read this file. Then `git status` and `git log --oneline -10`.
2. `docker compose ps` and `curl -sS http://127.0.0.1:8080/api/v1/health/ready`.
3. Ask the owner for the task if it is not already in the message. Do not restyle unrelated screens.
4. Change `packages/services` first, then the route, then the page. Update this file before you stop.
5. If the owner should see it on `os.goyalfamily.ca`, deploy with section 6 and say whether you ran that command.

## Agent Studio UX (P1.5)

See [approved Agent Studio UX and feature map](AGENT_STUDIO_UX.md). Nine horizontal sections replace the diagnostic-style page; keep the six-step wizard and all P0/P1 controls. Migration 0066 adds explicit asset categories, and disconnected disabled drafts do not authorize execution. Preserve the same PR, candidate quality gate and hosted MCP handoff. UI/browser validation is distinct from live production acceptance.

### Original narration in Agent Studio

- Owner-only `POST /api/v1/comfy/audio/preset` accepts `requestId`, `workerId`, optional `projectId`, `voice: MehakNatural.wav`, `text` and `rightsConfirmed: true`. The server pairs the WAV with its registered transcript; no external reference text or path is accepted. Same request ID and input returns the existing job; a changed input conflicts. Poll `GET /api/v1/comfy/audio/preset/:id` and use the existing audio playback route. This is the existing local Qwen queue, not a new provider or ChatGPT polling task.
- V2 H3 workflow configuration `ttsAudio: { voice: "MehakNatural.wav", rightsConfirmed: true }` protects strategy, script, audio preparation and render dependencies. The exact completed script is the TTS input; the job is scoped to the active run/project and uses the immutable plan ID. Reserve two GPU jobs per video (plus allowed video corrections). The worker serializes Qwen admission against H3/LTX and local image jobs. Stopping a run cancels queued narration; a submitted GPU operation may finish but is not admitted to a new render.
- The native audio preparation operation measures the generated audio, rejects overlong speech without truncation, pads shorter audio to the configured fixed duration, and indexes FLAC in the creator/project using the existing scanner upload path. H3 locks and trims the audio per segment. Audio, continuous motion and lip sync still require owner review; no automatic publishing. No new database migration or MCP capability is required. Verify the owner has permission to synthesize the selected voice for each creator, install the WAV in `docs/comfy`, deploy the updated API/worker/web and validate a real manual run before enabling schedules.

### Production without connected social accounts

Agent Studio admits production without a social account. SEO_GENERATION with accounts: [] must return drafts: [], standalone metadata (title, caption, hashtags) and thumbnailPrompt. Finalization verifies the exact successful render, quality report and indexed run thumbnail; standalone metadata and thumbnail file ID are retained in generation job settings. READY means ready for owner review, not ready to automatically publish. Connected accounts retain their normal draft/cover verification. Reuse a workflow for a different creator via Clone workflow; the saved creator remains immutable. Review creator-specific instructions, skills, research, memory, audio permissions and canonical references before running the clone.

### Stage-local production dependencies

Run admission no longer requires pre-existing canonical images, an online image scanner, installed Qwen preset or already-available selected audio. V2 and legacy full production create scene images before render. AUTO uses approved creator references when available; PRESERVE requires them at image execution; GENERATE and FACELESS omit canonical inputs. Face consistency without a reference is not certified. Explicit image permissions and scanner availability are checked immediately before a new image task; a temporarily offline scanner waits without creating duplicate tasks. Audio authorization, source verification and duration checks remain at the consumer. Existing generated images must be verified run assets. Explicit creator references are still checked against current approval at task admission. No automatic publication.

### Durable workflow admission queue

Manual requests create an independent QUEUED run, project and production record. Under the organization lock, an immediately eligible request reserves complete-run capacity and becomes ACTIVE; otherwise the worker rechecks capacity and same-workflow/creator overlap. No task or paid call is admitted while queued. Scheduled deduplication and owner/exclusive authorization remain. Unused reservations can move to the next Vancouver day after rechecking headroom; spent attempts are not refunded. Per-workflow task/image budgets are interpreted per execution; global daily ceilings remain enforced. Queued runs can be stopped. Resume and targeted recovery retain completed outputs and prohibit replay of uncertain writes or paid research. Migration 0072 adds QUEUED to the run state constraint.

### Queue configuration and execution visibility

Agent Studio Queue exposes owner-configured daily task/image/GPU/vidIQ ceilings, remaining capacity, and durable waiting runs. Default limits remain 12/24/2/20 until explicitly changed. Explicit administrator environment settings are upper bounds; if absent, the settings form permits 0–1000. All managed reservations, task admissions, and dedicated image quota checks use effective limits. Raising local limits does not create vidIQ credits or remove provider restrictions. Runs shows durable graph node status, native operation status, Qwen/H3/LTX GPU jobs, hosted tasks and execution events. Migration 0073 adds daily_limits.

### Readiness diagnostics and recovery policy

POST /workflows/:id/preflight under Agent Studio is owner-scoped and read-only. It does not create projects, reserve credits or submit jobs. A valid manual request is accepted even with future-stage warnings. Pre-dispatch dependency waits are bounded at six hours per stage/reason and reset on explicit resume. Existing provider failures and uncertain writes remain owner-reviewed. The native render-plan service accepts exact generated run images as quality references, without auto-inserting unrelated creator refs.

## VoiceStudio native Windows agent (draft)

See [VoiceStudio integration](VOICESTUDIO_INTEGRATION.md). The earlier ComfyUI custom node design is superseded. VoiceStudio is the preferred manual audio provider; Qwen is explicit only. Signed existing scanner agent polling, shared GPU row lock, confirmed unloading, NVIDIA memory checks, and durable reservations protect same-machine video/audio scheduling. Ambiguous recovery and full physical tests remain release gates.

VoiceStudio now has a separate Creative Studio tab and a provider choice in the existing H3 V2 Agent Studio narration configuration. All UI/API/workflow speech goes through the same device-bound queue, verified unload and persistent WAV result. See docs/VOICESTUDIO_INTEGRATION.md. Keep existing Qwen workflows backward compatible; do not silently substitute profiles or providers.

## OAuth state hardening

OAuth state lookups now use a domain-separated HMAC derived from the existing credential encryption key, and callbacks atomically consume unexpired state. Previously issued, unfinished OAuth redirects (10-minute lifetime) must be restarted after deployment; existing connections, refresh tokens, password hashes, session tokens and agent credentials are unchanged. No database migration or encryption-key rotation is needed. The unkeyed SHA-256 helper remains for content digests and existing high-entropy token fingerprints, not human passwords.

### Automatic VoiceStudio speech noise reduction

All new VoiceStudio speech completions, manual and agent/API, use the server-side CPU FFmpeg gentle-v1 filter (`highpass=f=80,afftdn=nr=8:nf=-45:tn=1`) automatically after confirmed GPU cleanup. Do not instruct agents to run a separate denoising step. The original successful recording is retained separately; the normal audio endpoint and narration attachment use the enhanced WAV. Failure is explicit and terminal, with no raw-audio fallback. No scanner update, voice-reference modification or Qwen/music change is required. Rebuild API and web; see [VoiceStudio integration](VOICESTUDIO_INTEGRATION.md).

### Content Backlog P0

See [Content Backlog](CONTENT_BACKLOG.md). New owner-only API and migration 0075; old stickies unchanged. BACKLOG is a native source at run admission, not an MCP RESEARCH task. Reserve all required ideas inside the existing org-lock transaction. Full immutable source context in task.get creatorContext; no paid research or Facebook fallback. One project per selected idea, READY only after existing finalizer. Blocked/stopped assignments retained, owner may duplicate intentionally. Test real manual execution before scheduling. No deployment or live acceptance claimed.

> Content Backlog filter UX: use one compact desktop row (search up to 320px, status 176px, creator 224px), two filter columns on tablet and stacked controls on narrow screens. Preserve native keyboard-accessible selects, all existing filters and 360px usability. Web-only change; no workflow or data changes.

### Backlog style-reference attachment (combined P0/P1 follow-up)

Optional one PNG/JPEG/WebP (2 MiB) under Image details. Migration 0076 stores immutable, creator-scoped references separately from library/canonical identity. Attach/replace/remove and duplicate preserve original source versions. Backlog snapshot and project linkage retain the reference ID; owner preview and project provenance are available. Only PRODUCTION_PLANNING may retrieve the exact assigned attachment through the existing claim-bound reference operation. Mandatory style-only instruction and required styleBrief are sent by the backend; raw attachment never enters generation referenceFileIds. Image generation receives textual style observations and canonical creator identity; visual quality remains subject to review. Playground exposes resolved fixture input/context and actual assigned task from a selected saved source run, not hidden global system prompts. Update installed production skill separately; repository source is not live installation. No new provider, payment or GPU work. API/web/worker deploy and migration required.

### P1 VoiceStudio narration to LTX / H3

V2 video workflows can select an approved saved VoiceStudio profile and speed for either renderer. LTX keeps its approved indexed library-audio option, but generated speech is mutually exclusive with library audio and starts at zero. Optional narration-driven timing moves AUDIO_PREPARATION before planning; measure the actual noise-reduced speech, round up to a 3–30s whole-second duration and pad silence only. Longer audio blocks without trimming. The run snapshot stores the prepared indexed file and duration per video index, never mutating the original workflow config. LTX admission requires the actual run-generated/reviewed image plus project-linked indexed narration. Auto video routing uses configured compatibility, live queue and selected LoRA; prefer labelled RTX 3090 before other workers, retain configured policies for remaining workers. With VoiceStudio, Auto render selection is restricted to paired Windows worker identities. Auto speech routing requires a fresh ready report with the exact approved profile ID and revision; never substitutes another voice. Existing GPU dispatcher locks and verified model unloading remain mandatory. No automatic fallback or publishing. Switching engine in the workflow editor preserves the saved VoiceStudio selection for future runs; no one-click rerender of an already-finalized project in this candidate. See [P1 handoff](CONTENT_BACKLOG_P1.md).

### Combined P0/P1 deployment and acceptance

Apply additive migration `0076` and rebuild API, web and worker. Existing scanner and voice profiles are unchanged. The two candidate validation workflows passed independently; the combined commit requires its own normal CI/CodeQL and a real one-idea manual acceptance run. Update the installed production skill from the repository source separately. No automatic publishing or scheduled production is enabled by this change. Keep engine rerender with asset reuse and advanced audio/lip-sync QA as follow-up work.

> Backlog reference preview security: both Backlog and Production use the shared `style-reference-preview` raster decoder and browser-owned Blob URLs. Restrict MIME, validate size and signatures, revoke URLs when replaced/unmounted, and never assemble arbitrary `data:` URLs from API fields. The stored reference and MCP transfer contracts are unchanged.

### Creator Profiles P1

See [Creator Profiles](CREATOR_PROFILES.md). Identity sharing is owner-configured and single-level; it inherits only canonical identity and optionally the approved VoiceStudio default, not publishing or channel context. Use the scoped effective resolver for new workflow admission, task authorization and Playground preview. Preserve canonical order, exact source identity and asset fingerprints. Changed/revoked inputs fail closed. Profile duplication copies references to the same Library IDs into a draft. Voice preview uses the normal VoiceStudio GPU queue. LTX must receive one coherent generated starting still; run history exposes the actual submitted image. Generated scenes remain project assets unless explicitly approved for reuse; never automatically promote to canonical identity. Existing targeted recovery remains authoritative. No new migration or automatic publishing is introduced. P1 requires CI and real owner-authorized production acceptance.

### Workflow editor: atomic voice approval and configuration sections

- Independent workflow editing uses Canvas, General, Production & budgets, Audio & voice, Schedule, Skills & memory, and Advanced JSON sections. Canvas supports the existing drag/drop role binding, node movement, dependency links, conditions, mappings and revision pins; the inspector sits beside the canvas on wider displays.
- Voice provider, profile, speed and GPU changes remain an unapproved local selection until the owner approves them. The previous approved audio and DAG remain intact until then. Save is blocked while voice approval or JSON application is pending. Applying validated advanced JSON remounts the audio controls from that exact configuration rather than preserving stale local Qwen selections.
- Saved workflow responses must confirm the requested speech provider, profile ID/revision, worker mode, speed, creator and inheritance flag. A gateway failure or missing acknowledgement is not a successful save: verify the persisted revision before retrying. Existing execution snapshots are immutable; run a new revision after successful save. Legacy implicit Qwen requires explicit provider approval in the full workflow editor; existing historical runs and legacy API compatibility are unchanged.
- A VoiceStudio catalogue error retains the previously approved voice and offers a retry. Runtime provider availability is still checked by the server. No implicit VoiceStudio-to-Qwen fallback is introduced.

- Repository-wide formatting was applied with the pinned Prettier version; CI checks remain unchanged.

### Workflow workspace (three-pane studio)

- Workflow selection, real schedule status and revision, Canvas/Configuration/Run History, readiness and run admission share a compact context bar. Workflow switcher retains creator/status filters and search. Clone, workflow JSON export and portable bundle export are in the context actions; smart import, import previews, templates, conversion and legacy tools remain available.
- The existing DAG model and validation remain authoritative. The reusable agent list supports category/search filtering, drag/drop and add/bind. Independent pane toggles, initial fit, pan, zoom, grid and topological auto-layout do not alter edges, pinned revisions, conditions or mappings. Auto-layout changes positions only and requires an explicit canvas revision save. Read-only enabled workflows cannot be edited.
- Node inspector retains dependency, condition, join, mapping, revision, instructions and optional-node controls. Test node opens the real Playground with the saved workflow and node selected; it does not dispatch a task, reserve credits or run a native operation. Save/discard a dirty canvas before leaving for tests or execution history.
- Run History filters real board executions by executor ID, reports stored state/revision, trigger, created timestamp or slot and terminal wall-clock elapsed time (including queue waits), and opens the existing execution detail view. No simulated jobs, hardcoded agents or fabricated provider status from the visual prototype are used.
- Configuration summary distinguishes execution subscription from speech provider. The full tabbed editor from PR 38 remains the editing path, including VoiceStudio approval, budgets, scheduling, skills/memory and advanced JSON.

- Focused validation: the changed source files passed pinned Prettier, web TypeScript typecheck and all four canvas regression tests. Standard repository CI remains the merge gate.

### Execution centre workspace

- Runs uses a collapsible searchable run rail, real state filters/counts, recorded stage progress, a selected-run header, Outputs & Review, Compute & GPU, and Execution Timeline. Run History deep links continue using the original agent/run selection. The board remains the same owner-scoped live data source; no fake status or percentages.
- Stage ordering uses the immutable execution snapshot DAG IDs and actual per-video node records. Older executions without node records show only observed task stages; clearing stage focus exposes all recorded tasks, including retries. Counts reflect the bounded board response, not an exhaustive archive.
- Existing pause, resume, stop confirmation, task recovery confirmation, project links, original output links, LTX starting-image preview, VoiceStudio profile details, task evidence, reservations and technical identifiers remain available. Scene image approval still means approved creator-asset reuse, not an invented final-render gate. No new dispatch, publishing or budget behavior.
- Run time labels measure creation to latest recorded update, not an inferred GPU duration. The compact compute and latest-event panels link to full detail tabs.

- Focused execution centre validation passed pinned Prettier, web TypeScript and the model/UI regression suite. Full repository CI remains the merge gate.

### LTX podcast workflow and workflow deletion

- Podcast mode is opt-in through `ltx.scenePreset = "PODCAST"`. It requires LTX_SHORT, vertical 9:16, PRESERVE identity, GENERATE_NEW assets, independent scene quality review, exactly one scene, VoiceStudio narration from zero and a nonempty `ltx.motionPrompt`.
- Canonical identity and explicitly selected creator WARDROBE, LOCATION and PROP assets feed scene generation only. A new, fingerprint-verified reviewed scene must pass equipment and wardrobe checks in addition to existing mandatory checks. The sole render image must be a current run image and not any input identity or style reference. LTX uses the configured motion prompt directly and a podcast-specific negative prompt. Existing non-podcast revisions retain their old prompt behavior. No H3 fallback.
- LTX engine conversion retains previous narration node pins while requiring explicit VoiceStudio approval or a valid library audio choice. Choose an installed LoRA and approve audio in Audio & voice. A zero-strength LoRA is supported by the existing form and still must pass the worker inventory check. Do not use a nonzero Mehak identity LoRA for Ananya without explicit owner approval.
- Delete workflow archives a disabled executor via additive migration 0078; previous run records, revisions, tasks and generated projects remain intact. Unresolved runs and incoming workflow-event dependencies must be resolved first. Archived executors are excluded from workflow and legacy configuration lists, and cannot be run, edited, enabled or recovered. Historical execution labels remain available.

UGC clean exports: the workspace no longer injects a default disclosure overlay or reserves opening frames for it. Explicit assembly API text remains optional; users can add their own creative text overlays. Existing baked-in exports require reassembly from source shots. Publication disclosure controls remain separate and unchanged. Deploy the matching Windows worker bundle with the server.

Caption Studio P0 candidate: see docs/kemokem-video-processing.md. Separate UGC captioning from Smart Edit, preserve original exports and use existing signed job lifecycle. No migration; update Windows agent, worker bundle and renderer dependencies together. Real campaign acceptance remains required.

Caption Studio P1: see docs/kemokem-video-processing.md. Preserve P0 and original audio. Translation requires configured Gemini and explicit consent; no live paid calls during validation. Render & Download is browser-session scoped and tied to the returned run ID. Update worker and renderer together; no new Go agent required.

PR #75 lightweight PWA preview update: static caption thumbnails, on-demand players and shared lazy fonts; bounded private 360p playback proxy only, original media remains the export source. See docs/kemokem-video-processing.md. 38/38 frame parity and P1 smoke passed; installed-PWA acceptance pending.

P2 caption candidate: see docs/kemokem-video-processing.md. Existing transcript-only protocol supports speaker analysis; optional local model env paths; depth render uses second pass and no live matte preview. Do not deploy until the selected worker has the models and real inference is validated. Preserve P1 production and existing agents.

Caption Studio layout follow-up: moved all editing tabs below the preview and kept one responsive gallery. Caption style changes seek to a visible word only when the already loaded player is paused on a silent frame; dictionary application seeks to the first visible correction. Explicit Preview captions can load the player. No worker/schema changes. Layout E2E fixture added; verify desktop and installed PWA.

Caption depth follow-up candidate: live matte preview uses cached confidence, not a new render per edit. No browser ML or new paid calls. The signed private matte receipt never becomes a campaign export or indexed MP4. Person and refined modes use the provisioned MediaPipe runtime; general foreground needs ONNX Runtime and a locally provisioned compatible single-logit BiRefNet ONNX model, configured via UGC_FOREGROUND_MODEL. Review commercial-use terms before provisioning. Final rendering applies the same mode and alpha settings at export; preview uses compressed 360p confidence and may differ slightly at edges. Temporal blur uses five weighted fractional-frame samples. No deployment until candidate CI and real media acceptance; matching Go/JS worker required.

Caption Studio pinned layout (PR #78): supersedes the PR #77 controls-below-preview arrangement. On wide screens, the left preview and position controls are pinned below the workspace header by default, with an Unpin/Pin toggle. The right column contains source selection, all five editing tabs, the three-column template gallery and captioned exports. The page scrolls normally; narrow screens stack the preview above the controls. Preserve live matte and lazy playback.

Live depth playback hotfix: use one source-clock-driven matte compositor with a persistent drawing loop, frame reuse and alpha lookup table; hide the caption plane during buffering or misalignment rather than flashing captions over the subject. Four alpha/clock tests and web TypeScript passed; a separate real Chromium fixture verified 30/30 playback samples, pause/seek and disable. No server API, mask cache format or scanner protocol changes. Deploy the updated web build; ordinary server rendering does not invoke the live compositor.

PR #80 expanded from depth playback to direct drag and timed text/audio. Keep a single PR and branch. Text and audio clips are optional bounded composition fields, stripped from transcript/matte jobs and retained in the saved draft; normal render uses authorized staged audio and shared timeline rendering. Synthetic 90-frame MP4 test confirmed text pixels [0,1847,0] and audio RMS [0,1023.3,0] before/during/after the requested interval. Deploy matching Windows JS worker and configured renderer as well as server/web; no new Go executable required. No H3 generation. User acceptance of direct dragging, real campaign audio and PWA performance pending.

UGC background render usability candidate: scoped visual draft and future voice preference edits plus read-only navigation across the six studio pages. No database migration or worker protocol change. Preserve the single durable server-run admission gate; future parallel production scheduling is separate from removing the UI-wide fieldset lock. A stale browser visual edit must not overwrite any worker job IDs, change an individual run target, or apply after admission. Regression coverage in shared workspace integration and storyboard browser specs. Deploy API/web only after PR checks; do not stop an existing GPU render to test.

Storyboard shade refinement in PR #87: separate semantic neutral surfaces and stronger muted text with theme-relative color mixes, no new accent palette or font dependency. The Storyboard browser fixture exercises actual distinct light/dark v5 surfaces, shot type shades, selected state and responsive behavior. The updated semantic Stitch DESIGN.md is under docs/ugc-ux-screens.

PR #87 UGC visual follow-up: extends the Storyboard neutral shading to Assets, Audio, Render Queue, Final Edit and Captions with shared scoped surface tokens, grouped controls and reduced duplicate media. All statuses and workflow actions remain; no additional generation or worker changes. E2E fixtures assert distinct computed v5 light/dark surfaces in each workspace.

### Mehak contextual social reply candidate

Added two inactive, account-scoped Mehak social workflow templates using a bounded deterministic selector and the generated Guardobox offline reply bank with chat-evaluated examples. No raw inbox data is included. Full 5,000-chat-candidate import and normalized cross-bank semantic audit remain pending; no live auto-send or deployment. Tests exercise heart routing, known multilingual praise, links, unsafe draft prevention and rotation. Import each template in Workflows, select only Mehak’s Instagram/Facebook accounts, test and review drafts before activation.

UGC background H3 generation: keep the original single workspace worker/row lock and the existing provider GPU queues. A per-run snapshot separates admitted inputs from the live editable draft; the new draftBaseJson write merges only changed fields. Additional generation requests persist in a bounded FIFO instead of replacing the active run; the worker promotes after success/failure. Stop clears waiting requests and does not terminate unrelated GPU jobs. No database migration. Rebuild API, worker and web together. Test concurrent draft changes, preserved job receipts, queue ordering and refresh/restart recovery before release.

UGC workflow navigation follow-up: shared campaign controls and six-step tab navigation use a scoped theme-relative accent-tinted surface and inset tab strip, visibly distinct from the neutral editing panels. Existing status colors, selected state, wrapping and generation operations are unchanged. Browser regression asserts distinct computed light/dark colors and mobile overflow; only the web service needs rebuilding.

UGC per-shot queue UX: read the server run and queue to display exact shot-specific FIFO positions across Storyboard and Render Queue, including refresh and promotion. Prevent accidental repeat clicks from the current UI; do not cancel existing requests. Explicit per-shot submission errors remain visible beside the action. Unit tests cover campaign scoping, existing duplicates, submission and promotion; browser fixture covers confirmed queue admission. Only rebuild web.

- ComfyUI idle VRAM release: the worker samples each enabled GPU every 15s, waits 60s of observed idle by default, and checks the shared GPU lock, native queue, generation/local image jobs and production plan reservations before calling native /free. COMFY_IDLE_UNLOAD_SECONDS=0 disables automatic cleanup; 30–3600 configures the delay. Owner dashboard/Studio Free VRAM requests the same safe operation without restarting. Native /free is asynchronous; measured bytes are reported when available, not guaranteed zero.

### UGC original product acquisition

Missing original product photos with supplied direct HTTPS image URLs now enter the same durable asset queue, including dependencies of existing waiting jobs. The worker retrieves supported image bytes, imports via the configured upload root and records the actual source URL without claiming rights or independently verified SKU. Failed sources require explicit correction/requeue. No migration; deploy matching API and worker after tests.

### Telegram planning grid transport (pending release)

Kemokem serves stored grids in up to four images under 290,000 bytes each. Release the API before applying `docs/connectors/mcp-planning-frames.patch` to private connector revision `960df70` and rebuilding it. The connector retries oversized planning results once with compact mode under the same claim. Existing connectors can use the default response. Recover failed planning from the existing run after release.

### Direct project SEO batch (PR #117)

Select any number of linked available videos; batch admission is transactional and charged against the existing workspace daily budget. Each video uses its own durable task and all current connected creator accounts. First-attempt manual SEO tasks wait without consuming a hosted concurrency slot or expiring before dispatch; dispatch checks configured MCP capacity under the same organization lock as admission and starts the existing 30-minute execution deadline on first delivery. Pause prevents dispatch and media preparation, not batch admission. Agent Studio retains its existing reservations. Native subscription expiry/revocation and claimed-task leases remain enforced. A dedicated durable media-preparation worker lane is independent of general job dispatch, so local decoding/Whisper cannot occupy both general scheduler slots. Original media is transferred once per evidence preparation, audio and frames overlap, and valid same-owner/project/file fingerprint evidence can be reused (matching cache version and transcription configuration). Failed/missing evidence is regenerated. Each video saves its own unsent drafts without scheduling or publishing. The project panel displays individual status, event timestamps, transfer/visual/audio timings, cache hit, draft persistence and total time. Deploy API, worker and web together; no schema migration. Live connector and Whisper acceptance still required; no production timing guarantee.

## Source video resolution candidate

Agent Studio Telegram H3 admission now preserves source width and height and resolves a supported H3 canvas aspect before saving the run. Every Agent Studio image task gets the same source-derived delivery canvas and orientation instruction. Unsupported custom video ratios fail at admission, and old snapshots without dimensions use the configured aspect. `packages/services/src/resolution-policy.ts` owns the policy and has unit coverage. This candidate does not resize generated images locally or cover Long Videos and standalone image workflows; those require follow-up before claiming the requested universal resolution pipeline. API and worker rebuild required; no migration or deployment performed.
FFmpeg frame evidence: some FFmpeg builds return a nonzero encoder error at EOF rather than an empty output. `video-frame.ts` recognizes that specific EOF error, tries the second nearby slot, then reports the controlled no-frame error. The existing real-media unit test passes locally. API and worker rebuild; no migration.
Scene correction recovery: `scene-image-correction.ts` identifies the predecessor of chained retries and includes its verified uploaded scene still as a task-scoped image. `retryAgentStage` upgrades old correction requests on the next owner retry, while `sceneAssets` assigns the predecessor on new correction tasks. `resolution-policy.ts` now tolerates ordinary phone-video aspect drift and resolves standard H3 delivery pixels, rather than requesting the source's exact pixels. No provider call, rendering or owner approval is triggered by deployment. Verify one live hosted correction and its reviewed output before claiming end-to-end acceptance. API and worker rebuild; no migration.
Owner acceptance after correction failure: `resolveBlockedAgentScene` can return the prior completed fingerprinted review when the current block is a failed `SCENE_IMAGE:*:N` correction with N>0. Accept and continue records that exact terminal task under `supersededSceneTaskIds` and resumes; the original failed task and review remain recorded. Other failed tasks still block generic resume. Rebuild API and worker; no migration. Owner acceptance may start a render and has not been exercised live in this candidate.
