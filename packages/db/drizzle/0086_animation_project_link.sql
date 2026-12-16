alter table animation_jobs add column project_id uuid references creative_projects(id) on delete set null;
--> statement-breakpoint
create index animation_jobs_project_idx on animation_jobs(org_id,project_id,created_at desc);
