-- ===== CLIENT CHECK-IN EDITS (Update 199) =====
-- Safe to re-run. A client can fix their own check-in (answers, notes, weight,
-- waist, photos) until the coach replies; after that it's locked so the reply
-- always matches what they sent. Clients can never touch the coach's side
-- (feedback, status, coach notes, AI summary). edited_at marks a check-in the
-- client changed after sending it, so the coach knows.
alter table checkins add column if not exists edited_at timestamptz;

create or replace function public.guard_client_checkin_update()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  editable text[] := array['form_responses','notes','weight','waist','photos','photo_urls','photo_note'];
  answers  text[] := array['form_responses','notes','weight','waist','photos','photo_urls'];
  changed boolean;
begin
  if auth.uid() is null or is_coach() then return new; end if;
  -- everything outside the client's own fields stays exactly as it was
  new := jsonb_populate_record(new, to_jsonb(old) - editable);
  changed := (to_jsonb(new) - (select array_agg(k) from jsonb_object_keys(to_jsonb(new)) k where k <> all(answers)))
             is distinct from
             (to_jsonb(old) - (select array_agg(k) from jsonb_object_keys(to_jsonb(old)) k where k <> all(answers)));
  if changed then
    if coalesce(btrim(old.coach_feedback), '') <> '' or coalesce(old.status, 'pending') = 'done' then
      raise exception 'Your coach has already replied to this check-in, so it can''t be changed. Send them a message instead.';
    end if;
    new.edited_at := now();
  end if;
  return new;
end $fn$;

drop trigger if exists guard_client_checkin_update on checkins;
create trigger guard_client_checkin_update
  before update on checkins
  for each row execute function public.guard_client_checkin_update();
