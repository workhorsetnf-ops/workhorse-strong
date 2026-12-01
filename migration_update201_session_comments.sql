-- ===== SESSION + INSIGHT COMMENTS (Update 201) =====
-- Run once in the Supabase SQL Editor before merging. Safe to re-run.
-- CoachRx-style comments that stay attached to what they're about: a logged
-- workout, a daily (lifestyle) log, or a client's insights. The coach (or an
-- active assistant) comments, the client sees the thread and can reply.
-- A copy can still go to Messages, which is what triggers the push/unread dot.

create table if not exists session_comments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  author_id uuid not null default auth.uid() references profiles(id) on delete cascade,
  kind text not null check (kind in ('workout', 'lifestyle', 'insights')),
  ref_date date not null,                -- the day the workout/log is from (insights: the day it was written)
  body text not null check (length(btrim(body)) between 1 and 2000),
  read_at timestamptz,                   -- set when the other side has seen it
  created_at timestamptz not null default now()
);
create index if not exists session_comments_thread_idx on session_comments (client_id, kind, ref_date, created_at);
create index if not exists session_comments_recent_idx on session_comments (client_id, created_at desc);

alter table session_comments enable row level security;

drop policy if exists "coach manages session comments" on session_comments;
create policy "coach manages session comments" on session_comments for all
  using (is_coach()) with check (is_coach());

drop policy if exists "client reads own session comments" on session_comments;
create policy "client reads own session comments" on session_comments for select
  using (client_id = auth.uid());

-- a client can only add replies to their own threads, as themselves
drop policy if exists "client replies on own session comments" on session_comments;
create policy "client replies on own session comments" on session_comments for insert
  with check (client_id = auth.uid() and author_id = auth.uid());

grant select, insert, update, delete on session_comments to authenticated;

-- Clients can't update rows directly (that would let them edit the coach's
-- words), so marking the coach's comments as read goes through this.
create or replace function public.mark_session_comments_read()
returns integer language plpgsql security definer set search_path = public as $fn$
declare n integer;
begin
  update session_comments set read_at = now()
   where client_id = auth.uid() and author_id <> auth.uid() and read_at is null;
  get diagnostics n = row_count;
  return n;
end $fn$;
revoke all on function public.mark_session_comments_read() from public, anon;
grant execute on function public.mark_session_comments_read() to authenticated;
