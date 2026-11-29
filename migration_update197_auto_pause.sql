-- ===== AUTO BY DEFAULT + PAUSE (Update 197) =====
-- Safe to re-run.
--  * week_mode: 'auto' (default), 'manual', or 'paused'
--  * paused_at: the day the current pause started; pauses: finished pauses
--    [{ "from": "YYYY-MM-DD", "to": "YYYY-MM-DD" }] so paused days never turn
--    into missed workouts later
--  * ONE TIME ONLY: everyone on manual moves to auto, keeping the block and
--    week they're on now (their start date is set so auto lands there).
--    A marker row stops this from ever running twice.
alter table program_assignments add column if not exists week_mode text;
alter table program_assignments add column if not exists paused_at date;
alter table program_assignments add column if not exists pauses jsonb not null default '[]';
update program_assignments set week_mode = 'manual' where week_mode is null or week_mode not in ('auto', 'manual', 'paused');

do $$ declare c record; begin
  for c in select conname from pg_constraint
           where conrelid = 'program_assignments'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%week_mode%' loop
    execute format('alter table program_assignments drop constraint %I', c.conname);
  end loop;
end $$;
alter table program_assignments add constraint program_assignments_week_mode_check check (week_mode in ('auto', 'manual', 'paused'));
alter table program_assignments alter column week_mode set default 'auto';
alter table program_assignments alter column week_mode set not null;

create table if not exists app_migrations (name text primary key, ran_at timestamptz default now());
alter table app_migrations enable row level security;

do $$ begin
  if not exists (select 1 from app_migrations where name = 'update197_manual_to_auto') then
    update program_assignments a set
      week_mode = 'auto',
      start_date = case
        when a.start_date is not null and a.start_date > current_date then a.start_date   -- hasn't started yet: keep it
        else date_trunc('week', current_date)::date - (7 * (
          coalesce((select sum(coalesce(b.weeks, 4)) from program_blocks b
                    join program_blocks cb on cb.id = a.current_block_id
                    where b.program_id = a.program_id and b.position < cb.position), 0)
          + greatest(coalesce(a.current_week, 1), 1) - 1))::int
      end
    where a.week_mode = 'manual';
    insert into app_migrations (name) values ('update197_manual_to_auto');
  end if;
end $$;
