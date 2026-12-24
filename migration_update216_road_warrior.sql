-- ===== ROAD WARRIOR MODE (Update 216) =====
-- Run once in the Supabase SQL Editor BEFORE merging. Safe to re-run.
-- Lets a workout be saved as done in a hotel gym ('road') or with no gym ('room').
alter table session_gyms drop constraint if exists session_gyms_gym_check;
alter table session_gyms add constraint session_gyms_gym_check check (gym in ('main', 'alt', 'road', 'room'));
