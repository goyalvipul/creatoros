ALTER TABLE long_video_projects ADD COLUMN scene_audio_mode boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE long_video_scenes ADD COLUMN audio_path text;
--> statement-breakpoint
ALTER TABLE long_video_scenes ADD COLUMN audio_name text;
--> statement-breakpoint
ALTER TABLE long_video_scenes ADD COLUMN audio_mime text;
--> statement-breakpoint
ALTER TABLE long_video_scenes ADD COLUMN audio_duration_ms integer;
