-- ===== COMPLIANCE RESET TO DEC 1 (Update 205) =====
-- Safe to re-run. Every current client's compliance counts from Dec 1, 2026,
-- overwriting any earlier date. Change one client later in Clients > Edit.
alter table profiles add column if not exists compliance_start date;
update profiles set compliance_start = date '2026-12-01' where role = 'client';
