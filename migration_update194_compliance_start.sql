-- ===== COMPLIANCE RESTART (Update 194) =====
-- Safe to re-run. The first day each client's compliance counts from;
-- anything earlier is ignored instead of scored as missed. Everyone on the
-- roster starts fresh on Dec 1, 2026. Only the coach can change it (the
-- client profile guard only lets clients edit their own short list of fields).
alter table profiles add column if not exists compliance_start date;
update profiles set compliance_start = date '2026-12-01'
  where role = 'client' and compliance_start is null;
