ALTER TABLE devices ADD COLUMN IF NOT EXISTS voice_studio jsonb NOT NULL DEFAULT '{}'::jsonb;
