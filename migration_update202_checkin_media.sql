-- ===== VOICE & VIDEO REPLIES TO CHECK-INS (Update 202) =====
-- Safe to re-run. The coach can answer a check-in with a voice note or a video.
-- The recording is stored privately under the client's own folder and listed
-- on the check-in, so the client plays it right under their check-in.

-- 1. which recordings belong to which check-in: [{ kind, path, seconds, at }]
alter table checkins add column if not exists feedback_media jsonb not null default '[]';

-- 2. private bucket, 100 MB per file, audio and video only
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('checkin-replies', 'checkin-replies', false, 104857600, array['audio/*', 'video/*'])
on conflict (id) do update set public = false, file_size_limit = 104857600, allowed_mime_types = array['audio/*', 'video/*'];

-- 3. coach (and assistants) record and manage them; a client can only play
--    the ones in their own folder
drop policy if exists "coach manages check-in replies" on storage.objects;
create policy "coach manages check-in replies" on storage.objects for all
  using (bucket_id = 'checkin-replies' and public.is_coach())
  with check (bucket_id = 'checkin-replies' and public.is_coach());

drop policy if exists "client plays own check-in replies" on storage.objects;
create policy "client plays own check-in replies" on storage.objects for select
  using (bucket_id = 'checkin-replies' and (storage.foldername(name))[1] = auth.uid()::text);
