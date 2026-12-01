-- Additive P0 quality and capacity controls. Prior deployed migrations remain immutable.
ALTER TABLE agent_tasks DROP CONSTRAINT agent_tasks_task_type_check;
--> statement-breakpoint
ALTER TABLE agent_tasks ADD CONSTRAINT agent_tasks_task_type_check CHECK(task_type IN ('CONTENT_STRATEGY','SCRIPT_GENERATION','IMAGE_GENERATION','RESEARCH','PRODUCTION_PLANNING','VIDEO_REVIEW','SEO_GENERATION','ASSET_PLANNING','IMAGE_REVIEW'));
--> statement-breakpoint
ALTER TABLE agent_tasks ADD COLUMN retrieved_image_ids jsonb NOT NULL DEFAULT '[]'::jsonb;
--> statement-breakpoint
ALTER TABLE agent_tasks ADD COLUMN reviewed_image_fingerprint text;
--> statement-breakpoint
CREATE TABLE agent_approved_assets (
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
  file_id uuid NOT NULL REFERENCES file_instances(id) ON DELETE CASCADE,
  description text NOT NULL,
  fingerprint text NOT NULL,
  approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  approved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id,brand_id,file_id)
);
--> statement-breakpoint
CREATE TABLE agent_run_budgets (
  run_id uuid PRIMARY KEY REFERENCES agent_runs(id) ON DELETE CASCADE,
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  local_day date NOT NULL,
  planned jsonb NOT NULL,
  tasks_left integer NOT NULL CHECK(tasks_left>=0),
  images_left integer NOT NULL CHECK(images_left>=0),
  renders_left integer NOT NULL CHECK(renders_left>=0),
  credits_left integer NOT NULL CHECK(credits_left>=0)
);
--> statement-breakpoint
CREATE INDEX agent_run_budget_org_day ON agent_run_budgets(org_id,local_day);
--> statement-breakpoint
CREATE TABLE agent_capability_evidence (
  subscription_id text NOT NULL REFERENCES mcp_agent_subscriptions(id) ON DELETE CASCADE,
  capability text NOT NULL,
  task_id uuid NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
  status text NOT NULL CHECK(status IN ('VERIFIED','UNAVAILABLE')),
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(subscription_id,capability)
);
--> statement-breakpoint
CREATE TABLE agent_task_retries (
  old_task_id uuid PRIMARY KEY REFERENCES agent_tasks(id) ON DELETE CASCADE,
  new_task_id uuid UNIQUE NOT NULL REFERENCES agent_tasks(id) ON DELETE CASCADE,
  approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
