create table ugc_workspaces (
  org_id uuid not null references organizations(id) on delete cascade,
  brand_id uuid not null references brands(id) on delete cascade,
  revision integer not null default 1 check(revision>0),
  campaigns jsonb not null default '[]'::jsonb check(jsonb_typeof(campaigns)='array'),
  run jsonb,
  updated_at timestamptz not null default now(),
  primary key(org_id,brand_id)
);
--> statement-breakpoint
create table ugc_exports (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  brand_id uuid not null,
  campaign_id text not null,
  project_id uuid not null references creative_projects(id),
  status text not null check(status in ('READY','FAILED')),
  byte_size integer not null default 0,
  source_revision integer not null,
  created_at timestamptz not null default now(),
  foreign key(org_id,brand_id) references ugc_workspaces(org_id,brand_id) on delete cascade
);
--> statement-breakpoint
create index ugc_exports_campaign_idx on ugc_exports(org_id,brand_id,campaign_id,created_at desc);
