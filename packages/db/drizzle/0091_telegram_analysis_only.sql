ALTER TABLE telegram_workflow_triggers ADD COLUMN analysis_only boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE telegram_workflow_inputs ADD COLUMN analysis_only boolean NOT NULL DEFAULT false;
