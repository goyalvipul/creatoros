ALTER TABLE agent_definitions ADD COLUMN archived_at timestamptz;
--> statement-breakpoint
ALTER TABLE agent_definitions ADD CONSTRAINT agent_archive_disabled CHECK (archived_at IS NULL OR NOT enabled);
