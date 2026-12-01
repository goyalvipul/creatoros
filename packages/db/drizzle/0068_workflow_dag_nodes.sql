-- Durable independent DAG nodes and configurable GPU worker policies.
CREATE TABLE workflow_node_runs (
 run_id uuid NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
 video_index integer NOT NULL CHECK(video_index>0),
 node_id text NOT NULL,
 capability text NOT NULL,
 state text NOT NULL DEFAULT 'PENDING' CHECK(state IN ('PENDING','WAITING','COMPLETED','SKIPPED','BLOCKED','CANCELLED')),
 output jsonb,
 detail text,
 attempts integer NOT NULL DEFAULT 0,
 started_at timestamptz,
 finished_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(run_id,video_index,node_id)
);
--> statement-breakpoint
CREATE INDEX workflow_nodes_pending ON workflow_node_runs(run_id,video_index,state);
--> statement-breakpoint
CREATE TABLE workflow_gpu_policies (
 worker_id uuid PRIMARY KEY REFERENCES gpu_workers(id) ON DELETE CASCADE,
 org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 priority integer NOT NULL CHECK(priority BETWEEN 1 AND 100),
 h3_max_seconds integer CHECK(h3_max_seconds BETWEEN 1 AND 30),
 ltx_enabled boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE workflow_resource_settings (
 org_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
 mcp_concurrency integer NOT NULL DEFAULT 2 CHECK(mcp_concurrency BETWEEN 1 AND 16),
 native_concurrency integer NOT NULL DEFAULT 2 CHECK(native_concurrency BETWEEN 1 AND 8),
 paused boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE workflow_reference_sources (
 org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
 video_id text NOT NULL,
 file_id uuid REFERENCES file_instances(id),
 origin_path text,
 approved_by uuid NOT NULL REFERENCES users(id),
 approved_at timestamptz NOT NULL DEFAULT now(),
 CHECK((file_id IS NOT NULL)<>(origin_path IS NOT NULL)),
 PRIMARY KEY(org_id,brand_id,video_id)
);
--> statement-breakpoint
CREATE TABLE workflow_native_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 run_id uuid NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
 video_index integer NOT NULL CHECK(video_index>0),
 node_id text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('REFERENCE_INGESTION','AUDIO_PREPARATION')),
 payload jsonb NOT NULL,
 state text NOT NULL DEFAULT 'QUEUED' CHECK(state IN ('QUEUED','RUNNING','COMPLETED','BLOCKED','CANCELLED')),
 output jsonb,
 detail text,
 cancel_requested boolean NOT NULL DEFAULT false,
 started_at timestamptz,
 finished_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(run_id,video_index,node_id)
);
--> statement-breakpoint
CREATE INDEX workflow_native_jobs_due ON workflow_native_jobs(state,created_at);
--> statement-breakpoint
CREATE TABLE workflow_playground_runs (
 id uuid PRIMARY KEY,
 org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 agent_id uuid NOT NULL,
 revision integer NOT NULL,
 subscription_id text NOT NULL,
 input jsonb NOT NULL,
 accept_research boolean NOT NULL DEFAULT false,
 task_id uuid UNIQUE REFERENCES agent_tasks(id),
 state text NOT NULL DEFAULT 'QUEUED' CHECK(state IN ('QUEUED','ADMITTED','BLOCKED','CANCELLED')),
 detail text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(agent_id,revision) REFERENCES reusable_agent_versions(agent_id,revision)
);
--> statement-breakpoint
CREATE INDEX workflow_playground_due ON workflow_playground_runs(state,created_at);
