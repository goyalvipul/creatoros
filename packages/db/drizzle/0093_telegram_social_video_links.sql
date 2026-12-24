-- Persist a supported social video URL until the Telegram worker downloads it.
ALTER TABLE telegram_workflow_inputs
  ADD COLUMN source_url text CHECK (source_url IS NULL OR length(source_url) <= 2048);
