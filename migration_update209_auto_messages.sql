-- ===== AUTOMATED CLIENT MESSAGES (Update 209) =====
-- Run once in the Supabase SQL Editor BEFORE merging. Safe to re-run.
--
-- auto_message_settings   one row: master on/off (starts OFF) + which triggers run
-- auto_message_templates  the messages, several per trigger/rung, rotated
-- auto_message_log        everything sent (and rung-3 tasks): stops repeats,
--                         drives the ladder, and shows what worked

create table if not exists auto_message_settings (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default false,
  triggers jsonb not null default '{"checkin": true, "missed": true, "lifestyle": true, "streak": true, "perfect_week": true}',
  updated_at timestamptz default now()
);
insert into auto_message_settings (id) values (1) on conflict (id) do nothing;
alter table auto_message_settings enable row level security;
drop policy if exists "coach manages auto message settings" on auto_message_settings;
create policy "coach manages auto message settings" on auto_message_settings for all using (is_coach()) with check (is_coach());
grant select, insert, update on auto_message_settings to authenticated;

create table if not exists auto_message_templates (
  id uuid primary key default gen_random_uuid(),
  trigger text not null check (trigger in ('checkin', 'missed', 'lifestyle', 'streak', 'perfect_week')),
  rung int not null default 1 check (rung in (1, 2)),
  body text not null check (length(trim(body)) > 0),
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz default now()
);
alter table auto_message_templates enable row level security;
drop policy if exists "coach manages auto message templates" on auto_message_templates;
create policy "coach manages auto message templates" on auto_message_templates for all using (is_coach()) with check (is_coach());
grant select, insert, update, delete on auto_message_templates to authenticated;

-- starter messages, only the first time
insert into auto_message_templates (trigger, rung, body, position)
select * from (values
  ('checkin', 1, 'Yo {name}, your check-in''s {days} late. Knock it out today so I can go through your week and keep things moving 💪', 0),
  ('checkin', 1, 'Yo {name}, still waiting on your check-in. Takes a few minutes, get it in today and I''ll get you feedback.', 1),
  ('checkin', 2, 'Yo {name}, your check-in''s {days} late now. All good? If something''s going on, just tell me and we''ll figure it out. No judgment, I just need to know where you''re at.', 2),
  ('checkin', 2, '{name}, haven''t heard from you on your check-in. What''s going on? Even a quick reply here helps me adjust your plan.', 3),
  ('missed', 1, 'Yo {name}, haven''t seen a workout logged in a few days. Today''s session is ready in the app, let''s get after it 💪', 4),
  ('missed', 1, 'Yo {name}, you''ve missed a couple sessions. No big deal, just get the next one in today and we''re back on track.', 5),
  ('missed', 2, '{name}, what''s getting in the way of training right now? Schedule, energy, travel? Tell me and I''ll adjust the plan so it actually fits your life.', 6),
  ('missed', 2, 'Yo {name}, it''s been {days} sessions. Not giving you shit, I just want to know what''s up so we can fix it. Reply here.', 7),
  ('lifestyle', 1, 'Yo {name}, nothing''s been logged in {days} days. Throw your food and weight in today so I can see what''s going on 👊', 8),
  ('lifestyle', 1, 'Yo {name}, quick reminder to log today. Food, weight, steps, whatever you got. Can''t coach what I can''t see.', 9),
  ('lifestyle', 2, '{name}, it''s been {days} days without anything logged. What''s going on? If tracking is a pain right now, tell me and we''ll make it simpler.', 10),
  ('lifestyle', 2, 'Yo {name}, checking in. Haven''t seen any logs in a bit. Everything good? Reply here and let''s get you back rolling.', 11),
  ('streak', 1, 'Yo {name}, {streak} days logged in a row. That''s fucking dope, keep it rolling 🔥', 12),
  ('streak', 1, '{name}! {streak} straight days of logging. This is exactly what gets results. Proud of you 💪', 13),
  ('perfect_week', 1, 'Yo {name}, every single workout done last week. As per usual you were on point. Let''s run it back 💪', 14),
  ('perfect_week', 1, '{name}, perfect week of training. That''s how it''s done, dope work 🔥', 15)
) v(trigger, rung, body, position)
where not exists (select 1 from auto_message_templates);

create table if not exists auto_message_log (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  trigger text not null,
  rung int not null,
  ref text,
  body text,
  message_id uuid references messages(id) on delete set null,
  task_id uuid references coach_tasks(id) on delete set null,
  sent_on date not null default current_date,
  created_at timestamptz default now()
);
create index if not exists auto_message_log_client_idx on auto_message_log (client_id, sent_on desc);
alter table auto_message_log enable row level security;
drop policy if exists "coach reads auto message log" on auto_message_log;
create policy "coach reads auto message log" on auto_message_log for select using (is_coach());
grant select on auto_message_log to authenticated;
