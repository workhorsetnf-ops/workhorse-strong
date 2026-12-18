-- ===== CHECK-IN REMINDERS + ADHERENCE TOUCHPOINTS (Update 211) =====
-- Run once in the Supabase SQL Editor BEFORE merging. Safe to re-run.
--
-- Two new auto-message triggers for 1:1 clients (never group members):
--   checkin_reminder  on their check-in day (Friday if none is set)
--   touchpoint        "how's it going?" every 7 / 3 / 2 days by last week's
--                     Scorecard (75+ / 50-74 / under 50)
-- They follow the master on/off switch on the Auto messages page and can be
-- unticked there like any other trigger.

-- let templates use the new trigger names
alter table auto_message_templates drop constraint if exists auto_message_templates_trigger_check;
alter table auto_message_templates add constraint auto_message_templates_trigger_check
  check (trigger in ('checkin', 'missed', 'lifestyle', 'streak', 'perfect_week', 'checkin_reminder', 'touchpoint'));

-- starter messages for the new triggers, only if there are none yet
insert into auto_message_templates (trigger, rung, body, position)
select v.trigger, v.rung, v.body, v.position from (values
  ('checkin_reminder', 1, 'Yo {name}, check-in day today. Get it in when you can so I can go through your week and get you feedback 💪', 100),
  ('checkin_reminder', 1, '{name}, quick reminder your check-in''s due today. Numbers, photos, how the week felt. Send it over and I''ll take a look.', 101),
  ('touchpoint', 1, 'Yo {name}, just checking in. How''s everything going this week? Anything you''re struggling with, let me know 👊', 102),
  ('touchpoint', 1, '{name}, how are you feeling with training and food right now? Anything getting in the way, tell me and we''ll sort it.', 103),
  ('touchpoint', 1, 'Yo {name}, how''s the week treating you? Anything I can help with or adjust, just reply here.', 104)
) v(trigger, rung, body, position)
where not exists (select 1 from auto_message_templates t where t.trigger = v.trigger);
