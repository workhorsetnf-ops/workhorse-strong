-- ===== REST DAYS FROM THE CLIENT CALENDAR (Update 204) =====
-- Safe to re-run. "Rest day" on a client's calendar skips what's scheduled that
-- day, so it doesn't count as missed. It's stored as a session move that's
-- marked skipped; Undo deletes it. A client moving that session clears it.
alter table session_moves add column if not exists skipped boolean not null default false;
