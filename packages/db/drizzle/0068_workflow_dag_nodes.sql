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
