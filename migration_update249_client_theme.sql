-- ===== CLIENT APP COLORS (Update 249) =====
-- Run once in the Supabase SQL Editor BEFORE merging. Safe to re-run.
-- Remembers the app color each client picks. Clients can only change their own,
-- and only to a color on this list (same list as src/lib/themes.js).
alter table profiles add column if not exists theme text;

create or replace function public.set_my_theme(p_theme text)
returns void language plpgsql security definer set search_path = public as $fn$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if p_theme is null or not (p_theme = any (array['orange','gold','green','teal','blue','purple','pink','silver'])) then
    raise exception 'That color is not available.' using errcode = '22023';
  end if;
  -- the profile guard keeps every other field locked; this opens it for this
  -- one update to this one row (same switch Update 182 uses), then closes it
  perform set_config('workhorse.self_adjust', me::text, true);
  update profiles set theme = p_theme where id = me;
  perform set_config('workhorse.self_adjust', 'off', true);
end $fn$;

revoke all on function public.set_my_theme(text) from public, anon;
grant execute on function public.set_my_theme(text) to authenticated;
