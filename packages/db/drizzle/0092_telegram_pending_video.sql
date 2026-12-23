-- A single short-lived video request per paired private chat.
CREATE TABLE telegram_pending_video_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bot_key text NOT NULL REFERENCES telegram_connections(bot_key) ON DELETE CASCADE,
  chat_id text NOT NULL,
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  command text NOT NULL,
  workflow_id uuid NOT NULL REFERENCES composed_workflows(id) ON DELETE CASCADE,
  workflow_revision integer NOT NULL,
  expires_at timestamptz NOT NULL,
  UNIQUE (bot_key, chat_id)
);
--> statement-breakpoint
CREATE INDEX telegram_pending_video_expiry ON telegram_pending_video_requests (expires_at);
