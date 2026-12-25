-- Workspace pool settings are the source of truth. Do not impose hidden
-- database ceilings that reject values entered by the owner in the UI.
ALTER TABLE workflow_resource_settings
  DROP CONSTRAINT IF EXISTS workflow_resource_settings_mcp_concurrency_check;
--> statement-breakpoint
ALTER TABLE workflow_resource_settings
  DROP CONSTRAINT IF EXISTS workflow_resource_settings_native_concurrency_check;
