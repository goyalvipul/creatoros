ALTER TABLE ai_profiles ADD COLUMN production_defaults jsonb NOT NULL DEFAULT '{}'::jsonb;
