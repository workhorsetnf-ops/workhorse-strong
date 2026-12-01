-- ===== METRIC TESTS (Update 200) =====
-- Safe to re-run. CoachRx-style testing on the Metrics panel: groups of tests
-- (Strength, Gas Tank, Power, Bulletproof), each client's results with full
-- history, logged by the client or the coach. A 1RM test that names a lift in
-- max_lift also keeps that client's max for % programming up to date.

create table if not exists metric_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  position int not null default 0,
  created_at timestamptz default now()
);

create table if not exists metric_tests (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references metric_groups(id) on delete cascade,
  name text not null,
  unit text not null default 'reps',      -- lb, reps, sec, time (mm:ss), cal, in, ft, m, bpm
  better text not null default 'higher' check (better in ('higher', 'lower')),
  description text default '',             -- how to run the test, shown to the client
  video_url text default '',
  max_lift text,                           -- e.g. 'Back Squat': results also update client_maxes
  position int not null default 0,
  created_at timestamptz default now()
);
create index if not exists metric_tests_group_idx on metric_tests (group_id, position);

create table if not exists metric_results (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  test_id uuid not null references metric_tests(id) on delete cascade,
  value numeric not null,                  -- time is stored in seconds
  tested_on date not null default current_date,
  note text default '',
  logged_by uuid default auth.uid(),
  created_at timestamptz default now()
);
create index if not exists metric_results_client_idx on metric_results (client_id, test_id, tested_on desc);

alter table metric_groups enable row level security;
alter table metric_tests enable row level security;
alter table metric_results enable row level security;

drop policy if exists "signed in reads metric groups" on metric_groups;
create policy "signed in reads metric groups" on metric_groups for select to authenticated using (true);
drop policy if exists "coach manages metric groups" on metric_groups;
create policy "coach manages metric groups" on metric_groups for all using (is_coach()) with check (is_coach());

drop policy if exists "signed in reads metric tests" on metric_tests;
create policy "signed in reads metric tests" on metric_tests for select to authenticated using (true);
drop policy if exists "coach manages metric tests" on metric_tests;
create policy "coach manages metric tests" on metric_tests for all using (is_coach()) with check (is_coach());

drop policy if exists "client manages own metric results" on metric_results;
create policy "client manages own metric results" on metric_results for all
  using (client_id = auth.uid()) with check (client_id = auth.uid());
drop policy if exists "coach manages metric results" on metric_results;
create policy "coach manages metric results" on metric_results for all using (is_coach()) with check (is_coach());

grant select, insert, update, delete on metric_groups, metric_tests, metric_results to authenticated;

-- Keep client_maxes in step with the latest 1RM test result. Runs as definer
-- because clients can read their maxes but not write them directly.
create or replace function public.sync_metric_max()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  r record;
  lift text;
  latest numeric;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  select max_lift into lift from metric_tests where id = r.test_id and unit = 'lb';
  if lift is null or btrim(lift) = '' then return null; end if;
  select value into latest from metric_results
    where client_id = r.client_id and test_id = r.test_id
    order by tested_on desc, created_at desc limit 1;
  if latest is null then return null; end if;   -- last result deleted: leave the max alone
  -- match an existing max however it was capitalised, so "back squat" isn't duplicated
  update client_maxes set max_weight = latest, updated_at = now()
    where client_id = r.client_id and lower(btrim(lift_name)) = lower(btrim(lift));
  if not found then
    insert into client_maxes (client_id, lift_name, max_weight, updated_at)
      values (r.client_id, btrim(lift), latest, now())
      on conflict (client_id, lift_name) do update set max_weight = excluded.max_weight, updated_at = now();
  end if;
  return null;
end $fn$;

drop trigger if exists sync_metric_max on metric_results;
create trigger sync_metric_max
  after insert or update or delete on metric_results
  for each row execute function public.sync_metric_max();

-- Starter tests, added once (deleting or renaming them later sticks).
create table if not exists app_migrations (name text primary key, ran_at timestamptz default now());
alter table app_migrations enable row level security;

