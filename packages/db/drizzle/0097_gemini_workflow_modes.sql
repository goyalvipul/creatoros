ALTER TABLE ai_gateway_connections
  ADD COLUMN IF NOT EXISTS agy_primary boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE ai_gateway_connections
  ADD COLUMN IF NOT EXISTS agy_fallback boolean NOT NULL DEFAULT false;
