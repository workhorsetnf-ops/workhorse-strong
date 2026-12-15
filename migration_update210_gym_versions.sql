-- ===== GYM VERSIONS (Update 210) =====
-- Run once in the Supabase SQL Editor BEFORE merging. Safe to re-run.
--
-- A client who trains at two places (e.g. the Performance Center and a home
-- gym) gets a second version of each exercise. When they open a workout they
-- tap which gym they're at, and every exercise with a home version shows that
-- one instead. Sets, reps, RIR and the week-by-week progression are the SAME
-- as the main exercise: only the exercise itself changes.
--
-- programs.main_gym_label / alt_gym_label   names on the client's toggle
--                                           (blank = "Main gym" / "Home gym")
-- program_exercises.alt_name                the exercise at the second gym
--                                           (blank = same exercise at both)
-- program_exercises.alt_library_id          its library row, for video + icon
-- program_exercises.alt_notes               cue for the home version (optional)
-- session_gyms                              which gym the client picked for a
--                                           workout on a date

alter table programs add column if not exists main_gym_label text;
alter table programs add column if not exists alt_gym_label text;

alter table program_exercises add column if not exists alt_name text not null default '';
alter table program_exercises add column if not exists alt_library_id uuid references exercise_library(id) on delete set null;
alter table program_exercises add column if not exists alt_notes text not null default '';

create table if not exists session_gyms (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  day_id uuid not null references program_days(id) on delete cascade,
  session_date date not null,
  gym text not null default 'main' check (gym in ('main', 'alt')),
  updated_at timestamptz not null default now(),
  unique (client_id, day_id, session_date)
);
create index if not exists session_gyms_client_idx on session_gyms (client_id, updated_at desc);
alter table session_gyms enable row level security;
drop policy if exists "client manages own session gyms" on session_gyms;
drop policy if exists "coach reads session gyms" on session_gyms;
create policy "client manages own session gyms" on session_gyms for all using (client_id = auth.uid()) with check (client_id = auth.uid());
create policy "coach reads session gyms" on session_gyms for select using (is_coach());
grant select, insert, update, delete on session_gyms to authenticated;
