-- Additive P1: reusable skills, approved learning, verified analytics and schedule triggers.
CREATE TABLE agent_skills (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name text NOT NULL,
 current_version integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE agent_skill_versions (
 skill_id uuid NOT NULL REFERENCES agent_skills(id) ON DELETE CASCADE,
 version integer NOT NULL CHECK(version>0),
 instructions text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(skill_id,version)
);
--> statement-breakpoint
CREATE TABLE agent_learning (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
 source_run_id uuid REFERENCES agent_runs(id) ON DELETE SET NULL,
 source_task_id uuid REFERENCES agent_tasks(id) ON DELETE SET NULL,
 evidence_key text NOT NULL,
 source text NOT NULL CHECK(source IN ('OWNER_FEEDBACK','ANALYTICS')),
 lesson_key text NOT NULL,
 lesson_value text NOT NULL,
 evidence text NOT NULL,
 state text NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','APPROVED','REJECTED','REVOKED')),
 created_at timestamptz NOT NULL DEFAULT now(),
 reviewed_at timestamptz,
 UNIQUE(org_id,evidence_key)
);
--> statement-breakpoint
CREATE INDEX agent_learning_creator ON agent_learning(org_id,brand_id,state);
--> statement-breakpoint
ALTER TABLE agent_tasks DROP CONSTRAINT agent_tasks_task_type_check;
--> statement-breakpoint
ALTER TABLE agent_tasks ADD CONSTRAINT agent_tasks_task_type_check CHECK(task_type IN ('CONTENT_STRATEGY','SCRIPT_GENERATION','IMAGE_GENERATION','RESEARCH','PRODUCTION_PLANNING','VIDEO_REVIEW','SEO_GENERATION','ASSET_PLANNING','IMAGE_REVIEW','ANALYTICS_REVIEW'));
--> statement-breakpoint
-- Multiple non-rendering agents may be enabled for one creator. Rendering remains single-owner.
DROP INDEX agent_one_enabled_creator;
--> statement-breakpoint
CREATE UNIQUE INDEX agent_one_enabled_video_creator ON agent_definitions(org_id,brand_id)
 WHERE enabled AND config->>'workflow' IN ('H3_SHORT','LTX_SHORT');
--> statement-breakpoint
ALTER TABLE agent_runs ADD COLUMN trigger_run_id uuid REFERENCES agent_runs(id) ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE ai_gateway_connections ADD COLUMN agent_parallel_reads boolean NOT NULL DEFAULT false;
