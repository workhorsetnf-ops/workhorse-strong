-- ===== FORM CHECKS INSIDE THE WORKOUT LOGGER (Update 215) =====
-- Run once in the Supabase SQL Editor BEFORE merging. Safe to re-run.
--
-- Clients film a set from the exercise they're logging, so each clip carries
-- which exercise, which set and which day it was. The weight / reps / RIR are
-- read live from the set they logged; the copies here are the fallback if that
-- set or exercise is later removed.
--
-- program_exercises.film_request   coach ticked "Film this" in the builder

alter table form_checks add column if not exists exercise_id uuid references program_exercises(id) on delete set null;
alter table form_checks add column if not exists exercise_name text;
alter table form_checks add column if not exists set_number int;
alter table form_checks add column if not exists logged_date date;
alter table form_checks add column if not exists weight numeric;
alter table form_checks add column if not exists reps numeric;
alter table form_checks add column if not exists rir numeric;
create index if not exists form_checks_client_created_idx on form_checks (client_id, created_at desc);
create index if not exists form_checks_exercise_idx on form_checks (exercise_id);

alter table program_exercises add column if not exists film_request boolean not null default false;

-- 100 MB per clip: a 30-second phone video fits, a long 4K one is refused
update storage.buckets set file_size_limit = 104857600 where id = 'form-checks';
