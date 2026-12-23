-- One server-configured bot may be paired with one active owner. No credentials in the database.
CREATE TABLE telegram_connections (
  bot_key text PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bot_name text NOT NULL,
  chat_id text,
  pairing_hash text,
  pairing_expires_at timestamptz,
  next_offset bigint NOT NULL DEFAULT 0,
  enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, owner_id)
);
--> statement-breakpoint
CREATE TABLE telegram_workflow_triggers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  workflow_id uuid NOT NULL REFERENCES composed_workflows(id) ON DELETE CASCADE,
  workflow_revision integer NOT NULL,
  command text NOT NULL,
  media_kind text NOT NULL CHECK (media_kind IN ('TEXT','VIDEO','IMAGE','AUDIO')),
  rights_confirmed boolean NOT NULL DEFAULT false,
  enabled boolean NOT NULL DEFAULT true,
  UNIQUE (org_id, owner_id, command)
);
--> statement-breakpoint
CREATE TABLE telegram_workflow_inputs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bot_key text NOT NULL,
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  update_id bigint NOT NULL,
  chat_id text NOT NULL,
  command text NOT NULL,
  media_kind text NOT NULL CHECK (media_kind IN ('TEXT','VIDEO','IMAGE','AUDIO','UNSUPPORTED')),
  telegram_file_id text,
  media_mime text,
  workflow_id uuid REFERENCES composed_workflows(id) ON DELETE SET NULL,
  workflow_revision integer,
  brand_id uuid REFERENCES brands(id) ON DELETE SET NULL,
  state text NOT NULL DEFAULT 'QUEUED' CHECK (state IN ('QUEUED','PREPARING','READY','STARTING','STARTED','BLOCKED','UNMATCHED')),
  manifest jsonb,
  source_file_id uuid REFERENCES file_instances(id) ON DELETE SET NULL,
  source_image_id uuid REFERENCES file_instances(id) ON DELETE SET NULL,
  run_id uuid REFERENCES agent_runs(id) ON DELETE SET NULL,
  detail text NOT NULL DEFAULT '',
  acknowledged boolean NOT NULL DEFAULT false,
  last_notice text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (bot_key, update_id)
);
--> statement-breakpoint
CREATE INDEX telegram_inputs_due ON telegram_workflow_inputs (state,created_at);
