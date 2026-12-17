create table ugc_asset_jobs (
 id uuid primary key,
 org_id uuid not null references organizations(id) on delete cascade,
 brand_id uuid not null references brands(id) on delete cascade,
 owner_id uuid not null references users(id) on delete cascade,
 campaign_id text not null,
 asset_id text not null,
 state text not null check (state in ('WAITING','GENERATING','REVIEWING','READY','REJECTED','STALE','FAILED','CANCELLED')),
 plan jsonb not null,
 correction text not null default '',
 snapshot text,
 task_id uuid references agent_tasks(id) on delete set null,
 review_task_id uuid references agent_tasks(id) on delete set null,
 file_id uuid references file_instances(id) on delete set null,
 detail text not null default '',
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
--> statement-breakpoint
create unique index ugc_asset_job_active on ugc_asset_jobs(org_id,brand_id,campaign_id,asset_id) where state in ('WAITING','GENERATING','REVIEWING');
--> statement-breakpoint
create index ugc_asset_job_due on ugc_asset_jobs(state,updated_at);
