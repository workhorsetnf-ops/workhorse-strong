-- ===== VOICE, VIDEO & SCREEN REPLIES ON WORKOUTS AND FORM CHECKS (Update 240) =====
-- Run once in the Supabase SQL Editor BEFORE merging. Safe to re-run.
-- Lists the recordings that belong to a comment: [{ kind, path, seconds, at, source }].
-- The files go in the private 'checkin-replies' bucket from Update 202, under the
-- client's own folder, so its existing rules already cover who can play them.
alter table session_comments add column if not exists media jsonb not null default '[]';
alter table form_check_comments add column if not exists media jsonb not null default '[]';
