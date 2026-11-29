> Workflow orchestration extension: [candidate implementation and release boundaries](WORKFLOW_ORCHESTRATION_COMPLETION.md) describes dependency-ready task admission, conditions, context mappings, authorized MP4 import, reference audio extraction, visual editing and fixture validation. P2 is deferred; live acceptance and unrestricted DAG/role execution remain unverified or outside this candidate.

# Reusable agent and independent workflow architecture

This is a draft application candidate, not live production acceptance. Migration 0067 is additive and does not modify 0062–0066.

## Definitions and execution

- A reusable agent is creator-independent, with a registered capability, name, default role instructions and immutable numbered revisions. Its capability cannot change after creation. Workflow nodes bind exact role IDs and revisions; updating a role does not silently modify an existing workflow.
- Independent workflows hold creator, provider, worker, schedule, project/audio configuration, budgets, creator memory and skill selection, a validated stage graph and pinned role references. The same reusable role can be selected by different creators or workflows. Workflow-specific stage instructions append to the role instructions within the existing task schema limit.
- Workflow save compiles the pinned roles into the protected native execution graph. A private backing execution profile is reused by the scheduler, admission, claims, budgets, typed handoff, rendering, quality, finalization and run controls. It is hidden from the legacy Agents list, and direct legacy edits are refused. Workflow IDs and role IDs are independent; run history uses the existing backing profile ID. Immutable workflow revisions retain the role bindings, and existing execution snapshots retain compiled instructions.
- Existing creator-bound agents remain available as legacy standalone executions. Convert legacy agent from the Workflows tab: choose the existing disabled profile, bind reusable roles and save. This adopts the same backing profile ID and preserves old definition revisions and run history. Active or enabled profiles cannot be converted/edited. New workflow copies are optional and create a new disabled execution profile. Nothing is silently enabled or migrated destructively.
- Owner-only API routes are under `/integrations/ai-gateway/agent-studio`: reusable-agents create/revise, workflows preview/save/revise/adopt/run/enable, workflow-bundles preview/save. Existing Runs provides pause/resume/stop and recovery. All routes retain tenant/owner scoping and existing provider admission gates.

## Formats

- Reusable agent JSON: `{schemaVersion:1,kind:"reusable-agent",agent:{name,stage,instructions}}`.
- Independent workflow JSON: `{schemaVersion:1,kind:"workflow",config:{...existing AgentConfig},bindings:[{stage,agentId,revision}]}`. Every stage and independent image review (if asset quality enabled) must have one compatible pinned role. Native render, audio preparation and finalization do not accept free-form AI prompts.
- Bundle: `{schemaVersion:1,kind:"workflow-bundle",agents:[{key,agent:{name,stage,instructions}}],workflow:{config,bindings:[{stage,agentKey}]}}`. Existing role ID/revision bindings are also accepted. Preview performs no writes; save creates local roles and workflow in a single transaction. Bundle export contains configuration and roles, not credentials or media bytes; workspace resource IDs still must be valid. A bundle import creates new roles, not silent updates to existing roles. To reuse the same roles, use independent workflow export or bind existing revisions.
- The legacy version-1 agent config importer continues to work unchanged for creator-bound profiles.

## Scope and limits

- Registered stage contracts are still the execution capabilities. For protected video workflows, exact run/project/file/job IDs and typed results flow through the existing native engine. Image QA is an independently bound role but remains a protected substage; its instructions cannot waive mandatory checks.
- Optional H3 audio is selected from a creator-owned indexed audio file with measured duration and explicit rights confirmation. The AUDIO_PREPARATION stage revalidates it and H3's existing segment trimming path attaches contiguous ranges. No external reference video download/extraction or licensing verification is implemented. LTX retains its existing audio/LoRA path.
- Optional bounded parallel execution pre-admits adjacent independent CONTENT_STRATEGY and ANALYTICS_REVIEW tasks with satisfied declared dependencies, using the existing active task ceiling. Completion and native production stages remain serialized. This is not an arbitrary parallel DAG engine.
- Optional conditional analytics skips only when verified data is absent and the analytics stage is not the required workflow itself. The skip is recorded and downstream consumers see absent analytics evidence. Existing image and video QA correction/block routing remains bounded. General arbitrary conditions/branches and custom data mapping are not implemented.
- No arbitrary tools, untrusted code, simultaneous hosted writes, unrestricted parallel GPU jobs, new paid provider, automatic publication or external download is introduced. Reusable agents are registered roles, not independent arbitrary task executors; a one-stage supported workflow is the current testing path. Visual graph and role selectors support keyboard interaction; drag-and-drop and separate generic role testing remain pending.
- Workflow editor supports manual creation, clone, import/export, pinned role selection, dependencies, creator/worker/provider and schedule settings; advanced fields use server-validated configuration JSON. Complete visual form parity, arbitrary multi-agent DAG, arbitrary mappings, automated reference media ingestion and full runtime validation remain outstanding. Do not start P2 before architecture acceptance.

## Validation

Unit, integration and browser tests cover pinning, incompatible bindings, two creators reusing one role, preview without writes, atomic bundle save, legacy conversion and UI separation. Test actual execution with the matching existing Site and installed skill, cross-tenant denial, pause/stop/restart, shared project handoff, two live independent tasks, conditional skip, authorized H3 audio, H3/LTX through READY, and all existing release gates. No claim of passing CI or live deployment is made until evidenced.
