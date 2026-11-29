-- Preserve the scheduled/legacy daily key while allowing independent manual executions.
ALTER TABLE production_runs ADD COLUMN manual boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE production_runs DROP CONSTRAINT production_runs_org_id_brand_id_local_day_key;
--> statement-breakpoint
CREATE UNIQUE INDEX production_runs_daily_uq ON production_runs(org_id,brand_id,local_day) WHERE NOT manual;
