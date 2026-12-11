-- ===== DRAWN SIGNATURES + COACH COUNTERSIGNATURE (Update 215) =====
-- Run once in the Supabase SQL Editor BEFORE merging. Safe to re-run.
--
-- contracts          + the client's drawn signature (small PNG) next to their typed name
--                    + your countersignature: name, drawn signature, time
-- contract_signer    one row: your name, your saved drawn signature,
--                    and whether to countersign automatically the moment a client signs
-- sign_contract()    now also takes the drawn signature
-- countersign_contracts()  countersign signed contracts with your saved signature (head coach only)
-- contracts_guard    once signed, a contract's text and signature can't be changed by anyone;
--                    a countersignature can be added once and then is locked too

create or replace function public.is_signature_png(s text)
returns boolean language sql immutable as $fn$
  select s is not null and length(s) between 31 and 200000 and s ~ '^data:image/png;base64,[A-Za-z0-9+/]+={0,2}$';
$fn$;

alter table contracts add column if not exists signature_image text;
alter table contracts add column if not exists countersigned_at timestamptz;
alter table contracts add column if not exists countersign_name text;
alter table contracts add column if not exists countersign_image text;
alter table contracts drop constraint if exists contracts_signature_image_png;
alter table contracts add constraint contracts_signature_image_png check (signature_image is null or is_signature_png(signature_image));
alter table contracts drop constraint if exists contracts_countersign_image_png;
alter table contracts add constraint contracts_countersign_image_png check (countersign_image is null or is_signature_png(countersign_image));

create table if not exists contract_signer (
  id int primary key default 1 check (id = 1),
  full_name text not null default '',
  image text check (image is null or is_signature_png(image)),
  auto_countersign boolean not null default true,
  updated_at timestamptz default now()
);
insert into contract_signer (id) values (1) on conflict (id) do nothing;
alter table contract_signer enable row level security;
drop policy if exists "team reads contract signer" on contract_signer;
create policy "team reads contract signer" on contract_signer for select using (is_coach());
drop policy if exists "head coach edits contract signer" on contract_signer;
create policy "head coach edits contract signer" on contract_signer for update using (is_head_coach()) with check (is_head_coach());
grant select, update on contract_signer to authenticated;

-- ---- locked once signed ----------------------------------------------------
create or replace function public.contracts_guard()
returns trigger language plpgsql as $fn$
begin
  if old.status = 'signed' and (new.body, new.title, new.status, new.client_id, new.signature_name, new.signed_at, new.signature_image)
     is distinct from (old.body, old.title, old.status, old.client_id, old.signature_name, old.signed_at, old.signature_image) then
    raise exception 'This contract is signed and can''t be changed.';
  end if;
  if old.countersigned_at is not null and (new.countersigned_at, new.countersign_name, new.countersign_image)
     is distinct from (old.countersigned_at, old.countersign_name, old.countersign_image) then
    raise exception 'This contract is already countersigned.';
  end if;
  if new.countersigned_at is not null and old.countersigned_at is null and new.status <> 'signed' then
    raise exception 'The client has to sign before you countersign.';
  end if;
  return new;
end $fn$;
drop trigger if exists contracts_guard on contracts;
create trigger contracts_guard before update on contracts for each row execute function public.contracts_guard();

-- ---- client signs ------------------------------------------------------------
-- The old two-argument version is replaced (not overloaded) so the app has exactly one to call.
-- The drawn signature is optional here so a phone still on the old screen during the deploy
-- can finish signing; the new screens won't let anyone sign without drawing.
drop function if exists public.sign_contract(uuid, text);
create or replace function public.sign_contract(target_contract_id uuid, signer_name text, signer_image text default null)
returns void language plpgsql security definer set search_path = public as $fn$
declare
  c record;
  s record;
  auto boolean;
begin
  select * into c from contracts where id = target_contract_id;
  if c is null then raise exception 'Contract not found.'; end if;
  if c.client_id <> auth.uid() then raise exception 'Not your contract.'; end if;
  if c.status = 'signed' then raise exception 'This is already signed.'; end if;
  if c.status = 'void' then raise exception 'This contract was voided.'; end if;
  if signer_name is null or trim(signer_name) = '' then raise exception 'Type your full name to sign.'; end if;
  if signer_image is not null and not is_signature_png(signer_image) then raise exception 'That signature didn''t save properly. Clear it and sign again.'; end if;

  select * into s from contract_signer where id = 1;
  auto := s is not null and s.auto_countersign and is_signature_png(s.image) and trim(s.full_name) <> '';

  update contracts set
    status = 'signed', signed_at = now(), signature_name = trim(signer_name), signature_image = signer_image,
    countersigned_at  = case when auto then now() else countersigned_at end,
    countersign_name  = case when auto then trim(s.full_name) else countersign_name end,
    countersign_image = case when auto then s.image else countersign_image end
  where id = target_contract_id;
end $fn$;
revoke all on function public.sign_contract(uuid, text, text) from public;
grant execute on function public.sign_contract(uuid, text, text) to authenticated;

-- ---- you countersign ---------------------------------------------------------
-- Uses your saved signature. Skips anything not signed yet or already countersigned.
-- Returns how many it countersigned.
create or replace function public.countersign_contracts(target_ids uuid[])
returns int language plpgsql security definer set search_path = public as $fn$
declare
  s record;
  n int;
begin
  if not is_head_coach() then raise exception 'Only the head coach can countersign.' using errcode = '42501'; end if;
  select * into s from contract_signer where id = 1;
  if s is null or not is_signature_png(s.image) or trim(s.full_name) = '' then
    raise exception 'Save your signature first (Contracts → Your signature).';
  end if;
  update contracts set countersigned_at = now(), countersign_name = trim(s.full_name), countersign_image = s.image
  where id = any(target_ids) and status = 'signed' and countersigned_at is null;
  get diagnostics n = row_count;
  return n;
end $fn$;
revoke all on function public.countersign_contracts(uuid[]) from public;
grant execute on function public.countersign_contracts(uuid[]) to authenticated;

notify pgrst, 'reload schema';
