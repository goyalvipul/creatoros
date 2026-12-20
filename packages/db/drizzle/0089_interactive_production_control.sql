-- Opt-in, independently scoped local interactive access; hosted task isolation is unchanged.
ALTER TABLE ai_gateway_connections ADD COLUMN agent_parallel_control boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE ai_gateway_connections ADD CONSTRAINT ai_gateway_parallel_access_mode
CHECK (NOT (agent_parallel_reads AND agent_parallel_control));
