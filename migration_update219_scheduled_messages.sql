-- ===== SCHEDULED MESSAGES (Update 219) =====
-- Run once in the Supabase SQL Editor BEFORE merging. Safe to re-run.
--
-- scheduled_messages       what to send, to whom, when, and how often
-- scheduled_message_sends  one row per client per send: stops doubles, and
--                          shows who got it

create table if not exists scheduled_messages (
  id uuid primary key default gen_random_uuid(),
  body text not null check (length(trim(body)) > 0 and length(body) <= 4000),
  msg_type text not null default 'text' check (msg_type in ('text', 'audio', 'file')),
  audio_path text,
  file_path text,
  file_name text,
  audience text not null default 'picked' check (audience in ('picked', 'everyone', 'coaching', 'group', 'uprising', 'w90', 'checkin_day')),
  client_ids uuid[] not null default '{}',
  checkin_day int check (checkin_day between 0 and 6),
  send_date date not null,
  send_time time not null,
  timezone text not null default 'America/New_York',
  repeat text not null default 'none' check (repeat in ('none', 'daily', 'weekly', 'biweekly', 'monthly')),
  end_date date,
  status text not null default 'scheduled' check (status in ('scheduled', 'paused', 'done')),
  next_at timestamptz,
  last_at timestamptz,
  last_count int,
  last_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (audience <> 'picked' or cardinality(client_ids) > 0),
  check (audience <> 'checkin_day' or checkin_day is not null),
  check (status <> 'scheduled' or next_at is not null)
);
create index if not exists scheduled_messages_due_idx on scheduled_messages (next_at) where status = 'scheduled';
alter table scheduled_messages enable row level security;
drop policy if exists "coach manages scheduled messages" on scheduled_messages;
create policy "coach manages scheduled messages" on scheduled_messages for all using (is_coach()) with check (is_coach());
grant select, insert, update, delete on scheduled_messages to authenticated;

create table if not exists scheduled_message_sends (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid references scheduled_messages(id) on delete set null,
  run_at timestamptz not null,
  client_id uuid not null references profiles(id) on delete cascade,
  message_id uuid references messages(id) on delete set null,
  error text,
  created_at timestamptz not null default now(),
  unique (schedule_id, run_at, client_id)
);
create index if not exists scheduled_message_sends_recent_idx on scheduled_message_sends (created_at desc);
alter table scheduled_message_sends enable row level security;
drop policy if exists "coach reads scheduled sends" on scheduled_message_sends;
create policy "coach reads scheduled sends" on scheduled_message_sends for select using (is_coach());
grant select on scheduled_message_sends to authenticated;
