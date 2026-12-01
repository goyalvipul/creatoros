-- A durable queue is distinct from admitted active executions.
ALTER TABLE agent_runs DROP CONSTRAINT agent_runs_state_check;
--> statement-breakpoint
ALTER TABLE agent_runs ADD CONSTRAINT agent_runs_state_check CHECK(state IN ('QUEUED','ACTIVE','PAUSED','STOPPED','BLOCKED','FAILED','COMPLETED'));
--> statement-breakpoint
CREATE INDEX agent_runs_waiting_idx ON agent_runs(updated_at,id) WHERE state='QUEUED';
