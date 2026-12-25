-- ===== PHASE CHECKPOINTS: Dark Match to Main Event (Update 220) =====
-- Run once in the Supabase SQL Editor BEFORE merging. Safe to re-run.
--
-- client_checkpoints  one row per client per phase (1 The Lock-Up, 2 The Heat,
--                     3 The Comeback, 4 The Finish)
-- checkpoint_earn     closes the current phase and starts the next, together
-- checkpoint_undo     takes the last move up back
-- checkins.blank_count  how many questions were left empty ("fully filled out")

create table if not exists client_checkpoints (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  phase int not null check (phase between 1 and 4),
  started_on date not null,
  status text not null default 'active' check (status in ('active', 'earned')),
  earned_on date,
  off_days date[] not null default '{}',
  marks jsonb not null default '{}',
  passed text[] not null default '{}',
  retries int not null default 0,
  retry_from date,
  task_for date,
  created_at timestamptz not null default now(),
  unique (client_id, phase)
);
create unique index if not exists client_checkpoints_one_active on client_checkpoints (client_id) where status = 'active';
alter table client_checkpoints enable row level security;
drop policy if exists "coach manages checkpoints" on client_checkpoints;
drop policy if exists "client reads own checkpoints" on client_checkpoints;
create policy "coach manages checkpoints" on client_checkpoints for all using (is_coach()) with check (is_coach());
create policy "client reads own checkpoints" on client_checkpoints for select using (client_id = auth.uid());
grant select, insert, update, delete on client_checkpoints to authenticated;

create or replace function public.checkpoint_earn(p_id uuid, p_today date, p_next_start date)
returns void language plpgsql security invoker set search_path = public as $fn$
declare r client_checkpoints;
begin
  if not is_coach() then raise exception 'Only the coach can do this'; end if;
  update client_checkpoints set status = 'earned', earned_on = p_today where id = p_id and status = 'active' returning * into r;
  if r.id is null then raise exception 'That phase is already done. Reload the page.'; end if;
  if r.phase < 4 then
    insert into client_checkpoints (client_id, phase, started_on) values (r.client_id, r.phase + 1, p_next_start);
  end if;
end $fn$;

create or replace function public.checkpoint_undo(p_client uuid)
returns void language plpgsql security invoker set search_path = public as $fn$
declare p int;
begin
  if not is_coach() then raise exception 'Only the coach can do this'; end if;
  select max(phase) into p from client_checkpoints where client_id = p_client and status = 'earned';
  if p is null then raise exception 'Nothing to undo'; end if;
  delete from client_checkpoints where client_id = p_client and phase > p;
  update client_checkpoints set status = 'active', earned_on = null where client_id = p_client and phase = p;
end $fn$;
revoke all on function public.checkpoint_earn(uuid, date, date) from public, anon;
revoke all on function public.checkpoint_undo(uuid) from public, anon;
grant execute on function public.checkpoint_earn(uuid, date, date) to authenticated;
grant execute on function public.checkpoint_undo(uuid) to authenticated;

alter table checkins add column if not exists blank_count int;
