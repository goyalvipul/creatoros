-- Additive independent workflow definitions; existing agent definitions remain execution profiles.
CREATE TABLE reusable_agents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 name text NOT NULL,
 stage text NOT NULL,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE reusable_agent_versions (
 agent_id uuid NOT NULL REFERENCES reusable_agents(id) ON DELETE CASCADE,
 revision integer NOT NULL CHECK(revision>0),
 config jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(agent_id,revision)
);
--> statement-breakpoint
CREATE INDEX reusable_agents_owner ON reusable_agents(org_id,owner_id);
--> statement-breakpoint
CREATE TABLE composed_workflows (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 executor_id uuid NOT NULL UNIQUE REFERENCES agent_definitions(id) ON DELETE CASCADE,
 revision integer NOT NULL DEFAULT 1 CHECK(revision>0),
 definition jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE composed_workflow_versions (
 workflow_id uuid NOT NULL REFERENCES composed_workflows(id) ON DELETE CASCADE,
 revision integer NOT NULL CHECK(revision>0),
 definition jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(workflow_id,revision)
);
--> statement-breakpoint
CREATE INDEX composed_workflows_owner ON composed_workflows(org_id,owner_id);
