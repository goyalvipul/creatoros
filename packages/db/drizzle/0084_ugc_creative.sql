alter table ugc_exports drop constraint ugc_exports_edit_kind_check;
--> statement-breakpoint
alter table ugc_exports add constraint ugc_exports_edit_kind_check check(edit_kind in ('original','optimized','creative'));
--> statement-breakpoint
alter table ugc_exports add column composition jsonb;
--> statement-breakpoint
create table ugc_creative_templates (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  brand_id uuid not null references brands(id) on delete cascade,
  name text not null,
  template jsonb not null check(jsonb_typeof(template)='object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(org_id,brand_id,name)
);
--> statement-breakpoint
create index ugc_creative_templates_brand_idx on ugc_creative_templates(org_id,brand_id);
