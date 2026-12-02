CREATE TABLE content_backlog (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
 concept text NOT NULL CHECK(length(btrim(concept)) BETWEEN 1 AND 240),
 details text NOT NULL DEFAULT '' CHECK(length(details)<=2000),
 image_details text NOT NULL DEFAULT '' CHECK(length(image_details)<=2000),
 dialogue_explanation text NOT NULL DEFAULT '' CHECK(length(dialogue_explanation)<=2000),
 run_id uuid REFERENCES agent_runs(id),
 project_id uuid REFERENCES creative_projects(id),
 completed_at timestamptz,
 archived_at timestamptz,
 created_by uuid REFERENCES users(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX content_backlog_pending_idx ON content_backlog(org_id,brand_id,created_at,id) WHERE run_id IS NULL AND archived_at IS NULL;
--> statement-breakpoint
CREATE INDEX content_backlog_run_idx ON content_backlog(run_id);
