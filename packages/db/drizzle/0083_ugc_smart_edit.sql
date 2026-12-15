alter table ugc_exports add column edit_kind text not null default 'original' check(edit_kind in ('original','optimized'));
--> statement-breakpoint
alter table ugc_exports add column report jsonb;
