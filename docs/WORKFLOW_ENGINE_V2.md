# Workflow Engine V2

PR #27 candidate. Migration 0068 is additive; existing workflows retain their v1 execution path. V2 workflow bundles pin reusable role revisions by unique node ID, support repeatable hosted roles, nested boolean conditions, protected dependency chains, mappings, and durable node history. Canonical rendering, review and finalization cannot be bypassed. A video workflow retains one protected render lifecycle per video.

## Configuration

Draft workflow and bundle imports validate scoped worker identity, not current GPU compatibility. New H3 runs snapshot the Queue default segment duration (8 seconds, configurable 4–9) unless overridden in the workflow; final remainder may be shorter. Planning instructions override illustrative imported timing and the plan is validated before assets/render. GPU allocation evaluates the longest actual H3 segment, not the assembled video duration. An unavailable or incompatible worker leaves the render waiting; saved worker limits are not changed automatically. Existing run snapshots without the new timing field retain legacy timing. Migration 0069 is additive.

Agent Studio Queue reuses the existing MachineOverview and machine-monitor service, Windows task restart route, worker registry and live ComfyUI queue. Never use last_ok (a historical model inventory check) for automatic or pinned render admission. Policies default to suggested values based on existing primary/secondary roles; explicit Save is required, and LTX compatibility must be confirmed. One GPU job per worker remains fixed. No new Windows agent, device pairing, credentials or migration.

Open Agent Studio → Queue. Configure the RTX 3090 priority 1, Minimax maximum 30 seconds; RTX 3060 priority 2, maximum 5 seconds. Enable LTX only on a compatible worker. Auto assignment prefers the available compatible worker with lowest priority number. No GPU name heuristic is used. Worker locks protect H3/LTX/local image submissions, including manual jobs. MCP and native media pools have separate configurable caps. Global pause stops new admission/dispatch, not already running GPU work.

V2 builder supports placement, graph connections, repeated roles, zoom/pan, conditions and mapping controls. Legacy definitions can be explicitly upgraded. Playground requires explicit live confirmation and an isolated active subscription. Paid research requires additional consent. Real image tests require a draft project. Test results do not finalize or publish production projects.

Approve exact reference video IDs against creator-owned indexed MP4s or paths on the configured authorized HTTPS origin. Native ingestion/extraction queues retain exact inputs and avoid replaying uncertain transfers. Missing rights or source blocks the node; no YouTube downloading or inferred license.

## Acceptance gates

Candidate code and mocked tests are not live acceptance. Verify migration on backup, desktop/mobile canvas, signed native MCP callback with concurrent tasks, separate GPU submissions on actual machines, approved media transfer/extraction, H3/LTX full READY and recovery, and no automatic publishing. No P2 until accepted. Existing daily caps, role approval, quality gates, and tenant isolation remain in force. Priority means worker selection priority; arbitrary queued-job reprioritization or preemption is not part of the current candidate. Arbitrary protected render repetition and parallel video batches within one run are not supported.
