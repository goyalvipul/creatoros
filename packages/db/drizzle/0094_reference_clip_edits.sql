CREATE TABLE reference_clip_edits (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
 owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 run_id uuid NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
 plan_id uuid NOT NULL REFERENCES production_plans(id) ON DELETE CASCADE,
 project_id uuid NOT NULL REFERENCES creative_projects(id) ON DELETE CASCADE,
 brand_id uuid NOT NULL REFERENCES brands(id) ON DELETE CASCADE,
 segment_index integer NOT NULL CHECK (segment_index BETWEEN 0 AND 7),
 prompt text NOT NULL DEFAULT '',
 image_file_id uuid REFERENCES file_instances(id),
 original_file_id uuid NOT NULL REFERENCES file_instances(id),
 clip_job_id uuid NOT NULL REFERENCES generation_jobs(id),
 clip_file_id uuid REFERENCES file_instances(id),
 root_id uuid NOT NULL REFERENCES storage_roots(id),
 durations jsonb NOT NULL,
 assembly jsonb NOT NULL,
 receipt jsonb,
 output_file_id uuid REFERENCES file_instances(id),
 asset_id uuid REFERENCES logical_assets(id),
 state text NOT NULL CHECK (state IN ('WAIT_CLIP','ASSEMBLING','INDEXING','READY','FAILED','CANCELLED')),
 detail text NOT NULL DEFAULT '',
 lease uuid,
 lease_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX reference_clip_edits_active_uq ON reference_clip_edits(org_id,run_id)
 WHERE state IN ('WAIT_CLIP','ASSEMBLING','INDEXING');
--> statement-breakpoint
CREATE INDEX reference_clip_edits_due_idx ON reference_clip_edits(state,updated_at);
