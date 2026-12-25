-- Update 224: calls booked in Workhorse HQ show up in Strong
-- Run once in the WORKHORSE STRONG Supabase SQL Editor before merging. Safe to re-run.

alter table bookings add column if not exists hq_booking_id uuid;            -- the call's id in HQ (null = booked in Strong)
alter table bookings add column if not exists hq_title text;                 -- "Coaching Call"
alter table bookings add column if not exists hq_manage_url text;            -- HQ's reschedule/cancel page for this call
create unique index if not exists bookings_hq_booking_idx on bookings (hq_booking_id);

-- HQ has its own double-booking guard, so an HQ call is never refused here. Calls booked in Strong still can't overlap each other.
alter table bookings drop constraint if exists bookings_no_overlap;
alter table bookings add constraint bookings_no_overlap
  exclude using gist (tstzrange(starts_at, ends_at) with &&)
  where (status = 'booked' and hq_booking_id is null);

create or replace function public.booking_guard()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  -- the server (HQ sync) may move and cancel calls
  if coalesce(auth.role(), '') = 'service_role' then
    return new;
  end if;
  -- an HQ call is only moved or cancelled in HQ, so the calendar and Meet link stay right
  if old.hq_booking_id is not null and (
       new.starts_at is distinct from old.starts_at or new.ends_at is distinct from old.ends_at
       or new.hq_booking_id is distinct from old.hq_booking_id
       or (new.status = 'cancelled' and old.status <> 'cancelled')) then
    raise exception 'This call was booked in Workhorse HQ. Use its Reschedule or cancel link instead.';
  end if;
  if public.is_coach() then
    return new;
  end if;
  -- Non-coach: the only permitted transition is booked -> cancelled.
  if new.starts_at is distinct from old.starts_at
     or new.ends_at is distinct from old.ends_at
     or new.client_id is distinct from old.client_id
     or new.coach_note is distinct from old.coach_note
     or (new.status is distinct from old.status and new.status <> 'cancelled') then
    raise exception 'You can cancel this call, but not change it. Book a new time instead.';
  end if;
  if new.status = 'cancelled' and old.status <> 'cancelled' then
    new.cancelled_by := 'client';
    new.cancelled_at := now();
  end if;
  return new;
end $fn$;

-- The client app's "Book a Call" button opens HQ's coaching call page
update client_hub set booking_url = 'https://workhorse-hq.vercel.app/book/coaching-call', updated_at = now() where id = 1;
