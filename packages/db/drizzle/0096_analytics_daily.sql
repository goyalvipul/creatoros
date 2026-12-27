-- Daily activity has a reporting date and is kept separate from lifetime snapshots.
create table if not exists analytics_daily_metrics (
  org_id uuid not null references organizations(id) on delete cascade,
  social_account_id uuid not null references social_accounts(id) on delete cascade,
  reporting_on date not null,
  metric text not null,
  value double precision not null,
  endpoint text not null,
  collected_at timestamptz not null default now(),
  primary key (org_id, social_account_id, reporting_on, metric)
);
create index if not exists analytics_daily_metrics_range_idx
  on analytics_daily_metrics (org_id, reporting_on, social_account_id);
