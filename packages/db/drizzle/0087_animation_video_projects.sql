create table animation_sources (
 id uuid primary key,
 org_id uuid not null references organizations(id) on delete cascade,
 brand_id uuid not null references brands(id) on delete cascade,
 name text not null,
 metadata jsonb not null,
 created_at timestamptz not null default now()
);
--> statement-breakpoint
create index animation_sources_brand_idx on animation_sources(org_id,brand_id,created_at desc);
--> statement-breakpoint
create table animation_video_projects (
 id uuid primary key,
 org_id uuid not null references organizations(id) on delete cascade,
 brand_id uuid not null references brands(id) on delete cascade,
 project_id uuid references creative_projects(id) on delete set null,
 name text not null,
 recipe jsonb not null,
 revision integer not null default 1,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
--> statement-breakpoint
create index animation_video_projects_brand_idx on animation_video_projects(org_id,brand_id,updated_at desc);
