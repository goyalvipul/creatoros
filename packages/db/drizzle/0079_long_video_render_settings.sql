alter table long_video_projects add column if not exists upscale_by double precision not null default 1.5;
--> statement-breakpoint
alter table long_video_projects add column if not exists sampling_mode text not null default 'single';
--> statement-breakpoint
update long_video_projects set resolution = 'width x height (megapixels)' where resolution = '1';
--> statement-breakpoint
alter table long_video_projects alter column resolution set default 'width x height (megapixels)';
--> statement-breakpoint
alter table long_video_projects add column if not exists transition_ratio double precision not null default 0.6;
--> statement-breakpoint
alter table long_video_projects add column if not exists lowres_scale double precision not null default 0.6;
--> statement-breakpoint
alter table long_video_projects add column if not exists highres_tiling boolean not null default false;
--> statement-breakpoint
alter table long_video_projects add column if not exists tile_count integer not null default 2;
