-- ===== TRAINING AVAILABILITY ON THE CLIENT (Update 196) =====
-- Safe to re-run. When a client can train (AM / PM per weekday) belongs to the
-- client, not to a program, so it can be set before any program exists and
-- used to build one. Format: {"1":"am","3":"both","6":"pm"} (1 = Monday).
-- Copies over anything already set on their program assignment.
alter table profiles add column if not exists train_times jsonb;
update profiles p set train_times = a.train_times
  from program_assignments a
  where a.client_id = p.id and p.train_times is null and a.train_times is not null;
