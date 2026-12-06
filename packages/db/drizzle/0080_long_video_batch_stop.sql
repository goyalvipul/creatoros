ALTER TABLE long_video_projects ADD COLUMN IF NOT EXISTS batch_token uuid;
--> statement-breakpoint
UPDATE long_video_projects SET batch_state='off' WHERE batch_state IN ('run','planning','pause');