do $seed$
declare g uuid;
begin
  if exists (select 1 from app_migrations where name = 'update200_metric_seed') then return; end if;

  insert into metric_groups (name, position) values ('Strength', 0) returning id into g;
  insert into metric_tests (group_id, name, unit, better, max_lift, position, description) values
    (g, 'Back Squat 1RM', 'lb', 'higher', 'Back Squat', 0, 'Work up in singles after your warm-up. Last clean rep with depth counts. Spotter or safeties set.'),
    (g, 'Safety Bar Squat 1RM', 'lb', 'higher', 'Safety Bar Squat', 1, 'Same as the back squat test. Safeties set just below depth.'),
    (g, 'Barbell Bench Press 1RM', 'lb', 'higher', 'Barbell Bench Press', 2, 'Touch the chest, no bounce. Only test with a spotter.'),
    (g, 'Deadlift 1RM', 'lb', 'higher', 'Deadlift', 3, 'Conventional or sumo, but test the same way every time. Stop when form breaks.'),
    (g, 'Trap Bar Deadlift 1RM', 'lb', 'higher', 'Trap Bar Deadlift', 4, 'High or low handles, same every time.'),
    (g, 'Overhead Press 1RM', 'lb', 'higher', 'Overhead Press', 5, 'Strict, no leg drive.'),
    (g, 'Weighted Pull-Up 1RM', 'lb', 'higher', null, 6, 'Log the added weight only. Dead hang to chin over bar.'),
    (g, 'Strict Pull-Up Max', 'reps', 'higher', null, 7, 'Dead hang, chin over bar, no kipping. One set to failure.'),
    (g, 'Push-Up Max', 'reps', 'higher', null, 8, 'Chest to a fist-height target, body straight. One set to failure.');

  insert into metric_groups (name, position) values ('Gas Tank', 1) returning id into g;
  insert into metric_tests (group_id, name, unit, better, position, description) values
    (g, '2k Row', 'time', 'lower', 0, 'Damper 5-6. All out for 2,000m. Log the finish time.'),
    (g, '500m Row', 'time', 'lower', 1, 'Damper 6-7. All out. Log the finish time.'),
    (g, '60 sec Air Bike', 'cal', 'higher', 2, 'All out for 60 seconds. Log calories.'),
    (g, '10 min Air Bike', 'cal', 'higher', 3, 'Best sustained pace for 10 minutes. Log calories.'),
    (g, 'Resting Heart Rate', 'bpm', 'lower', 4, 'First thing in the morning, before getting up. Average of 3 mornings is best.'),
    (g, '1 min Heart Rate Recovery', 'bpm', 'higher', 5, 'Right after the 10 min bike test, note your heart rate, sit for 60 seconds, note it again. Log the drop.');

  insert into metric_groups (name, position) values ('Power', 2) returning id into g;
  insert into metric_tests (group_id, name, unit, better, position, description) values
    (g, 'Vertical Jump', 'in', 'higher', 0, 'Best of 3, full reset between jumps.'),
    (g, 'Broad Jump', 'in', 'higher', 1, 'Two-foot takeoff, stick the landing. Measure to the back heel. Best of 3.'),
    (g, '10 yd Sprint', 'sec', 'lower', 2, 'Three-point or split stance start. Best of 3, full rest between.'),
    (g, 'Med Ball Scoop Toss', 'ft', 'higher', 3, 'Same ball every time. Best of 3 each side, log the better side.');

  insert into metric_groups (name, position) values ('Bulletproof', 3) returning id into g;
  insert into metric_tests (group_id, name, unit, better, position, description) values
    (g, 'Side Plank Left', 'sec', 'higher', 0, 'Elbow under shoulder, hips stacked. Stop when the hips drop.'),
    (g, 'Side Plank Right', 'sec', 'higher', 1, 'Elbow under shoulder, hips stacked. Stop when the hips drop.'),
    (g, 'Copenhagen Plank Left', 'sec', 'higher', 2, 'Long lever (ankle on the bench) if you can, otherwise short lever. Test the same way every time.'),
    (g, 'Copenhagen Plank Right', 'sec', 'higher', 3, 'Long lever (ankle on the bench) if you can, otherwise short lever. Test the same way every time.'),
    (g, 'Sorensen Hold', 'sec', 'higher', 4, 'Hips on the edge of a bench or GHD, body straight, arms crossed. Stop when you drop below level.'),
    (g, 'Dead Hang', 'sec', 'higher', 5, 'Overhand grip, arms straight. Stop when you let go.');

  -- carry existing maxes in as each client's first result, dated when they were set
  insert into metric_results (client_id, test_id, value, tested_on, note, logged_by)
  select m.client_id, t.id, m.max_weight, coalesce(m.updated_at::date, current_date), 'From your saved maxes', null
  from client_maxes m
  join metric_tests t on t.max_lift is not null and lower(btrim(t.max_lift)) = lower(btrim(m.lift_name));

  insert into app_migrations (name) values ('update200_metric_seed');
end $seed$;
