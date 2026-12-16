create table animation_jobs (
  id uuid primary key,
  org_id uuid not null references organizations(id) on delete cascade,
  brand_id uuid not null references brands(id) on delete cascade,
  name text not null,
  recipe jsonb not null check(jsonb_typeof(recipe)='object'),
  status text not null check(status in ('QUEUED','RUNNING','READY','FAILED','STOPPED')),
  detail text not null default '',
  processing jsonb,
  stop_requested boolean not null default false,
  byte_size bigint,
  report jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
--> statement-breakpoint
create index animation_jobs_due_idx on animation_jobs(status,updated_at);
--> statement-breakpoint
create index animation_jobs_org_idx on animation_jobs(org_id,brand_id,created_at desc);
