-- ===== CLIENT WORKSPACE (Update 195) =====
-- Safe to re-run. Backs the CoachRx-style client page:
--   consultation_templates  reusable question lists (two starters seeded)
--   consultations           one per call, client-facing notes; the client
--                           sees the ones marked shared, nobody else's
--   coach_notes             private notes, coach + assistants only
--   profiles.goals          the goal checklist (the free-text goal stays)

create table if not exists consultation_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  body text not null default '',
  position int not null default 0,
  created_at timestamptz default now()
);
alter table consultation_templates enable row level security;
drop policy if exists "coach manages consultation templates" on consultation_templates;
create policy "coach manages consultation templates" on consultation_templates for all using (is_coach()) with check (is_coach());

create table if not exists consultations (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  consult_date date not null default current_date,
  template_name text not null default '',
  notes text not null default '',
  shared boolean not null default true,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists consultations_client_idx on consultations (client_id, consult_date desc);
alter table consultations enable row level security;
drop policy if exists "coach manages consultations" on consultations;
create policy "coach manages consultations" on consultations for all using (is_coach()) with check (is_coach());
drop policy if exists "client reads own shared consultations" on consultations;
create policy "client reads own shared consultations" on consultations for select using (client_id = auth.uid() and shared);

create table if not exists coach_notes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  body text not null,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index if not exists coach_notes_client_idx on coach_notes (client_id, created_at desc);
alter table coach_notes enable row level security;
drop policy if exists "coach manages coach notes" on coach_notes;
create policy "coach manages coach notes" on coach_notes for all using (is_coach()) with check (is_coach());

alter table profiles add column if not exists goals text[] not null default '{}';

-- two starter templates, only if there are none yet
insert into consultation_templates (name, body, position)
select * from (values
  ('Initial Consultation', E'Background\n- What\'s your wrestling schedule like right now (shows, travel, training)?\n- What training have you done before? What worked, what didn\'t?\n- Any injuries or anything that hurts right now?\n\nTraining\n- What kind of training do you actually enjoy?\n- What do you dread about the gym?\n- What equipment can you get to at home and on the road?\n\nDaily life\n- Walk me through a normal day, wake-up to bed.\n- How\'s your energy through the day?\n- How\'s your sleep?\n- How are your stress levels?\n- How often do you move outside of training?\n\nNutrition\n- What does a normal day of eating look like? On the road?\n- Who cooks? How often do you eat out?\n\nGoals\n- What are you after, and by when (TV, a big match, a date)?\n- Why does that matter to you?\n- What can I do to help you get there?', 0),
  ('Monthly Consultation', E'Training\n- How was your training this month? Anything feel off?\n- Any pain or injuries to know about?\n\nRecovery & lifestyle\n- How was your sleep this month?\n- How was your energy?\n- How was your nutrition, home and on the road?\n\nBig picture\n- Do you feel like you\'re moving toward your goal? If not, why?\n- What were your wins this month? Your losses?\n- What can I do to help you this month?', 1)
) as t(name, body, position)
where not exists (select 1 from consultation_templates);
