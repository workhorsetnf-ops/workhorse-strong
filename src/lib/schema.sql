-- WORKHORSE STRONG — database schema
-- Run this entire file in Supabase > SQL Editor > New query > Run

-- ===== PROFILES =====
create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'client' check (role in ('coach','client')),
  full_name text not null default '',
  email text,
  phase text default 'cut' check (phase in ('cut','build','recomp','maintain')),
  checkin_day int check (checkin_day between 0 and 6),
  checkin_frequency text not null default 'weekly' check (checkin_frequency in ('weekly', 'biweekly', 'monthly')),
  protein_g int default 0,
  carbs_g int default 0,
  fat_g int default 0,
  calories int default 0,
  target_weight numeric,
  created_at timestamptz default now()
);

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, email)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name',''), new.email);
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ===== EXERCISE LIBRARY =====
create table exercise_library (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text default '',
  metric text not null default 'reps' check (metric in ('reps','time','distance')),
  kind text not null default 'exercise' check (kind in ('exercise','conditioning')),
  description text default '',
  tracking_type text default '',
  video_url text default '',
  notes text default '',
  created_at timestamptz default now()
);

-- ===== PROGRAMS =====
create table programs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  notes text default '',
  weeks int not null default 4,
  created_at timestamptz default now()
);

create table program_blocks (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references programs(id) on delete cascade,
  name text not null default 'Block 1',
  weeks int not null default 4,
  position int not null default 0
);

create table program_days (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references programs(id) on delete cascade,
  block_id uuid references program_blocks(id) on delete cascade,
  day_label text not null,
  day_number int not null default 1 check (day_number between 1 and 7),
  track text not null default 'exercise' check (track in ('exercise','lifestyle')),
  notes text default '',
  video_note text default '',
  warmup text default '',
  warmup_video text default '',
  cooldown text default '',
  cooldown_video text default '',
  position int not null default 0
);

create table program_exercises (
  id uuid primary key default gen_random_uuid(),
  day_id uuid not null references program_days(id) on delete cascade,
  name text not null,
  sets int not null default 3,
  reps text not null default '8-12',
  rir text default '1-2',
  progression_type text not null default 'rir' check (progression_type in ('rir','rpe','percent')),
  letter text default '',
  rest text default '',
  metric text not null default 'reps' check (metric in ('reps','time','distance')),
  kind text not null default 'exercise' check (kind in ('exercise','conditioning')),
  description text default '',
  tracking_type text default '',
  video_url text default '',
  based_on_lift text default '',
  week_targets jsonb default '[]',
  icon_url text,
  notes text default '',
  position int not null default 0
);

create table program_assignments (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references programs(id) on delete cascade,
  client_id uuid not null references profiles(id) on delete cascade,
  current_week int not null default 1,
  current_block_id uuid references program_blocks(id) on delete set null,
  start_date date default current_date,
  assigned_at timestamptz default now(),
  unique (client_id)
);

create table client_maxes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  lift_name text not null,
  max_weight numeric not null,
  updated_at timestamptz default now(),
  unique (client_id, lift_name)
);

-- ===== WORKOUT LOGS =====
create table workout_logs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  exercise_id uuid references program_exercises(id) on delete set null,
  exercise_name text not null,
  set_number int not null default 1,
  weight numeric,
  reps int,
  rir int,
  result_text text,
  logged_at timestamptz default now()
);

-- ===== NUTRITION LOGS =====
create table meal_logs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  meal_name text not null,
  protein_g int default 0,
  carbs_g int default 0,
  fat_g int default 0,
  logged_on date default current_date,
  logged_at timestamptz default now()
);

-- ===== CHECK-INS =====
create table checkins (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  weight numeric,
  waist numeric,
  sleep_avg numeric,
  energy int check (energy between 1 and 10),
  hunger int check (hunger between 1 and 10),
  notes text default '',
  photo_urls text[] default '{}',
  form_responses jsonb default '[]',
  photos jsonb default '[]',
  form_name text default '',
  coach_feedback text,
  submitted_at timestamptz default now()
);

-- ===== MESSAGES =====
create table messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references profiles(id) on delete cascade,
  recipient_id uuid not null references profiles(id) on delete cascade,
  body text not null,
  msg_type text not null default 'text' check (msg_type in ('text','audio','file')),
  audio_path text,
  file_path text,
  file_name text,
  read_at timestamptz,
  created_at timestamptz default now()
);

-- ===== STORAGE (check-in photos) =====
insert into storage.buckets (id, name, public) values ('checkin-photos','checkin-photos', false);

-- ===== ROW LEVEL SECURITY =====
alter table profiles enable row level security;
alter table programs enable row level security;
alter table program_blocks enable row level security;
alter table program_days enable row level security;
alter table program_exercises enable row level security;
alter table program_assignments enable row level security;
alter table exercise_library enable row level security;
alter table client_maxes enable row level security;
alter table workout_logs enable row level security;
alter table meal_logs enable row level security;
alter table checkins enable row level security;
alter table messages enable row level security;

create or replace function public.is_coach()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'coach');
$$;

create policy "read own profile" on profiles for select using (id = auth.uid() or is_coach());
create policy "update own profile" on profiles for update using (id = auth.uid() or is_coach());
create policy "clients can see the coach profile" on profiles for select using (role = 'coach');

create policy "coach manages programs" on programs for all using (is_coach());
create policy "client reads assigned program" on programs for select using (
  exists (select 1 from program_assignments a where a.program_id = programs.id and a.client_id = auth.uid())
);
create policy "coach manages blocks" on program_blocks for all using (is_coach());
create policy "client reads assigned blocks" on program_blocks for select using (
  exists (select 1 from program_assignments a where a.program_id = program_blocks.program_id and a.client_id = auth.uid())
);
create policy "coach manages days" on program_days for all using (is_coach());
create policy "client reads assigned days" on program_days for select using (
  exists (select 1 from program_assignments a where a.program_id = program_days.program_id and a.client_id = auth.uid())
);
create policy "coach manages exercises" on program_exercises for all using (is_coach());
create policy "client reads assigned exercises" on program_exercises for select using (
  exists (
    select 1 from program_days d
    join program_assignments a on a.program_id = d.program_id
    where d.id = program_exercises.day_id and a.client_id = auth.uid()
  )
);
create policy "coach manages assignments" on program_assignments for all using (is_coach());
create policy "client reads own assignment" on program_assignments for select using (client_id = auth.uid());

create policy "coach manages library" on exercise_library for all using (is_coach());

create policy "client reads own maxes" on client_maxes for select using (client_id = auth.uid());
create policy "coach manages maxes" on client_maxes for all using (is_coach());

create policy "client manages own workout logs" on workout_logs for all using (client_id = auth.uid());
create policy "coach reads workout logs" on workout_logs for select using (is_coach());
create policy "client manages own meal logs" on meal_logs for all using (client_id = auth.uid());
create policy "coach reads meal logs" on meal_logs for select using (is_coach());

create policy "client manages own checkins" on checkins for all using (client_id = auth.uid());
create policy "coach reads checkins" on checkins for select using (is_coach());
create policy "coach updates checkins" on checkins for update using (is_coach());

create policy "read own messages" on messages for select using (sender_id = auth.uid() or recipient_id = auth.uid());
create policy "send messages" on messages for insert with check (sender_id = auth.uid());

create policy "clients upload own photos" on storage.objects for insert
  with check (bucket_id = 'checkin-photos' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "read own or coach reads photos" on storage.objects for select
  using (bucket_id = 'checkin-photos' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_coach()));

alter publication supabase_realtime add table messages;

-- ===== CONDITIONING LIBRARY =====
create table conditioning_library (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  format text default '',
  instructions text default '',
  video_url text default '',
  created_at timestamptz default now()
);
alter table conditioning_library enable row level security;
create policy "coach manages conditioning library" on conditioning_library for all using (is_coach());

insert into conditioning_library (name, format, instructions) values
  ('10 Minute AirBike', '10 min AirBike', '10 minutes max calories on AirBike'),
  ('10 second AirBike', 'For max wattage', '10 second AirBike @ 100% -rest 2 min- x3 sets *record your best max wattage'),
  ('2k Row Time Trial', '2k row time trial', '2k row for best time'),
  ('500m Time Trial', '500m row time trial', '500m row for best time'),
  ('5k Row Time Trial', '5k row time trial', '5k row for best time');

-- ===== CHECK-IN FORMS =====
create table checkin_forms (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz default now()
);
create table checkin_form_questions (
  id uuid primary key default gen_random_uuid(),
  form_id uuid not null references checkin_forms(id) on delete cascade,
  label text not null,
  qtype text not null default 'text' check (qtype in ('text','number','scale','choice')),
  options jsonb default '[]',
  position int not null default 0
);
create table checkin_form_assignments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  form_id uuid not null references checkin_forms(id) on delete cascade,
  unique (client_id)
);
alter table checkin_forms enable row level security;
alter table checkin_form_questions enable row level security;
alter table checkin_form_assignments enable row level security;
create policy "coach manages forms" on checkin_forms for all using (is_coach());
create policy "client reads assigned form" on checkin_forms for select using (
  exists (select 1 from checkin_form_assignments a where a.form_id = checkin_forms.id and a.client_id = auth.uid())
);
create policy "coach manages questions" on checkin_form_questions for all using (is_coach());
create policy "client reads assigned questions" on checkin_form_questions for select using (
  exists (select 1 from checkin_form_assignments a where a.form_id = checkin_form_questions.form_id and a.client_id = auth.uid())
);
create policy "coach manages form assignments" on checkin_form_assignments for all using (is_coach());
create policy "client reads own form assignment" on checkin_form_assignments for select using (client_id = auth.uid());

-- ===== LIFESTYLE LIBRARY =====
create table lifestyle_library (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text default '',
  tracking_type text not null default 'yesno' check (tracking_type in ('count','time','yesno','scale')),
  reminder_time text default '',
  instructions text default '',
  video_url text default '',
  created_at timestamptz default now()
);
alter table lifestyle_library enable row level security;
create policy "coach manages lifestyle library" on lifestyle_library for all using (is_coach());

-- ===== DAILY LOGS (weight/steps) =====
create table daily_logs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  log_date date not null default current_date,
  weight numeric,
  steps int,
  readiness int check (readiness between 1 and 5),
  created_at timestamptz default now(),
  unique (client_id, log_date)
);
alter table daily_logs enable row level security;
create policy "client manages own daily logs" on daily_logs for all using (client_id = auth.uid());
create policy "coach reads daily logs" on daily_logs for select using (is_coach());

-- ===== BODY MEASUREMENTS =====
create table body_measurements (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  log_date date not null default current_date,
  waist numeric, chest numeric, arms numeric, thighs numeric, hips numeric, neck numeric,
  created_at timestamptz default now(),
  unique (client_id, log_date)
);
alter table body_measurements enable row level security;
create policy "client manages own measurements" on body_measurements for all using (client_id = auth.uid());
create policy "coach reads measurements" on body_measurements for select using (is_coach());

-- ===== RESOURCE LIBRARY =====
create table resources (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  category text default '',
  description text default '',
  file_path text not null,
  created_at timestamptz default now()
);
alter table resources enable row level security;
create policy "coach manages resources" on resources for all using (is_coach());
create policy "clients read resources" on resources for select using (
  exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'client')
);
create policy "coach uploads resource files" on storage.objects for insert
  with check (bucket_id = 'resources' and public.is_coach());
create policy "anyone signed in reads resource files" on storage.objects for select
  using (bucket_id = 'resources' and auth.role() = 'authenticated');

-- ===== YEARLY PHASE ROADMAP =====
create table client_phases (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  name text not null,
  phase_type text not null default 'build' check (phase_type in ('cut','build','recomp','maintain','peak')),
  start_date date not null,
  end_date date not null,
  protein_g int, carbs_g int, fat_g int, calories int,
  notes text default '',
  position int not null default 0,
  created_at timestamptz default now()
);
alter table client_phases enable row level security;
create policy "coach manages phases" on client_phases for all using (is_coach());
create policy "client reads own phases" on client_phases for select using (client_id = auth.uid());

-- ===== COMMUNITY =====
create table community_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references profiles(id) on delete cascade,
  body text not null,
  created_at timestamptz default now()
);
create table community_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references community_posts(id) on delete cascade,
  author_id uuid not null references profiles(id) on delete cascade,
  body text not null,
  created_at timestamptz default now()
);
create table community_likes (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references community_posts(id) on delete cascade,
  author_id uuid not null references profiles(id) on delete cascade,
  unique (post_id, author_id)
);
alter table community_posts enable row level security;
alter table community_comments enable row level security;
alter table community_likes enable row level security;
create policy "everyone signed in reads posts" on community_posts for select using (auth.role() = 'authenticated');
create policy "everyone signed in creates own posts" on community_posts for insert with check (author_id = auth.uid());
create policy "author or coach deletes posts" on community_posts for delete using (author_id = auth.uid() or is_coach());
create policy "everyone signed in reads comments" on community_comments for select using (auth.role() = 'authenticated');
create policy "everyone signed in creates own comments" on community_comments for insert with check (author_id = auth.uid());
create policy "author or coach deletes comments" on community_comments for delete using (author_id = auth.uid() or is_coach());
create policy "everyone signed in reads likes" on community_likes for select using (auth.role() = 'authenticated');
create policy "everyone signed in manages own likes" on community_likes for insert with check (author_id = auth.uid());
create policy "everyone signed in removes own likes" on community_likes for delete using (author_id = auth.uid());
alter publication supabase_realtime add table community_posts;
alter publication supabase_realtime add table community_comments;

-- ===== HEALTH POINTS (client_ratings) =====
create table client_ratings (
  client_id uuid primary key references profiles(id) on delete cascade,
  retention text check (retention in ('red','yellow','green')),
  mindset text check (mindset in ('red','yellow','green')),
  notes text default '',
  updated_at timestamptz default now()
);
alter table client_ratings enable row level security;
create policy "coach manages ratings" on client_ratings for all using (is_coach());

-- ===== MESSAGE TEMPLATES =====
create table message_templates (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  body text not null,
  created_at timestamptz default now()
);
alter table message_templates enable row level security;
create policy "coach manages templates" on message_templates for all using (is_coach());

-- ===== EXERCISE COMMENT HISTORY =====
create table exercise_comments (
  id uuid primary key default gen_random_uuid(),
  exercise_id uuid not null references program_exercises(id) on delete cascade,
  author_id uuid not null references profiles(id) on delete cascade,
  body text not null,
  created_at timestamptz default now()
);
alter table exercise_comments enable row level security;
create policy "coach manages exercise comments" on exercise_comments for all using (is_coach());
create policy "client reads own exercise comments" on exercise_comments for select using (
  exists (
    select 1 from program_exercises ex
    join program_days d on d.id = ex.day_id
    join program_assignments a on a.program_id = d.program_id
    where ex.id = exercise_comments.exercise_id and a.client_id = auth.uid()
  )
);
create policy "client writes own exercise comments" on exercise_comments for insert with check (
  author_id = auth.uid() and exists (
    select 1 from program_exercises ex
    join program_days d on d.id = ex.day_id
    join program_assignments a on a.program_id = d.program_id
    where ex.id = exercise_comments.exercise_id and a.client_id = auth.uid()
  )
);

-- ===== EXERCISE FLAGS (injury/pain) =====
create table exercise_flags (
  id uuid primary key default gen_random_uuid(),
  exercise_id uuid not null references program_exercises(id) on delete cascade,
  client_id uuid not null references profiles(id) on delete cascade,
  note text default '',
  resolved boolean not null default false,
  created_at timestamptz default now()
);
alter table exercise_flags enable row level security;
create policy "coach manages flags" on exercise_flags for all using (is_coach());
create policy "client manages own flags" on exercise_flags for all using (client_id = auth.uid());

-- ===== FAQ LIBRARY =====
create table faq_items (
  id uuid primary key default gen_random_uuid(),
  question text not null,
  answer text not null,
  category text default '',
  position int not null default 0,
  created_at timestamptz default now()
);
alter table faq_items enable row level security;
create policy "coach manages faq" on faq_items for all using (is_coach());
create policy "clients read faq" on faq_items for select using (
  exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'client')
);

-- ===== TESTIMONIALS =====
create table testimonials (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  body text not null,
  milestone_label text default '',
  created_at timestamptz default now()
);
alter table testimonials enable row level security;
create policy "coach reads testimonials" on testimonials for select using (is_coach());
create policy "client submits own testimonial" on testimonials for insert with check (client_id = auth.uid());
create policy "client reads own testimonials" on testimonials for select using (client_id = auth.uid());

create table milestone_prompts_shown (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  milestone_key text not null,
  shown_at timestamptz default now(),
  unique (client_id, milestone_key)
);
alter table milestone_prompts_shown enable row level security;
create policy "client manages own milestone flags" on milestone_prompts_shown for all using (client_id = auth.uid());

-- ===== CLIENT HUB (single markdown doc) =====
create table client_hub (
  id int primary key default 1,
  title text not null default 'Client Hub',
  subtitle text default '',
  content_md text default '',
  banner_url text,
  booking_url text,
  updated_at timestamptz default now(),
  constraint single_row check (id = 1)
);
insert into client_hub (id, title, subtitle, content_md) values (
  1, 'Client Hub', 'Everything you''ll ask in your first 30 days lives here.',
  '## Welcome\n\nThis is your reference doc — read this before you DM me for something that might already be answered here.'
);
alter table client_hub enable row level security;
create policy "coach manages hub" on client_hub for all using (is_coach());
create policy "clients read hub" on client_hub for select using (
  exists (select 1 from profiles p where p.id = auth.uid() and p.role = 'client')
);

-- ===== MESSAGE FILE ATTACHMENTS =====
insert into storage.buckets (id, name, public) values ('message-files', 'message-files', false);
create policy "send own message files" on storage.objects for insert
  with check (bucket_id = 'message-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "read message files if authenticated" on storage.objects for select
  using (bucket_id = 'message-files' and auth.role() = 'authenticated');

-- ===== EXERCISE ICONS =====
insert into storage.buckets (id, name, public) values ('exercise-icons', 'exercise-icons', true);
create policy "coach uploads exercise icons" on storage.objects for insert
  with check (bucket_id = 'exercise-icons' and public.is_coach());
create policy "anyone reads exercise icons" on storage.objects for select
  using (bucket_id = 'exercise-icons');

-- ===== COACH DAILY TASKS =====
create table coach_tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  recurring boolean not null default false,
  due_date date,
  created_at timestamptz default now()
);
create table coach_task_completions (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references coach_tasks(id) on delete cascade,
  completed_date date not null default current_date,
  unique (task_id, completed_date)
);
alter table coach_tasks enable row level security;
alter table coach_task_completions enable row level security;
create policy "coach manages tasks" on coach_tasks for all using (is_coach());
create policy "coach manages task completions" on coach_task_completions for all using (is_coach());

-- ===== PIPELINE / CRM (Update 73) =====
create table lead_stages (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  position int not null default 0,
  is_won boolean not null default false,
  is_lost boolean not null default false,
  created_at timestamptz default now()
);
insert into lead_stages (name, position, is_won, is_lost) values
  ('New Lead', 1, false, false), ('Contacted', 2, false, false),
  ('Qualified', 3, false, false), ('Call Booked', 4, false, false),
  ('Call Completed', 5, false, false), ('Offer Made', 6, false, false),
  ('Won', 7, true, false), ('Lost', 8, false, true);

create table leads (
  id uuid primary key default gen_random_uuid(),
  full_name text not null default '',
  email text,
  phone text,
  handle text,
  source text default '',
  stage_id uuid references lead_stages(id) on delete set null,
  deal_size numeric,
  call_date date,
  notes text default '',
  stage_changed_at timestamptz default now(),
  last_touch_at timestamptz,
  converted_profile_id uuid references profiles(id) on delete set null,
  archived boolean not null default false,
  created_at timestamptz default now()
);
create index leads_stage_idx on leads (stage_id);
create index leads_archived_idx on leads (archived);

create table lead_activity (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id) on delete cascade,
  kind text not null default 'note'
    check (kind in ('note','call','dm','email','stage_change')),
  body text not null default '',
  occurred_at timestamptz not null default now(),
  created_at timestamptz default now()
);
create index lead_activity_lead_idx on lead_activity (lead_id, occurred_at desc);

alter table lead_stages enable row level security;
alter table leads enable row level security;
alter table lead_activity enable row level security;
create policy "coach manages lead stages" on lead_stages for all using (is_coach());
create policy "coach manages leads" on leads for all using (is_coach());
create policy "coach manages lead activity" on lead_activity for all using (is_coach());

create or replace function public.log_lead_stage_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  old_name text;
  new_name text;
begin
  if new.stage_id is distinct from old.stage_id then
    new.stage_changed_at := now();
    select name into old_name from lead_stages where id = old.stage_id;
    select name into new_name from lead_stages where id = new.stage_id;
    insert into lead_activity (lead_id, kind, body)
    values (new.id, 'stage_change',
            coalesce(old_name, 'No stage') || ' → ' || coalesce(new_name, 'No stage'));
  end if;
  return new;
end $$;

create trigger on_lead_stage_change
  before update on leads
  for each row execute function public.log_lead_stage_change();

-- ===== CLIENT STATUS + CONVERSION (Update 74) =====
alter table profiles add column status text not null default 'active'
  check (status in ('active','paused','exited'));
alter table profiles add column status_changed_at timestamptz default now();

create or replace function public.admin_create_client(
  new_email text, new_password text, new_full_name text default ''
) returns uuid language plpgsql security definer
set search_path = public, auth, extensions as $$
declare
  new_id uuid := gen_random_uuid();
  clean_email text := lower(trim(new_email));
begin
  if not public.is_coach() then raise exception 'Only the coach can create client accounts.'; end if;
  if clean_email is null or clean_email = '' or clean_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    then raise exception 'That does not look like a valid email address.'; end if;
  if new_password is null or length(new_password) < 6
    then raise exception 'Password must be at least 6 characters.'; end if;
  if exists (select 1 from auth.users u where lower(u.email) = clean_email)
    then raise exception 'An account already exists for %', clean_email; end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    phone_change, phone_change_token, email_change_token_current,
    reauthentication_token, is_sso_user, is_anonymous
  ) values (
    '00000000-0000-0000-0000-000000000000', new_id, 'authenticated', 'authenticated',
    clean_email, extensions.crypt(new_password, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}'::jsonb,
    jsonb_build_object('full_name', coalesce(new_full_name, '')), now(), now(),
    '', '', '', '', '', '', '', '', false, false
  );
  -- GoTrue will not authenticate a password user with no identity row.
  insert into auth.identities (provider_id, user_id, identity_data, provider,
    last_sign_in_at, created_at, updated_at)
  values (new_id::text, new_id,
    jsonb_build_object('sub', new_id::text, 'email', clean_email,
                       'email_verified', true, 'phone_verified', false),
    'email', now(), now(), now());
  return new_id;
end $$;
revoke all on function public.admin_create_client(text, text, text) from public;
grant execute on function public.admin_create_client(text, text, text) to authenticated;

create or replace function public.convert_lead(target_lead_id uuid, target_profile_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare won_stage uuid;
begin
  if not public.is_coach() then raise exception 'Only the coach can convert leads.'; end if;
  select id into won_stage from lead_stages where is_won = true order by position limit 1;
  update leads set converted_profile_id = target_profile_id, archived = true,
                   stage_id = coalesce(won_stage, stage_id)
   where id = target_lead_id;
  insert into lead_activity (lead_id, kind, body)
  values (target_lead_id, 'note', 'Converted to a client.');
end $$;
revoke all on function public.convert_lead(uuid, uuid) from public;
grant execute on function public.convert_lead(uuid, uuid) to authenticated;

create index leads_converted_idx on leads (converted_profile_id);

-- ===== NEXT ACTION + DUE DATE (Update 75) =====
alter table leads add column next_action text default '';
alter table leads add column next_action_date date;
create index leads_next_action_date_idx on leads (next_action_date)
  where next_action_date is not null and archived = false;

create or replace function public.complete_next_action(
  target_lead_id uuid, outcome text default ''
) returns void language plpgsql security definer set search_path = public as $$
declare prior_action text;
begin
  if not public.is_coach() then raise exception 'Only the coach can update leads.'; end if;
  select next_action into prior_action from leads where id = target_lead_id;
  update leads set next_action = '', next_action_date = null, last_touch_at = now()
   where id = target_lead_id;
  insert into lead_activity (lead_id, kind, body)
  values (target_lead_id, 'note',
    case when coalesce(outcome,'') <> '' then outcome
         when coalesce(prior_action,'') <> '' then 'Done: ' || prior_action
         else 'Followed up.' end);
end $$;
revoke all on function public.complete_next_action(uuid, text) from public;
grant execute on function public.complete_next_action(uuid, text) to authenticated;

-- ===== CALL SCHEDULING (Update 76) =====

-- Needed for the overlap-prevention constraint further down. Lets a GiST
-- index mix a range type with a plain equality column.
create extension if not exists btree_gist with schema extensions;

-- ===== SETTINGS (single row, same pattern as client_hub) =====
create table coach_call_settings (
  id int primary key default 1 check (id = 1),
  timezone text not null default 'America/New_York',
  slot_minutes int not null default 30 check (slot_minutes between 10 and 240),
  buffer_minutes int not null default 0 check (buffer_minutes between 0 and 120),
  min_notice_hours int not null default 12 check (min_notice_hours between 0 and 336),
  max_days_ahead int not null default 21 check (max_days_ahead between 1 and 120),
  booking_enabled boolean not null default false,
  video_base text not null default 'https://meet.jit.si/',
  intro text default ''
);

insert into coach_call_settings (id) values (1) on conflict (id) do nothing;

-- ===== WEEKLY AVAILABILITY =====
-- Stored as local time-of-day in the coach's timezone, NOT as UTC. Storing
-- UTC would silently shift every window by an hour at each DST changeover.
-- weekday 0 = Monday, matching the checkin_day convention already in profiles.
create table coach_availability (
  id uuid primary key default gen_random_uuid(),
  weekday int not null check (weekday between 0 and 6),
  start_minute int not null check (start_minute between 0 and 1439),
  end_minute int not null check (end_minute between 1 and 1440),
  active boolean not null default true,
  created_at timestamptz default now(),
  constraint availability_sane_range check (end_minute > start_minute)
);

create index coach_availability_weekday_idx on coach_availability (weekday) where active;

-- ===== BLACKOUTS (travel, match days, anything else) =====
create table coach_blackouts (
  id uuid primary key default gen_random_uuid(),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text default '',
  created_at timestamptz default now(),
  constraint blackout_sane_range check (ends_at > starts_at)
);

create index coach_blackouts_range_idx on coach_blackouts (starts_at, ends_at);

-- ===== BOOKINGS =====
create table bookings (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'booked' check (status in ('booked','cancelled','completed')),
  video_url text default '',
  client_note text default '',
  coach_note text default '',
  cancelled_by text check (cancelled_by in ('coach','client')),
  cancelled_at timestamptz,
  created_at timestamptz default now(),
  constraint booking_sane_range check (ends_at > starts_at)
);

create index bookings_starts_idx on bookings (starts_at) where status = 'booked';
create index bookings_client_idx on bookings (client_id, starts_at desc);

-- THE IMPORTANT ONE. Two clients hitting "book" on the same slot at the same
-- moment is a race no amount of app-side checking can close. This makes an
-- overlapping live booking physically impossible to insert; the loser of the
-- race gets an error and re-picks. Cancelled rows are excluded so a freed
-- slot can be rebooked.
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'bookings_no_overlap') then
    alter table bookings add constraint bookings_no_overlap
      exclude using gist (tstzrange(starts_at, ends_at) with &&)
      where (status = 'booked');
  end if;
end $$;

-- ===== RLS =====
alter table coach_call_settings enable row level security;
alter table coach_availability  enable row level security;
alter table coach_blackouts     enable row level security;
alter table bookings            enable row level security;

drop policy if exists "everyone reads call settings" on coach_call_settings;
drop policy if exists "everyone reads availability" on coach_availability;
drop policy if exists "everyone reads blackouts" on coach_blackouts;
drop policy if exists "clients read own bookings" on bookings;

-- Clients need to READ availability to see open slots, but never write it.
create policy "coach manages call settings"  on coach_call_settings for all    using (is_coach());
create policy "everyone reads call settings" on coach_call_settings for select using (auth.uid() is not null);
create policy "coach manages availability"   on coach_availability  for all    using (is_coach());
create policy "everyone reads availability"  on coach_availability  for select using (auth.uid() is not null);
create policy "coach manages blackouts"      on coach_blackouts     for all    using (is_coach());
create policy "everyone reads blackouts"     on coach_blackouts     for select using (auth.uid() is not null);

create policy "coach manages bookings"       on bookings for all    using (is_coach());
create policy "clients read own bookings"    on bookings for select using (client_id = auth.uid());
-- Clients may only change their OWN row, and booking_guard below stops them
-- editing anything except cancelling it.
create policy "clients cancel own bookings"  on bookings for update using (client_id = auth.uid());

-- ===== GUARD: clients can cancel, not reschedule themselves into a slot =====
create or replace function public.booking_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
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
end $$;

create trigger on_booking_update
  before update on bookings
  for each row execute function public.booking_guard();

-- ===== SLOT VALIDATION =====
-- True when the given window sits inside a live availability window for that
-- weekday, in the coach's own timezone, and isn't blacked out or taken.
create or replace function public.slot_is_open(
  slot_start timestamptz,
  slot_end timestamptz
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  tz text;
  buffer_min int;
  local_start timestamp;
  local_end timestamp;
  dow int;
  start_min int;
  end_min int;
begin
  select timezone, buffer_minutes into tz, buffer_min from coach_call_settings where id = 1;
  tz := coalesce(tz, 'America/New_York');
  buffer_min := coalesce(buffer_min, 0);

  -- Convert to wall-clock time in the coach's zone before comparing to the
  -- weekly rules, which are themselves stored as local time-of-day.
  local_start := slot_start at time zone tz;
  local_end   := slot_end   at time zone tz;

  -- isodow gives 1=Monday..7=Sunday; our weekday column is 0=Monday..6=Sunday.
  dow := extract(isodow from local_start)::int - 1;
  start_min := extract(hour from local_start)::int * 60 + extract(minute from local_start)::int;
  end_min   := extract(hour from local_end)::int * 60 + extract(minute from local_end)::int;

  -- A window that crosses local midnight can't sit inside a single day's rule.
  if local_end::date <> local_start::date then
    return false;
  end if;

  if not exists (
    select 1 from coach_availability a
    where a.active
      and a.weekday = dow
      and a.start_minute <= start_min
      and a.end_minute   >= end_min
  ) then
    return false;
  end if;

  if exists (
    select 1 from coach_blackouts b
    where b.starts_at < slot_end and b.ends_at > slot_start
  ) then
    return false;
  end if;

  -- Buffer is applied around existing bookings, not around this one, so a
  -- 15-minute buffer keeps back-to-back calls off each other.
  if exists (
    select 1 from bookings bk
    where bk.status = 'booked'
      and bk.starts_at - make_interval(mins => buffer_min) < slot_end
      and bk.ends_at   + make_interval(mins => buffer_min) > slot_start
  ) then
    return false;
  end if;

  return true;
end $$;

-- ===== BOOK =====
-- Callable by a client for themselves, or by the coach for anyone.
grant execute on function public.slot_is_open(timestamptz, timestamptz) to authenticated;

-- ===== CANCEL =====
create or replace function public.cancel_booking(booking_id uuid, reason text default '')
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  owner uuid;
begin
  select client_id into owner from bookings where id = booking_id;
  if owner is null then
    raise exception 'That booking no longer exists.';
  end if;
  if not public.is_coach() and owner <> auth.uid() then
    raise exception 'That is not your booking.';
  end if;

  update bookings
     set status = 'cancelled',
         cancelled_by = case when public.is_coach() then 'coach' else 'client' end,
         cancelled_at = now(),
         coach_note = case
           when public.is_coach() and coalesce(reason,'') <> ''
           then trim(both from coalesce(coach_note,'') || ' ' || reason)
           else coach_note end
   where id = booking_id;
end $$;

revoke all on function public.cancel_booking(uuid, text) from public;
grant execute on function public.cancel_booking(uuid, text) to authenticated;

-- ===== BLACKOUT HELPER =====
-- Takes plain dates and resolves them to real instants using the coach's
-- timezone, server-side. Doing this in the browser would use whatever zone
-- the laptop is in — wrong the moment he blacks out travel days from a hotel
-- in a different zone. end_date is inclusive: Sep 3-7 blocks all of the 7th.
create or replace function public.add_blackout(
  start_date date,
  end_date date,
  reason text default ''
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  tz text;
  new_id uuid := gen_random_uuid();
begin
  if not public.is_coach() then
    raise exception 'Only the coach can set blackout dates.';
  end if;
  if end_date < start_date then
    raise exception 'The end date is before the start date.';
  end if;

  select timezone into tz from coach_call_settings where id = 1;
  tz := coalesce(tz, 'America/New_York');

  insert into coach_blackouts (id, starts_at, ends_at, reason)
  values (
    new_id,
    (start_date::timestamp) at time zone tz,
    ((end_date + 1)::timestamp) at time zone tz,
    coalesce(reason, '')
  );
  return new_id;
end $$;

revoke all on function public.add_blackout(date, date, text) from public;
grant execute on function public.add_blackout(date, date, text) to authenticated;

-- ===== CALL TYPES (Update 77) =====

-- Editable in the app rather than fixed in a CHECK constraint, so changing
-- your offer never needs another migration.
create table call_types (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  duration_minutes int not null default 30 check (duration_minutes between 5 and 240),
  description text default '',
  position int not null default 0,
  active boolean not null default true,
  created_at timestamptz default now()
);

-- Placeholders only — rename these in Calls → Call types to match what you
-- actually run. Seeded only when the table is empty.
insert into call_types (name, duration_minutes, description, position)
select * from (values
  ('Quick check-in',   15, 'Short catch-up between check-ins.', 1),
  ('Coaching call',    30, 'Standard one-to-one.',              2),
  ('Deep dive review', 60, 'Full program and nutrition review.',3)
) as seed(name, duration_minutes, description, position)
where not exists (select 1 from call_types);

alter table bookings add column call_type_id uuid references call_types(id) on delete set null;
create index bookings_call_type_idx on bookings (call_type_id);

alter table call_types enable row level security;
drop policy if exists "everyone reads call types" on call_types;
create policy "coach manages call types"  on call_types for all    using (is_coach());
-- Clients need to read these to pick one when booking.
create policy "everyone reads call types" on call_types for select using (auth.uid() is not null);

-- Supabase's default privileges normally cover new tables, but stating it
-- outright means this doesn't depend on that default still being in place.
grant select, insert, update, delete on call_types to authenticated;

-- ===== BOOK, NOW TYPE-AWARE =====
-- Dropped rather than replaced: the argument list is changing, and leaving the
-- old 3-arg version in place would make the RPC call ambiguous.

create or replace function public.book_call(
  slot_start timestamptz,
  note text default '',
  target_client_id uuid default null,
  target_call_type_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  cfg coach_call_settings%rowtype;
  ct call_types%rowtype;
  who uuid;
  mins int;
  slot_end timestamptz;
  new_id uuid := gen_random_uuid();
  room text;
begin
  select * into cfg from coach_call_settings where id = 1;
  if cfg is null then
    raise exception 'Call settings are not set up yet.';
  end if;

  who := coalesce(target_client_id, auth.uid());
  if who is null then
    raise exception 'You must be signed in to book a call.';
  end if;
  if target_client_id is not null and target_client_id <> auth.uid() and not public.is_coach() then
    raise exception 'You can only book calls for yourself.';
  end if;
  if not public.is_coach() and not cfg.booking_enabled then
    raise exception 'Booking is closed right now.';
  end if;

  -- Length comes from the chosen type; the global setting is only a fallback
  -- for bookings made without one.
  if target_call_type_id is not null then
    select * into ct from call_types where id = target_call_type_id;
    if ct is null then
      raise exception 'That call type no longer exists.';
    end if;
    if not ct.active and not public.is_coach() then
      raise exception 'That call type is not available to book.';
    end if;
    mins := ct.duration_minutes;
  else
    mins := cfg.slot_minutes;
  end if;

  slot_end := slot_start + make_interval(mins => mins);

  if not public.is_coach() then
    if slot_start < now() + make_interval(hours => cfg.min_notice_hours) then
      raise exception 'That is too soon — calls need at least % hours notice.', cfg.min_notice_hours;
    end if;
    if slot_start > now() + make_interval(days => cfg.max_days_ahead) then
      raise exception 'That is further ahead than bookings are open for.';
    end if;
    if not public.slot_is_open(slot_start, slot_end) then
      raise exception 'That time is not available any more. Pick another slot.';
    end if;
  end if;

  room := 'workhorse-' || encode(extensions.gen_random_bytes(9), 'hex');

  insert into bookings (id, client_id, starts_at, ends_at, client_note, video_url, call_type_id)
  values (new_id, who, slot_start, slot_end, coalesce(note, ''),
          rtrim(cfg.video_base, '/') || '/' || room, target_call_type_id);

  return new_id;
exception
  when exclusion_violation then
    raise exception 'Someone just took that slot. Pick another time.';
end $$;

revoke all on function public.book_call(timestamptz, text, uuid, uuid) from public;
grant execute on function public.book_call(timestamptz, text, uuid, uuid) to authenticated;

-- ===== CHECK-IN NOTES + BILLING FIELDS (Update 78) =====
-- Recreates the coach's Asana check-in board inside the app: a per-check-in
-- snapshot (status/macros/program/cardio) with four separate note fields, and
-- persistent billing fields on the client's profile.
alter table checkins add column status text not null default 'pending'
  check (status in ('pending','done'));
alter table checkins add column current_macros text;
alter table checkins add column training_program text;
alter table checkins add column cardio text;
alter table checkins add column coach_notes text default '';
alter table checkins add column training_notes text default '';
alter table checkins add column nutrition_notes text default '';
alter table checkins add column other_notes text default '';

alter table profiles add column payment_plan text;
alter table profiles add column contract_ends date;
alter table profiles add column split_ends date;

-- ===== CHECK-IN STEPS/BIOFEEDBACK + CLIENT START DATE (Update 79) =====
alter table checkins add column steps numeric;
alter table checkins add column biofeedback text;
alter table profiles add column start_date date;

-- ===== PAYMENT DATE (Update 80) =====
alter table profiles add column payment_date date;

-- ===== PAYMENT SCHEDULE (Update 121) =====
alter table profiles add column payment_type text check (payment_type in ('pif', 'monthly', 'biweekly'));
alter table profiles add column payment_amount numeric;

-- ===== STANDALONE FORMS — intake / PAR-Q / waivers (Update 81) =====
-- Independent of the checkin_forms/* tables above, which attach a question
-- set to the recurring weekly check-in. These are assigned once, filled
-- once — for onboarding paperwork rather than an every-week form.
create table standalone_forms (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text default '',
  created_at timestamptz default now()
);
create table standalone_form_questions (
  id uuid primary key default gen_random_uuid(),
  form_id uuid not null references standalone_forms(id) on delete cascade,
  label text not null,
  qtype text not null default 'text' check (qtype in ('text','number','scale','choice','yesno')),
  options jsonb default '[]',
  required boolean not null default true,
  position int not null default 0
);
create table standalone_form_assignments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  form_id uuid not null references standalone_forms(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','completed')),
  assigned_at timestamptz default now(),
  unique (client_id, form_id)
);
create table standalone_form_responses (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references standalone_form_assignments(id) on delete cascade,
  client_id uuid not null references profiles(id) on delete cascade,
  form_id uuid not null references standalone_forms(id) on delete cascade,
  answers jsonb not null default '[]',
  submitted_at timestamptz default now()
);
alter table standalone_forms enable row level security;
alter table standalone_form_questions enable row level security;
alter table standalone_form_assignments enable row level security;
alter table standalone_form_responses enable row level security;

create policy "coach manages standalone forms" on standalone_forms for all using (is_coach());
create policy "client reads assigned standalone forms" on standalone_forms for select using (
  exists (select 1 from standalone_form_assignments a where a.form_id = standalone_forms.id and a.client_id = auth.uid())
);
create policy "coach manages standalone form questions" on standalone_form_questions for all using (is_coach());
create policy "client reads assigned standalone form questions" on standalone_form_questions for select using (
  exists (select 1 from standalone_form_assignments a where a.form_id = standalone_form_questions.form_id and a.client_id = auth.uid())
);
create policy "coach manages standalone form assignments" on standalone_form_assignments for all using (is_coach());
create policy "client reads own standalone form assignments" on standalone_form_assignments for select using (client_id = auth.uid());
create policy "coach reads standalone form responses" on standalone_form_responses for select using (is_coach());
create policy "client inserts own standalone form response" on standalone_form_responses for insert with check (client_id = auth.uid());
create policy "client reads own standalone form responses" on standalone_form_responses for select using (client_id = auth.uid());

-- The client can flip their own assignment pending -> completed (right after
-- submitting a response) and nothing else about it, via this function rather
-- than a broad UPDATE policy.
create or replace function public.complete_standalone_form(target_assignment_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update standalone_form_assignments
  set status = 'completed'
  where id = target_assignment_id and client_id = auth.uid();
end $$;
revoke all on function public.complete_standalone_form(uuid) from public;
grant execute on function public.complete_standalone_form(uuid) to authenticated;

-- ===== CONTRACTS + E-SIGNATURE (Update 82) =====
create table contract_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  body text not null default '',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create table contracts (
  id uuid primary key default gen_random_uuid(),
  template_id uuid references contract_templates(id) on delete set null,
  client_id uuid not null references profiles(id) on delete cascade,
  title text not null,
  body text not null,
  status text not null default 'sent' check (status in ('sent','signed','void')),
  sent_at timestamptz default now(),
  signed_at timestamptz,
  signature_name text
);
alter table contract_templates enable row level security;
alter table contracts enable row level security;
create policy "coach manages contract templates" on contract_templates for all using (is_coach());
create policy "coach manages contracts" on contracts for all using (is_coach());
create policy "client reads own contracts" on contracts for select using (client_id = auth.uid());

-- Signing goes through this function instead of a client UPDATE policy, so a
-- client can never edit the contract's text/title/dates — only move a
-- contract they own from sent -> signed by typing their name.
create or replace function public.sign_contract(target_contract_id uuid, signer_name text)
returns void language plpgsql security definer set search_path = public as $$
declare
  c record;
begin
  select * into c from contracts where id = target_contract_id;
  if c is null then raise exception 'Contract not found.'; end if;
  if c.client_id <> auth.uid() then raise exception 'Not your contract.'; end if;
  if c.status = 'signed' then raise exception 'This is already signed.'; end if;
  if c.status = 'void' then raise exception 'This contract was voided.'; end if;
  if signer_name is null or trim(signer_name) = '' then raise exception 'Type your full name to sign.'; end if;
  update contracts set status = 'signed', signed_at = now(), signature_name = trim(signer_name)
  where id = target_contract_id;
end $$;
revoke all on function public.sign_contract(uuid, text) from public;
grant execute on function public.sign_contract(uuid, text) to authenticated;

-- ===== CLIENT DOCUMENTS — meal plan PDFs, etc. (Update 83) =====
-- Private per-client files (unlike the shared "resources" library, which every
-- client can see). Storage path convention: "<client_id>/<filename>", same
-- folder-per-client pattern as checkin-photos, so the RLS check below works.
insert into storage.buckets (id, name, public) values ('client-documents','client-documents', false);

create table client_documents (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  title text not null,
  category text default 'Meal Plan',
  file_path text not null,
  file_name text default '',
  uploaded_at timestamptz default now()
);
alter table client_documents enable row level security;
create policy "coach manages client documents" on client_documents for all using (is_coach());
create policy "client reads own documents" on client_documents for select using (client_id = auth.uid());

create policy "coach uploads client document files" on storage.objects for insert
  with check (bucket_id = 'client-documents' and public.is_coach());
create policy "coach deletes client document files" on storage.objects for delete
  using (bucket_id = 'client-documents' and public.is_coach());
create policy "read own or coach reads client document files" on storage.objects for select
  using (bucket_id = 'client-documents' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_coach()));

-- ===== TRACKING REMINDERS (Update 84) =====
-- Idempotency log for the daily food/steps reminder email (api/send-tracking-reminders.js).
-- Written by that serverless function using the service_role key, so no client-facing
-- policy is needed beyond letting the coach read it.
create table tracking_reminders_sent (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  sent_date date not null default current_date,
  missing text not null, -- 'food', 'steps', or 'food+steps'
  created_at timestamptz default now(),
  unique (client_id, sent_date)
);
alter table tracking_reminders_sent enable row level security;
create policy "coach reads reminder log" on tracking_reminders_sent for select using (is_coach());

-- ===== DAILY TRACKING + AUTO WEEKLY AVERAGES (Update 85) =====
-- Clients log each day; the weekly check-in averages those days instead of
-- asking the client to estimate. Safe to re-run.

-- 1) More daily fields alongside the existing weight / steps / readiness
alter table daily_logs add column if not exists sleep_hours   numeric check (sleep_hours between 0 and 24);
alter table daily_logs add column if not exists nutrition_hit boolean;
alter table daily_logs add column if not exists trained       boolean;
alter table daily_logs add column if not exists cardio_min    int check (cardio_min between 0 and 600);
alter table daily_logs add column if not exists energy        int check (energy between 1 and 10);
alter table daily_logs add column if not exists hunger        int check (hunger between 1 and 10);
alter table daily_logs add column if not exists stress        int check (stress between 1 and 10);
alter table daily_logs add column if not exists digestion     int check (digestion between 1 and 10);

-- 2) Check-ins store the computed week, not a guess
alter table checkins add column if not exists period_start  date;
alter table checkins add column if not exists period_end    date;
alter table checkins add column if not exists days_logged   int;
alter table checkins add column if not exists days_weighed  int;
alter table checkins add column if not exists adherence     numeric;   -- 0..1, share of logged days on plan
alter table checkins add column if not exists sessions      int;
alter table checkins add column if not exists cardio_min    int;
alter table checkins add column if not exists stress        numeric;
alter table checkins add column if not exists digestion     numeric;
alter table checkins add column if not exists daily_summary jsonb default '[]';

-- Energy / hunger become weekly AVERAGES (e.g. 7.7), so they can't stay whole numbers.
-- The existing 1–10 check constraints still apply to the new type.
alter table checkins alter column energy type numeric using energy::numeric;
alter table checkins alter column hunger type numeric using hunger::numeric;

-- ===== SUPPLEMENTS + BLOODWORK (Update 89) =====
-- Safe to re-run.

-- Each client's supplement stack, set by the coach.
create table if not exists client_supplements (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  name text not null,
  dose text default '',
  timing text default '',
  purpose text default '',
  monthly_cost numeric,
  notes text default '',
  position int not null default 0,
  active boolean not null default true,
  created_at timestamptz default now()
);
alter table client_supplements enable row level security;
drop policy if exists "coach manages supplements" on client_supplements;
create policy "coach manages supplements" on client_supplements for all using (is_coach()) with check (is_coach());
drop policy if exists "client reads own supplements" on client_supplements;
create policy "client reads own supplements" on client_supplements for select using (client_id = auth.uid());

-- One row per supplement per day the client ticks it off.
create table if not exists supplement_logs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  supplement_id uuid not null references client_supplements(id) on delete cascade,
  log_date date not null,
  created_at timestamptz default now(),
  unique (supplement_id, log_date)
);
alter table supplement_logs enable row level security;
drop policy if exists "client manages own supplement logs" on supplement_logs;
-- a client can only tick supplements that are actually in THEIR stack
create policy "client manages own supplement logs" on supplement_logs for all
  using (client_id = auth.uid())
  with check (client_id = auth.uid() and exists (select 1 from client_supplements s where s.id = supplement_id and s.client_id = auth.uid()));
drop policy if exists "coach reads supplement logs" on supplement_logs;
create policy "coach reads supplement logs" on supplement_logs for select using (is_coach());
create index if not exists supplement_logs_client_date on supplement_logs (client_id, log_date);

-- Blood tests (one per lab draw) and the results on each.
create table if not exists blood_tests (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  test_date date not null,
  lab text default '',
  notes text default '',
  created_at timestamptz default now()
);
create table if not exists blood_results (
  id uuid primary key default gen_random_uuid(),
  test_id uuid not null references blood_tests(id) on delete cascade,
  client_id uuid not null references profiles(id) on delete cascade,
  marker text not null,
  value numeric not null,
  created_at timestamptz default now(),
  unique (test_id, marker)
);
-- Per-client reference ranges, only when they differ from the defaults
-- (labs differ — the coach copies the range off the client's report).
create table if not exists client_blood_ranges (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  marker text not null,
  ref_low numeric,
  ref_high numeric,
  unique (client_id, marker)
);
alter table blood_tests enable row level security;
alter table blood_results enable row level security;
alter table client_blood_ranges enable row level security;
drop policy if exists "coach manages blood tests" on blood_tests;
create policy "coach manages blood tests" on blood_tests for all using (is_coach()) with check (is_coach());
drop policy if exists "client reads own blood tests" on blood_tests;
create policy "client reads own blood tests" on blood_tests for select using (client_id = auth.uid());
drop policy if exists "coach manages blood results" on blood_results;
create policy "coach manages blood results" on blood_results for all using (is_coach()) with check (is_coach());
drop policy if exists "client reads own blood results" on blood_results;
create policy "client reads own blood results" on blood_results for select using (client_id = auth.uid());
drop policy if exists "coach manages blood ranges" on client_blood_ranges;
create policy "coach manages blood ranges" on client_blood_ranges for all using (is_coach()) with check (is_coach());
drop policy if exists "client reads own blood ranges" on client_blood_ranges;
create policy "client reads own blood ranges" on client_blood_ranges for select using (client_id = auth.uid());

grant select, insert, update, delete on client_supplements, supplement_logs, blood_tests, blood_results, client_blood_ranges to authenticated;

-- ===== CARDIO PLAN + HEART-RATE ZONES (Update 90) =====
-- Needs Update 89 first (same Health page). Safe to re-run.

-- One settings row per client: what the zones are built from, and weekly targets.
create table if not exists client_cardio_settings (
  client_id uuid primary key references profiles(id) on delete cascade,
  age int check (age between 10 and 100),
  max_hr int check (max_hr between 120 and 230),     -- known max HR; overrides the age estimate
  zone2_target int not null default 120 check (zone2_target between 0 and 2000),
  hiit_target int not null default 1 check (hiit_target between 0 and 14),
  notes text default '',
  updated_at timestamptz default now()
);
-- The weekly plan: one cardio entry per weekday (0 = Monday … 6 = Sunday).
create table if not exists client_cardio_plan (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  weekday int not null check (weekday between 0 and 6),
  cardio_type text default '',
  modality text default '',
  minutes int check (minutes between 0 and 600),
  zone text check (zone in ('Z1','Z2','Z3','Z4','Z5')),
  notes text default '',
  unique (client_id, weekday)
);
alter table client_cardio_settings enable row level security;
alter table client_cardio_plan enable row level security;
drop policy if exists "coach manages cardio settings" on client_cardio_settings;
create policy "coach manages cardio settings" on client_cardio_settings for all using (is_coach()) with check (is_coach());
drop policy if exists "client reads own cardio settings" on client_cardio_settings;
create policy "client reads own cardio settings" on client_cardio_settings for select using (client_id = auth.uid());
drop policy if exists "coach manages cardio plan" on client_cardio_plan;
create policy "coach manages cardio plan" on client_cardio_plan for all using (is_coach()) with check (is_coach());
drop policy if exists "client reads own cardio plan" on client_cardio_plan;
create policy "client reads own cardio plan" on client_cardio_plan for select using (client_id = auth.uid());
grant select, insert, update, delete on client_cardio_settings, client_cardio_plan to authenticated;

-- ===== HABIT TRACKER (Update 92) =====
-- Safe to re-run. Needs nothing from Updates 89-91.

-- Each client's daily habits, set by the coach.
create table if not exists client_habits (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  name text not null,
  target text default '',
  position int not null default 0,
  active boolean not null default true,
  created_at timestamptz default now()
);
alter table client_habits enable row level security;
drop policy if exists "coach manages habits" on client_habits;
create policy "coach manages habits" on client_habits for all using (is_coach()) with check (is_coach());
drop policy if exists "client reads own habits" on client_habits;
create policy "client reads own habits" on client_habits for select using (client_id = auth.uid());

-- One row per habit per day the client ticks it off.
create table if not exists habit_logs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  habit_id uuid not null references client_habits(id) on delete cascade,
  log_date date not null,
  created_at timestamptz default now(),
  unique (habit_id, log_date)
);
alter table habit_logs enable row level security;
drop policy if exists "client manages own habit logs" on habit_logs;
-- a client can only tick habits that are actually theirs
create policy "client manages own habit logs" on habit_logs for all
  using (client_id = auth.uid())
  with check (client_id = auth.uid() and exists (select 1 from client_habits h where h.id = habit_id and h.client_id = auth.uid()));
drop policy if exists "coach reads habit logs" on habit_logs;
create policy "coach reads habit logs" on habit_logs for select using (is_coach());
create index if not exists habit_logs_client_date on habit_logs (client_id, log_date);

-- ===== PHASE PLANNER: reverse + diet break phases (Update 91) =====
-- Safe to re-run.
alter table client_phases drop constraint if exists client_phases_phase_type_check;
alter table client_phases add constraint client_phases_phase_type_check
  check (phase_type in ('cut','build','recomp','maintain','peak','reverse','diet_break'));

-- ===== MEAL PLAN + SHOPPING LIST (Update 93) =====
-- Safe to re-run. Needs nothing from Updates 89-92.

-- Food library: macros per 100 g, shared by every client's plan.
create table if not exists food_library (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  category text not null default 'Other' check (category in ('Protein','Carb','Fruit','Veg','Fat','Dairy','Snack','Other')),
  protein numeric not null default 0,
  carbs numeric not null default 0,
  fat numeric not null default 0,
  fiber numeric not null default 0,
  created_at timestamptz default now()
);
alter table food_library enable row level security;
drop policy if exists "coach manages food library" on food_library;
create policy "coach manages food library" on food_library for all using (is_coach()) with check (is_coach());
drop policy if exists "signed-in users read food library" on food_library;
create policy "signed-in users read food library" on food_library for select using (auth.uid() is not null);

-- Starter foods from the coaching sheet (skips any you already have).
insert into food_library (name, category, protein, carbs, fat, fiber) values
  ('Chicken Breast (raw)', 'Protein', 22.5, 0, 2.6, 0),
  ('93/7 Ground Beef (raw)', 'Protein', 20.9, 0, 7, 0),
  ('Salmon (raw)', 'Protein', 20.4, 0, 13.4, 0),
  ('White Rice (dry)', 'Carb', 7.1, 80, 0.7, 1.3),
  ('Pasta (dry)', 'Carb', 13, 75, 1.5, 3.2),
  ('Potato (raw)', 'Carb', 2.1, 17.5, 0.1, 2.1),
  ('Sweet Potato (raw)', 'Carb', 1.6, 20.1, 0.1, 3),
  ('Broccoli (raw)', 'Veg', 2.8, 6.6, 0.4, 2.6),
  ('Green Beans (raw)', 'Veg', 1.8, 7, 0.2, 2.7),
  ('Chicken Breast (cooked)', 'Protein', 31, 0, 3.6, 0),
  ('93/7 Ground Beef (cooked)', 'Protein', 26, 0, 8, 0),
  ('Salmon (cooked)', 'Protein', 22, 0, 12, 0),
  ('Turkey Breast (deli)', 'Protein', 18, 2, 1.5, 0),
  ('Whole Eggs', 'Protein', 12.6, 0.7, 9.5, 0),
  ('Egg Whites', 'Protein', 11, 0.7, 0.2, 0),
  ('Greek Yogurt (nonfat)', 'Protein', 10, 3.6, 0.4, 0),
  ('Cottage Cheese (2%)', 'Protein', 11, 4, 2.3, 0),
  ('Whey Protein', 'Protein', 80, 8, 6, 0),
  ('White Rice (cooked)', 'Carb', 2.7, 28, 0.3, 0.4),
  ('Oats (dry)', 'Carb', 13, 68, 6.5, 10),
  ('Potato (baked)', 'Carb', 2.5, 21, 0.1, 2.2),
  ('Sweet Potato (baked)', 'Carb', 2, 21, 0.2, 3.3),
  ('Pasta (cooked)', 'Carb', 5.8, 31, 0.9, 1.8),
  ('Whole Wheat Bread', 'Carb', 13, 41, 3.4, 6),
  ('Flour Tortilla', 'Carb', 8, 49, 7.6, 3),
  ('Rice Cakes', 'Carb', 8, 80, 3, 4),
  ('Banana', 'Fruit', 1.1, 23, 0.3, 2.6),
  ('Blueberries', 'Fruit', 0.7, 14.5, 0.3, 2.4),
  ('Broccoli', 'Veg', 2.8, 7, 0.4, 2.6),
  ('Mixed Vegetables', 'Veg', 2.8, 7, 0.4, 4),
  ('Avocado', 'Fat', 2, 8.5, 14.7, 6.7),
  ('Olive Oil', 'Fat', 0, 0, 100, 0),
  ('Peanut Butter', 'Fat', 25, 20, 50, 6),
  ('Almonds', 'Fat', 21, 22, 50, 12.5)
on conflict (name) do nothing;

-- One plan per client: the fiber target and a note. Calorie and macro
-- targets come from the client's profile, same as the sheet's Profile tab.
create table if not exists meal_plans (
  client_id uuid primary key references profiles(id) on delete cascade,
  fiber_target int not null default 35,
  notes text default '',
  updated_at timestamptz default now()
);
-- Meals in the plan (Breakfast, Lunch...) with the swap line under each.
create table if not exists meal_plan_meals (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  label text not null default 'Meal',
  swap text default '',
  position int not null default 0,
  created_at timestamptz default now()
);
-- Foods in each meal. Macros per 100 g are copied from the library when the
-- food is picked, so the plan never changes behind the client's back.
create table if not exists meal_plan_items (
  id uuid primary key default gen_random_uuid(),
  meal_id uuid not null references meal_plan_meals(id) on delete cascade,
  client_id uuid not null references profiles(id) on delete cascade,
  food_id uuid references food_library(id) on delete set null,
  food_name text not null,
  category text default 'Other',
  grams numeric not null default 100,
  protein100 numeric not null default 0,
  carbs100 numeric not null default 0,
  fat100 numeric not null default 0,
  fiber100 numeric not null default 0,
  note text default '',
  position int not null default 0,
  created_at timestamptz default now()
);
create index if not exists meal_plan_items_client on meal_plan_items (client_id);

alter table meal_plans enable row level security;
alter table meal_plan_meals enable row level security;
alter table meal_plan_items enable row level security;
drop policy if exists "coach manages meal plans" on meal_plans;
create policy "coach manages meal plans" on meal_plans for all using (is_coach()) with check (is_coach());
drop policy if exists "client reads own meal plan" on meal_plans;
create policy "client reads own meal plan" on meal_plans for select using (client_id = auth.uid());
drop policy if exists "coach manages plan meals" on meal_plan_meals;
create policy "coach manages plan meals" on meal_plan_meals for all using (is_coach()) with check (is_coach());
drop policy if exists "client reads own plan meals" on meal_plan_meals;
create policy "client reads own plan meals" on meal_plan_meals for select using (client_id = auth.uid());
drop policy if exists "coach manages plan items" on meal_plan_items;
create policy "coach manages plan items" on meal_plan_items for all using (is_coach()) with check (is_coach());
drop policy if exists "client reads own plan items" on meal_plan_items;
create policy "client reads own plan items" on meal_plan_items for select using (client_id = auth.uid());

-- Shopping list: built from the plan in the app. This only stores the
-- client's choices: days shopping for, what's in the cart, and extras.
create table if not exists shopping_lists (
  client_id uuid primary key references profiles(id) on delete cascade,
  days int not null default 7 check (days between 1 and 31),
  checked jsonb not null default '[]',
  extras jsonb not null default '[{"name":"Seasonings / hot sauce","got":false},{"name":"Zero-calorie drinks","got":false},{"name":"Cooking spray","got":false},{"name":"Meal prep containers","got":false}]',
  updated_at timestamptz default now()
);
alter table shopping_lists enable row level security;
drop policy if exists "client manages own shopping list" on shopping_lists;
create policy "client manages own shopping list" on shopping_lists for all using (client_id = auth.uid()) with check (client_id = auth.uid());
drop policy if exists "coach manages shopping lists" on shopping_lists;
create policy "coach manages shopping lists" on shopping_lists for all using (is_coach()) with check (is_coach());

-- ===== FOOD LOG + MACRO CALCULATOR (Update 97) =====
-- Safe to re-run. Run Update 93's SQL first (this builds on the meal plan).

-- Food log lines get the sheet's columns: which meal, grams and fiber.
alter table meal_logs add column if not exists meal text default '';
alter table meal_logs add column if not exists grams numeric;
alter table meal_logs add column if not exists fiber_g numeric default 0;

-- Calculator inputs remembered per client (some may already exist from 95/96).
alter table profiles add column if not exists age int;
alter table profiles add column if not exists height_in int;
alter table profiles add column if not exists sex text default 'male';
alter table profiles add column if not exists activity_level text default 'light-schedule';
alter table profiles add column if not exists body_fat numeric;

-- Let the coach fix a client's food log (clients already can).
drop policy if exists "coach manages meal logs" on meal_logs;
create policy "coach manages meal logs" on meal_logs for all using (is_coach()) with check (is_coach());

-- ===== CLIENT DASHBOARD (Update 95) =====
-- Safe to re-run. Needs nothing from Updates 89-94.

-- The sheet's Client Profile panel.
alter table profiles add column if not exists goal text default '';
alter table profiles add column if not exists age int;
alter table profiles add column if not exists height_in int;
alter table profiles add column if not exists steps_target int;
alter table profiles add column if not exists water_oz int;
alter table profiles add column if not exists limitations text default '';
-- target_weight already exists and is the Goal Weight.

-- The weekly to-do list (one per client) and the daily ticks.
create table if not exists client_todos (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  label text not null,
  position int not null default 0,
  created_at timestamptz default now()
);
create table if not exists client_todo_ticks (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  todo_id uuid not null references client_todos(id) on delete cascade,
  log_date date not null,
  created_at timestamptz default now(),
  unique (todo_id, log_date)
);
alter table client_todos enable row level security;
alter table client_todo_ticks enable row level security;
-- clients run their own list (add, rename, remove, tick); the coach can do the same
drop policy if exists "client manages own todos" on client_todos;
create policy "client manages own todos" on client_todos for all using (client_id = auth.uid()) with check (client_id = auth.uid());
drop policy if exists "coach manages todos" on client_todos;
create policy "coach manages todos" on client_todos for all using (is_coach()) with check (is_coach());
drop policy if exists "client manages own todo ticks" on client_todo_ticks;
create policy "client manages own todo ticks" on client_todo_ticks for all
  using (client_id = auth.uid())
  with check (client_id = auth.uid() and exists (select 1 from client_todos t where t.id = todo_id and t.client_id = auth.uid()));
drop policy if exists "coach reads todo ticks" on client_todo_ticks;
create policy "coach reads todo ticks" on client_todo_ticks for select using (is_coach());
create index if not exists client_todo_ticks_client_date on client_todo_ticks (client_id, log_date);

-- ===== MEASUREMENTS + PHOTOS (Update 96) =====
-- Safe to re-run. Needs nothing from Updates 89-95.

-- The sheet's full measurement log. Existing "arms" and "thighs" become the
-- right side; left side, shoulders, calf and weight are new.
alter table body_measurements add column if not exists weight numeric;
alter table body_measurements add column if not exists shoulders numeric;
alter table body_measurements add column if not exists arm_l numeric;
alter table body_measurements add column if not exists thigh_l numeric;
alter table body_measurements add column if not exists calf numeric;
alter table body_measurements add column if not exists notes text default '';

-- The body-fat estimate (US Navy tape method) needs height and sex.
alter table profiles add column if not exists height_in int;
alter table profiles add column if not exists sex text default 'male';
do $$ begin
  alter table profiles add constraint profiles_sex_check check (sex in ('male','female'));
exception when duplicate_object then null; end $$;

-- Let the coach enter or fix measurements too (clients already can).
drop policy if exists "coach manages measurements" on body_measurements;
create policy "coach manages measurements" on body_measurements for all using (is_coach()) with check (is_coach());

-- A note per check-in photo set, shown on the Progress Photos page.
alter table checkins add column if not exists photo_note text default '';

-- ===== TEMPLATES + TRACKS (Update 103) =====
-- Safe to re-run. Needs Updates 89, 90, 92 and 93's SQL (already run).

-- A saved meal plan / habit set / supplement stack / cardio plan.
create table if not exists plan_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null check (kind in ('meal_plan','habits','supplements','cardio')),
  data jsonb not null default '{}',
  notes text default '',
  created_at timestamptz default now()
);
alter table plan_templates enable row level security;
drop policy if exists "coach manages templates" on plan_templates;
create policy "coach manages templates" on plan_templates for all using (is_coach()) with check (is_coach());

-- A group track: one program plus templates, given to many clients at once.
create table if not exists tracks (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text default '',
  price text default '',
  program_id uuid references programs(id) on delete set null,
  meal_template_id uuid references plan_templates(id) on delete set null,
  habits_template_id uuid references plan_templates(id) on delete set null,
  supps_template_id uuid references plan_templates(id) on delete set null,
  cardio_template_id uuid references plan_templates(id) on delete set null,
  scale_meals boolean not null default true,
  created_at timestamptz default now()
);
alter table tracks enable row level security;
drop policy if exists "coach manages tracks" on tracks;
create policy "coach manages tracks" on tracks for all using (is_coach()) with check (is_coach());
-- Which track a client is on (blank = 1:1 coaching).
alter table profiles add column if not exists track_id uuid references tracks(id) on delete set null;
drop policy if exists "client reads own track" on tracks;
create policy "client reads own track" on tracks for select using (exists (select 1 from profiles p where p.id = auth.uid() and p.track_id = tracks.id));

-- ===== EVENT COUNTDOWN + PEAK WEEK (Update 104) =====
-- Safe to re-run. Needs Update 91's SQL (peak / reverse / diet break phases).
alter table profiles add column if not exists event_name text default '';
alter table profiles add column if not exists event_date date;

-- ===== PUSH NOTIFICATIONS (Update 106) =====
-- Safe to re-run.

-- One row per phone/browser that said yes to notifications.
create table if not exists push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  device text default '',
  created_at timestamptz default now(),
  last_ok_at timestamptz
);
alter table push_subscriptions enable row level security;
drop policy if exists "users manage own push subscriptions" on push_subscriptions;
create policy "users manage own push subscriptions" on push_subscriptions for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create index if not exists push_subscriptions_user on push_subscriptions (user_id);

-- What each person wants to be nudged about (clients and coach).
create table if not exists reminder_prefs (
  user_id uuid primary key references profiles(id) on delete cascade,
  workout boolean not null default true,     -- morning: today's session
  food boolean not null default true,        -- evening: no food logged
  habits boolean not null default true,      -- evening: habits left
  checkin boolean not null default true,     -- check-in due / overdue (coach: new check-ins)
  messages boolean not null default true,    -- new message
  slipping boolean not null default true,    -- coach only: clients going quiet
  updated_at timestamptz default now()
);
alter table reminder_prefs enable row level security;
drop policy if exists "users manage own reminder prefs" on reminder_prefs;
create policy "users manage own reminder prefs" on reminder_prefs for all using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "coach reads reminder prefs" on reminder_prefs;
create policy "coach reads reminder prefs" on reminder_prefs for select using (is_coach());

-- When someone last opened the app (for "going quiet" alerts).
alter table profiles add column if not exists last_seen_at timestamptz;
-- ===== CLIENT PROFILE EDITING (Update 107) =====
-- Safe to re-run.

alter table profiles add column if not exists phone text default '';

-- Clients may only change their own personal details. Everything the coach
-- controls (role, macros, phase, check-in day, status, payments, program track,
-- event, targets...) is quietly kept as it was if a client tries to change it.
-- The coach, and server jobs (no signed-in user), can still change anything.
create or replace function public.guard_client_profile_update()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  editable text[] := array['full_name','phone','age','height_in','sex','goal','limitations','last_seen_at'];
begin
  if auth.uid() is null or is_coach() then return new; end if;
  new := jsonb_populate_record(new, to_jsonb(old) - editable);
  return new;
end $$;

drop trigger if exists guard_client_profile_update on profiles;
create trigger guard_client_profile_update
  before update on profiles
  for each row execute function public.guard_client_profile_update();
-- ===== PROFILE PHOTOS (Update 109) =====
-- Safe to re-run.

alter table profiles add column if not exists avatar_url text;

-- Photos live in an "avatars" bucket, one folder per person. Each file name is
-- random, so links can't be guessed; only the owner (or the coach) can add,
-- replace or delete.
insert into storage.buckets (id, name, public) values ('avatars', 'avatars', true)
  on conflict (id) do nothing;
drop policy if exists "upload own avatar" on storage.objects;
create policy "upload own avatar" on storage.objects for insert
  with check (bucket_id = 'avatars' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_coach()));
drop policy if exists "replace own avatar" on storage.objects;
create policy "replace own avatar" on storage.objects for update
  using (bucket_id = 'avatars' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_coach()));
drop policy if exists "delete own avatar" on storage.objects;
create policy "delete own avatar" on storage.objects for delete
  using (bucket_id = 'avatars' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_coach()));
drop policy if exists "read avatars" on storage.objects;
create policy "read avatars" on storage.objects for select
  using (bucket_id = 'avatars');

-- Let clients save their own photo (adds avatar_url to the fields a client may change).
create or replace function public.guard_client_profile_update()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  editable text[] := array['full_name','phone','age','height_in','sex','goal','limitations','last_seen_at','avatar_url'];
begin
  if auth.uid() is null or is_coach() then return new; end if;
  new := jsonb_populate_record(new, to_jsonb(old) - editable);
  return new;
end $$;
-- ===== CLIENT SIGN-UP LINK (Update 112) =====
-- Safe to re-run.

-- One shared join code. Anyone with /join/<code> can create a client account.
-- Change it any time from the Clients page; the old link stops working.
create table if not exists join_link (
  id int primary key default 1 check (id = 1),
  code text not null,
  enabled boolean not null default true,
  updated_at timestamptz default now()
);
insert into join_link (id, code)
  values (1, 'WH-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6)))
  on conflict (id) do nothing;
alter table join_link enable row level security;
drop policy if exists "coach manages join link" on join_link;
create policy "coach manages join link" on join_link for all using (is_coach()) with check (is_coach());

-- ===== ADHERENCE TIERS + QUICK CHECK-IN (Update 122) =====
alter table profiles add column if not exists adherence_tier int check (adherence_tier in (1, 2, 3));
alter table profiles add column if not exists tier_since date;
alter table profiles alter column adherence_tier set default 3;
alter table profiles alter column tier_since set default current_date;
alter table daily_logs add column if not exists quick_checkin_at timestamptz;
alter table daily_logs add column if not exists note text;

-- ===== DEFAULT WEEKLY CHECK-IN FORM (Update 123) =====
-- see migration_update123_default_checkin.sql (adds is_default, body_prev/body_now question types, client read policies, seeds the form)

-- ===== WARM-UP / COOL-DOWN LIBRARY (Update 124) =====
create table if not exists routine_library (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'warmup' check (kind in ('warmup', 'cooldown')),
  name text not null,
  body text not null default '',
  video_url text not null default '',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create unique index if not exists routine_library_kind_name on routine_library (kind, lower(name));
alter table routine_library enable row level security;
create policy "coach manages routines" on routine_library for all using (is_coach()) with check (is_coach());

-- ===== CONDITIONING SESSIONS (Update 125) =====
-- see migration_update125_conditioning.sql: program_days.track also allows
-- 'conditioning', workout_logs.session_track tags each log with its session
-- type, and session_moves lets a client move a conditioning session within its week.
alter table program_days drop constraint if exists program_days_track_check;
alter table program_days add constraint program_days_track_check check (track in ('exercise', 'lifestyle', 'conditioning'));
alter table workout_logs add column if not exists session_track text not null default 'exercise'
  check (session_track in ('exercise', 'lifestyle', 'conditioning'));
create table if not exists session_moves (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  day_id uuid not null references program_days(id) on delete cascade,
  from_date date not null,
  to_date date not null,
  created_at timestamptz default now(),
  unique (client_id, day_id, from_date),
  check (to_date between from_date - 6 and from_date + 6)
);
create index if not exists session_moves_client_dates on session_moves (client_id, to_date);
alter table session_moves enable row level security;
create policy "coach manages session moves" on session_moves for all using (is_coach()) with check (is_coach());
create policy "client manages own session moves" on session_moves for all using (client_id = auth.uid()) with check (client_id = auth.uid());
grant select, insert, update, delete on session_moves to authenticated;

-- ===== UNREAD MESSAGES (Update 134) =====
create or replace function mark_messages_read(other_id uuid)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare n int;
begin
  update messages set read_at = now()
   where recipient_id = auth.uid() and sender_id = other_id and read_at is null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function mark_messages_read(uuid) from public, anon;
grant execute on function mark_messages_read(uuid) to authenticated;
create index if not exists messages_unread_idx on messages (recipient_id, sender_id) where read_at is null;

-- ===== GROUP CHATS (Update 137) =====
create table if not exists message_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  created_by uuid references profiles(id) on delete set null,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists message_group_members (
  group_id uuid not null references message_groups(id) on delete cascade,
  profile_id uuid not null references profiles(id) on delete cascade,
  added_at timestamptz not null default now(),
  -- everything after this is unread for this member
  last_read_at timestamptz not null default now(),
  primary key (group_id, profile_id)
);
create index if not exists message_group_members_profile_idx on message_group_members (profile_id);

create table if not exists group_messages (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references message_groups(id) on delete cascade,
  sender_id uuid not null references profiles(id) on delete cascade,
  body text not null default '',
  msg_type text not null default 'text' check (msg_type in ('text','audio','file')),
  file_path text,     -- in the group-files bucket: <group id>/<sender id>/<file>
  file_name text,
  created_at timestamptz not null default now()
);
create index if not exists group_messages_group_idx on group_messages (group_id, created_at);

-- Membership check used by every policy below. security definer so the
-- policy on message_group_members can call it without recursing into itself.
create or replace function public.is_group_member(gid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from message_group_members where group_id = gid and profile_id = auth.uid())
$$;
revoke all on function public.is_group_member(uuid) from public, anon;
grant execute on function public.is_group_member(uuid) to authenticated;

alter table message_groups enable row level security;
alter table message_group_members enable row level security;
alter table group_messages enable row level security;

drop policy if exists "coach manages groups" on message_groups;
drop policy if exists "members read their groups" on message_groups;
create policy "coach manages groups" on message_groups for all using (is_coach()) with check (is_coach());
create policy "members read their groups" on message_groups for select using (is_group_member(id));

drop policy if exists "coach manages group members" on message_group_members;
drop policy if exists "members see who is in their groups" on message_group_members;
create policy "coach manages group members" on message_group_members for all using (is_coach()) with check (is_coach());
create policy "members see who is in their groups" on message_group_members for select using (is_group_member(group_id));

drop policy if exists "coach reads all group messages" on group_messages;
drop policy if exists "members read group messages" on group_messages;
drop policy if exists "members post to open groups" on group_messages;
drop policy if exists "sender or coach deletes group messages" on group_messages;
create policy "coach reads all group messages" on group_messages for select using (is_coach());
create policy "members read group messages" on group_messages for select using (is_group_member(group_id));
create policy "members post to open groups" on group_messages for insert with check (
  sender_id = auth.uid()
  and (is_coach() or is_group_member(group_id))
  and exists (select 1 from message_groups g where g.id = group_id and not g.archived)
);
create policy "sender or coach deletes group messages" on group_messages for delete using (sender_id = auth.uid() or is_coach());

-- Names and photos of the people in a group. Clients can't read other clients'
-- profiles, so this hands back just name + photo, and only for groups the
-- caller is in (the coach sees any group).
create or replace function public.group_member_profiles(gid uuid)
returns table (id uuid, full_name text, avatar_url text, role text)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, p.avatar_url, p.role
    from message_group_members m join profiles p on p.id = m.profile_id
   where m.group_id = gid and (is_coach() or is_group_member(gid))
   order by p.role, p.full_name
$$;
revoke all on function public.group_member_profiles(uuid) from public, anon;
grant execute on function public.group_member_profiles(uuid) to authenticated;

-- One row per group the caller belongs to (coach: every group), with unread
-- count and the newest message, for the thread list and the nav badge.
create or replace function public.my_groups()
returns table (id uuid, name text, archived boolean, member_count int, unread int, last_at timestamptz, last_body text)
language sql stable security definer set search_path = public as $$
  select g.id, g.name, g.archived,
         (select count(*)::int from message_group_members mm where mm.group_id = g.id),
         coalesce((select count(*)::int from group_messages gm
                    where gm.group_id = g.id and gm.sender_id <> auth.uid()
                      and me.profile_id is not null and gm.created_at > me.last_read_at), 0),
         last.created_at, last.body
    from message_groups g
    left join message_group_members me on me.group_id = g.id and me.profile_id = auth.uid()
    left join lateral (select gm.created_at, gm.body from group_messages gm
                        where gm.group_id = g.id order by gm.created_at desc limit 1) last on true
   where me.profile_id is not null or is_coach()
   order by coalesce(last.created_at, g.created_at) desc
$$;
revoke all on function public.my_groups() from public, anon;
grant execute on function public.my_groups() to authenticated;

-- Members can't update their membership row (that would let them edit other
-- columns), so reading a group goes through this.
create or replace function public.mark_group_read(gid uuid)
returns void language sql security definer set search_path = public as $$
  update message_group_members set last_read_at = now() where group_id = gid and profile_id = auth.uid()
$$;
revoke all on function public.mark_group_read(uuid) from public, anon;
grant execute on function public.mark_group_read(uuid) to authenticated;

do $$ begin
  alter publication supabase_realtime add table group_messages;
exception when duplicate_object then null; end $$;

-- Voice notes and files sent in a group. Private bucket; the first folder is
-- the group id, the second is the sender. Only members (and the coach) can
-- upload to or open a group's files.
insert into storage.buckets (id, name, public, file_size_limit)
values ('group-files', 'group-files', false, 52428800)
on conflict (id) do nothing;

drop policy if exists "group members upload group files" on storage.objects;
drop policy if exists "group members read group files" on storage.objects;
create policy "group members upload group files" on storage.objects for insert with check (
  bucket_id = 'group-files'
  and (storage.foldername(name))[2] = auth.uid()::text
  and (public.is_coach() or exists (
    select 1 from public.message_group_members m
     where m.group_id::text = (storage.foldername(name))[1] and m.profile_id = auth.uid()))
);
create policy "group members read group files" on storage.objects for select using (
  bucket_id = 'group-files'
  and (public.is_coach() or exists (
    select 1 from public.message_group_members m
     where m.group_id::text = (storage.foldername(name))[1] and m.profile_id = auth.uid()))
);

-- ===== COMMUNITY MEDIA + POLLS (Update 138) =====
alter table community_posts alter column body set default '';
alter table community_posts add column if not exists media jsonb not null default '[]';
alter table community_posts add column if not exists post_type text not null default 'post';
alter table community_posts add column if not exists poll_closed boolean not null default false;
do $$ begin
  alter table community_posts add constraint community_posts_type_chk check (post_type in ('post','poll'));
exception when duplicate_object then null; end $$;

alter table community_comments alter column body set default '';
alter table community_comments add column if not exists media jsonb not null default '[]';

-- Only the coach posts polls; anyone signed in posts everything else.
drop policy if exists "everyone signed in creates own posts" on community_posts;
create policy "everyone signed in creates own posts" on community_posts for insert
  with check (author_id = auth.uid() and (post_type = 'post' or is_coach()));
-- The coach can close/reopen a poll (and edit any post).
drop policy if exists "coach updates posts" on community_posts;
create policy "coach updates posts" on community_posts for update using (is_coach()) with check (is_coach());

create table if not exists community_poll_options (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references community_posts(id) on delete cascade,
  label text not null check (length(trim(label)) between 1 and 120),
  position int not null default 0
);
create index if not exists community_poll_options_post_idx on community_poll_options (post_id, position);

-- One vote per person per poll; changing your vote replaces it.
create table if not exists community_poll_votes (
  post_id uuid not null references community_posts(id) on delete cascade,
  option_id uuid not null references community_poll_options(id) on delete cascade,
  voter_id uuid not null references profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, voter_id)
);

alter table community_poll_options enable row level security;
alter table community_poll_votes enable row level security;

drop policy if exists "signed in reads poll options" on community_poll_options;
drop policy if exists "coach manages poll options" on community_poll_options;
create policy "signed in reads poll options" on community_poll_options for select using (auth.role() = 'authenticated');
create policy "coach manages poll options" on community_poll_options for all using (is_coach()) with check (is_coach());

drop policy if exists "signed in reads poll votes" on community_poll_votes;
drop policy if exists "vote on open polls" on community_poll_votes;
drop policy if exists "remove own vote" on community_poll_votes;
create policy "signed in reads poll votes" on community_poll_votes for select using (auth.role() = 'authenticated');
create policy "vote on open polls" on community_poll_votes for insert with check (
  voter_id = auth.uid()
  and exists (select 1 from community_poll_options o join community_posts p on p.id = o.post_id
               where o.id = option_id and o.post_id = community_poll_votes.post_id
                 and p.post_type = 'poll' and not p.poll_closed)
);
create policy "remove own vote" on community_poll_votes for delete using (voter_id = auth.uid());

-- Changing a vote in one step (delete old + insert new), so it can't leave
-- someone with no vote halfway through.
create or replace function public.cast_poll_vote(pid uuid, oid uuid)
returns void language plpgsql security invoker set search_path = public as $$
begin
  delete from community_poll_votes where post_id = pid and voter_id = auth.uid();
  insert into community_poll_votes (post_id, option_id, voter_id) values (pid, oid, auth.uid());
end $$;
revoke all on function public.cast_poll_vote(uuid, uuid) from public, anon;
grant execute on function public.cast_poll_vote(uuid, uuid) to authenticated;

-- Names and photos for the feed. Clients can't read other clients' profiles,
-- which is why posts showed "Athlete"; this returns only name + photo, and
-- only for people who aren't archived.
create or replace function public.community_profiles()
returns table (id uuid, full_name text, avatar_url text, role text)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, p.avatar_url, p.role from profiles p
   where auth.role() = 'authenticated' and coalesce(p.status, 'active') <> 'exited'
$$;
revoke all on function public.community_profiles() from public, anon;
grant execute on function public.community_profiles() to authenticated;

do $$ begin alter publication supabase_realtime add table community_poll_votes;
exception when duplicate_object then null; end $$;

-- Photos, GIFs, short videos and voice notes. Private bucket: signed-in members
-- can view; you upload only into your own folder; the author or coach deletes.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('community-media', 'community-media', false, 52428800, array['image/*','video/*','audio/*'])
on conflict (id) do nothing;

drop policy if exists "upload own community media" on storage.objects;
drop policy if exists "signed in views community media" on storage.objects;
drop policy if exists "author or coach deletes community media" on storage.objects;
create policy "upload own community media" on storage.objects for insert
  with check (bucket_id = 'community-media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "signed in views community media" on storage.objects for select
  using (bucket_id = 'community-media' and auth.role() = 'authenticated');
create policy "author or coach deletes community media" on storage.objects for delete
  using (bucket_id = 'community-media' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_coach()));

-- ===== ANNOUNCEMENTS (Update 139) =====
create table if not exists announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 120),
  body text not null default '',
  link_url text,                       -- optional "Open" button (event page, booking link…)
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,              -- null = stays until ended or everyone has seen it
  ended_at timestamptz                 -- coach took it down early
);
create index if not exists announcements_created_idx on announcements (created_at desc);

create table if not exists announcement_reads (
  announcement_id uuid not null references announcements(id) on delete cascade,
  profile_id uuid not null references profiles(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (announcement_id, profile_id)
);

alter table announcements enable row level security;
alter table announcement_reads enable row level security;

drop policy if exists "coach manages announcements" on announcements;
drop policy if exists "clients read live announcements" on announcements;
create policy "coach manages announcements" on announcements for all using (is_coach()) with check (is_coach());
create policy "clients read live announcements" on announcements for select
  using (auth.role() = 'authenticated' and ended_at is null and (expires_at is null or expires_at > now()));

drop policy if exists "coach reads all announcement reads" on announcement_reads;
drop policy if exists "read own announcement reads" on announcement_reads;
drop policy if exists "mark live announcement seen" on announcement_reads;
create policy "coach reads all announcement reads" on announcement_reads for select using (is_coach());
create policy "read own announcement reads" on announcement_reads for select using (profile_id = auth.uid());
create policy "mark live announcement seen" on announcement_reads for insert with check (
  profile_id = auth.uid()
  and exists (select 1 from announcements a where a.id = announcement_id
               and a.ended_at is null and (a.expires_at is null or a.expires_at > now()))
);

do $$ begin alter publication supabase_realtime add table announcements;
exception when duplicate_object then null; end $$;

-- Update 140: call & task reminders
-- Run once in the Supabase SQL Editor before merging. Safe to re-run.
--
-- Calls booked on the Calls page and timed tasks on Home get a push
-- notification a set number of minutes before they start, with the call link
-- one tap away. The coach also gets a short "Today" rundown each morning.

-- Tasks can now have a time, a link (Zoom, Meet, a doc...) and a reminder.
alter table coach_tasks add column if not exists due_time time;
alter table coach_tasks add column if not exists link text not null default '';
alter table coach_tasks add column if not exists remind_minutes int;     -- null = no push
do $$ begin
  alter table coach_tasks add constraint coach_tasks_remind_range check (remind_minutes is null or remind_minutes between 0 and 240);
exception when duplicate_object then null; end $$;

-- Per-person call reminder settings (coach and clients each choose).
alter table reminder_prefs add column if not exists calls boolean not null default true;
alter table reminder_prefs add column if not exists call_lead_minutes int not null default 15;
do $$ begin
  alter table reminder_prefs add constraint reminder_prefs_call_lead_range check (call_lead_minutes between 0 and 120);
exception when duplicate_object then null; end $$;

-- What has already been sent, so a reminder fires once even though the job
-- runs every 5 minutes. The server claims a row before sending; if two runs
-- overlap, only one of them gets the row.
create table if not exists agenda_sends (
  kind text not null check (kind in ('call','task','digest')),
  item_id uuid not null,
  user_id uuid not null references profiles(id) on delete cascade,
  for_date date not null,
  sent_at timestamptz not null default now(),
  primary key (kind, item_id, user_id, for_date)
);
alter table agenda_sends enable row level security;
-- No policies on purpose: only the server (service role) reads or writes it.
create index if not exists agenda_sends_sent_idx on agenda_sends (sent_at);

-- Update 147: fix steps links not saving
-- Run once in the Supabase SQL Editor. Safe to re-run.
-- The profile guard (Update 107) quietly undoes client changes to coach-controlled
-- profile columns, which included steps_token, so links were shown but never
-- saved. Links now live in their own table that only this function writes.
create table if not exists steps_tokens (
  user_id uuid primary key references profiles(id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now()
);
alter table steps_tokens enable row level security;
-- No policies on purpose: only my_steps_token() and the server touch it.

create or replace function my_steps_token(rotate boolean default false)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare tok text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select token into tok from steps_tokens where user_id = auth.uid();
  if tok is null or rotate then
    tok := encode(extensions.gen_random_bytes(18), 'hex');
    insert into steps_tokens (user_id, token) values (auth.uid(), tok)
      on conflict (user_id) do update set token = excluded.token, created_at = now();
  end if;
  return tok;
end $$;
revoke all on function my_steps_token(boolean) from public, anon;
grant execute on function my_steps_token(boolean) to authenticated;
-- Update 158: one-tap check-in texts (see migration_update158_checkin_texts.sql)
-- checkin_texts: which clients the coach tapped "Text" for, per day and slot,
-- so the list ticks off the same on his phone and his computer.

create table if not exists checkin_text_settings (
  id int primary key default 1 check (id = 1),
  morning_text text not null default '',
  evening_text text not null default '',
  late_text text not null default '',
  updated_at timestamptz not null default now()
);
insert into checkin_text_settings (id) values (1) on conflict (id) do nothing;
alter table checkin_text_settings enable row level security;
drop policy if exists "coach manages text settings" on checkin_text_settings;
create policy "coach manages text settings" on checkin_text_settings for all using (is_coach()) with check (is_coach());
grant select, insert, update on checkin_text_settings to authenticated;

create table if not exists checkin_texts (
  client_id uuid not null references profiles(id) on delete cascade,
  for_date date not null,
  slot text not null check (slot in ('morning', 'evening')),
  texted_at timestamptz not null default now(),
  primary key (client_id, for_date, slot)
);
alter table checkin_texts enable row level security;
drop policy if exists "coach manages check-in texts" on checkin_texts;
create policy "coach manages check-in texts" on checkin_texts for all using (is_coach()) with check (is_coach());
grant select, insert, update, delete on checkin_texts to authenticated;
create index if not exists checkin_texts_date_idx on checkin_texts (for_date);

-- ===== CHECK-IN LOCK (Update 159) =====
-- Safe to re-run. Coach-controlled; the profile guard keeps clients from changing it.
alter table profiles add column if not exists checkin_lock boolean not null default false;

-- ===== SESSION FEEL (Update 169) =====
-- One answer per client, per session, per day: effort 1-10 and an optional
-- note. The coach sees them on the weekly review and the AI check-in reads them.
create table if not exists session_feedback (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  day_id uuid references program_days(id) on delete set null,
  day_label text not null default '',
  session_date date not null,
  rpe int not null check (rpe between 1 and 10),
  note text not null default '' check (length(note) <= 500),
  created_at timestamptz not null default now(),
  unique (client_id, day_id, session_date)
);
create index if not exists session_feedback_client_date_idx on session_feedback (client_id, session_date desc);
alter table session_feedback enable row level security;
drop policy if exists "client manages own session feedback" on session_feedback;
drop policy if exists "coach reads session feedback" on session_feedback;
create policy "client manages own session feedback" on session_feedback for all using (client_id = auth.uid()) with check (client_id = auth.uid());
create policy "coach reads session feedback" on session_feedback for select using (is_coach());
grant select, insert, update, delete on session_feedback to authenticated;

-- ===== LIBRARY MERGE (Update 171) =====
create or replace function public.merge_library_exercises(p_keep uuid, p_drop uuid[], p_name text default null)
returns int language plpgsql security definer set search_path = public as $$
declare d uuid[]; n int;
begin
  if not is_coach() then raise exception 'Coach only'; end if;
  if not exists (select 1 from exercise_library where id = p_keep) then raise exception 'Exercise to keep not found'; end if;
  select array_agg(x) into d from unnest(coalesce(p_drop, '{}')) x where x is not null and x <> p_keep;
  if d is null then return 0; end if;

  -- fill in what the kept entry is missing, from the first duplicate that has it
  update exercise_library k set
    video_url = coalesce(nullif(k.video_url, ''), (select video_url from exercise_library where id = any(d) and coalesce(video_url, '') <> '' order by created_at limit 1), k.video_url),
    icon_url  = coalesce(nullif(k.icon_url, ''),  (select icon_url  from exercise_library where id = any(d) and coalesce(icon_url, '')  <> '' order by created_at limit 1), k.icon_url),
    notes     = coalesce(nullif(k.notes, ''),     (select notes     from exercise_library where id = any(d) and coalesce(notes, '')     <> '' order by created_at limit 1), k.notes),
    category  = coalesce(nullif(k.category, ''),  (select category  from exercise_library where id = any(d) and coalesce(category, '')  <> '' order by created_at limit 1), k.category)
  where k.id = p_keep;

  -- swap links: point them at the kept entry, skip ones it already has and self-links
  insert into exercise_alternatives (library_id, alt_id, position)
    select distinct on (lib, alt) lib, alt, pos from (
      select case when library_id = any(d) then p_keep else library_id end lib,
             case when alt_id = any(d) then p_keep else alt_id end alt, position pos
      from exercise_alternatives where library_id = any(d) or alt_id = any(d)) s
    where lib <> alt
  on conflict (library_id, alt_id) do nothing;
  delete from exercise_alternatives where library_id = any(d) or alt_id = any(d);

  -- clients' swap history keeps pointing at a real Library entry
  update exercise_swaps set alt_library_id = p_keep where alt_library_id = any(d);

  delete from exercise_library where id = any(d);
  get diagnostics n = row_count;
  if coalesce(trim(p_name), '') <> '' then update exercise_library set name = trim(p_name) where id = p_keep; end if;
  return n;
end $$;
revoke all on function public.merge_library_exercises(uuid, uuid[], text) from public, anon;
grant execute on function public.merge_library_exercises(uuid, uuid[], text) to authenticated;

-- ===== AI VOICE (Update 161) =====
create table if not exists coach_voice (
  id int primary key default 1 check (id = 1),
  guide text not null default '',
  updated_at timestamptz not null default now()
);
insert into coach_voice (id) values (1) on conflict (id) do nothing;
alter table coach_voice enable row level security;
drop policy if exists "coach manages voice" on coach_voice;
create policy "coach manages voice" on coach_voice for all using (is_coach()) with check (is_coach());
grant select, insert, update on coach_voice to authenticated;

create table if not exists ai_replies (
  id uuid primary key default gen_random_uuid(),
  checkin_id uuid references checkins(id) on delete set null,
  client_id uuid not null references profiles(id) on delete cascade,
  draft text not null,
  sent text not null,
  channel text not null default 'feedback' check (channel in ('feedback', 'message')),
  created_at timestamptz not null default now()
);
create index if not exists ai_replies_created_idx on ai_replies (created_at desc);
create index if not exists ai_replies_client_idx on ai_replies (client_id, created_at desc);
alter table ai_replies enable row level security;
drop policy if exists "coach manages ai replies" on ai_replies;
create policy "coach manages ai replies" on ai_replies for all using (is_coach()) with check (is_coach());
grant select, insert on ai_replies to authenticated;

-- ===== ERROR LOG (Update 167) =====
-- Phones report crashes and script errors here; the coach sees them grouped on
-- the Problems page. Nothing personal beyond who it happened to and on which
-- screen.
create table if not exists app_errors (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references profiles(id) on delete set null,
  message text not null,
  stack text not null default '',
  path text not null default '',
  device text not null default '',
  kind text not null default 'error' check (kind in ('error', 'crash', 'promise')),
  resolved boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists app_errors_created_idx on app_errors (created_at desc);
create index if not exists app_errors_open_idx on app_errors (message) where not resolved;
alter table app_errors enable row level security;
drop policy if exists "coach manages app errors" on app_errors;
create policy "coach manages app errors" on app_errors for all using (is_coach()) with check (is_coach());
grant select, update, delete on app_errors to authenticated;

-- Anyone signed in (or on the login page) can report, but only through this,
-- which trims everything and caps how many one phone can send in an hour.
create or replace function public.log_app_error(p_message text, p_stack text default '', p_path text default '', p_device text default '', p_kind text default 'error')
returns void language plpgsql security definer set search_path = public as $$
declare recent int; cap int;
begin
  if coalesce(trim(p_message), '') = '' then return; end if;
  select count(*) into recent from app_errors
   where created_at > now() - interval '1 hour'
     and (profile_id = auth.uid() or (auth.uid() is null and profile_id is null));
  cap := 30;
  if auth.uid() is null then cap := 200; end if;
  if recent >= cap then return; end if;
  insert into app_errors (profile_id, message, stack, path, device, kind)
  values (auth.uid(), left(p_message, 500), left(coalesce(p_stack, ''), 4000), left(coalesce(p_path, ''), 200), left(coalesce(p_device, ''), 300),
          (case when p_kind in ('error', 'crash', 'promise') then p_kind else 'error' end));
end $$;
revoke all on function public.log_app_error(text, text, text, text, text) from public;
grant execute on function public.log_app_error(text, text, text, text, text) to anon, authenticated;

-- ===== TRAINING DAYS (Update 164) =====
alter table program_assignments add column if not exists day_map jsonb;

-- Only a JSON object of "1"-"7" → 1-7, so a bad value can't break schedules.
create or replace function public.valid_day_map(m jsonb) returns boolean
language sql immutable as $$
  select m is null or (
    jsonb_typeof(m) = 'object'
    and not exists (
      select 1 from jsonb_each(m) e
      where e.key !~ '^[1-7]$'
         or jsonb_typeof(e.value) <> 'number'
         or (e.value::text)::numeric not in (1, 2, 3, 4, 5, 6, 7)
    )
  )
$$;
alter table program_assignments drop constraint if exists program_assignments_day_map_check;
alter table program_assignments add constraint program_assignments_day_map_check check (valid_day_map(day_map));

-- Clients can't update program_assignments (coach-only), so they change their
-- days through this, which only ever touches their own row and only day_map.
create or replace function public.set_my_training_days(new_map jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if new_map is not null and jsonb_typeof(new_map) = 'object' and new_map = '{}'::jsonb then new_map := null; end if;
  if not valid_day_map(new_map) then raise exception 'Invalid training days'; end if;
  update program_assignments set day_map = new_map where client_id = auth.uid();
  if not found then raise exception 'No program assigned'; end if;
end $$;
revoke all on function public.set_my_training_days(jsonb) from public, anon;
grant execute on function public.set_my_training_days(jsonb) to authenticated;

-- ===== GROUP OFFER (Update 166) =====
--
-- Group members sign up themselves at /start, pay through Stripe, and get a
-- self-run program: their track's program, logging, food, steps, the daily
-- quick check-in, Community and member group chats. No weekly check-ins, form
-- checks, calls or direct messages with the coach.

-- ---- who is a group member, and their billing state -----------------------
alter table profiles add column if not exists plan text not null default 'coaching';
alter table profiles drop constraint if exists profiles_plan_check;
alter table profiles add constraint profiles_plan_check check (plan in ('coaching', 'group'));
-- pending = signed up, not paid yet; active; past_due = a payment failed and
-- Stripe is retrying (still has access); canceled = no access
alter table profiles add column if not exists group_status text;
alter table profiles drop constraint if exists profiles_group_status_check;
alter table profiles add constraint profiles_group_status_check check (group_status is null or group_status in ('pending', 'active', 'past_due', 'canceled'));
alter table profiles add column if not exists group_status_at timestamptz;      -- time of the Stripe event it came from
alter table profiles add column if not exists group_track_id uuid references tracks(id) on delete set null;
alter table profiles add column if not exists group_joined_at timestamptz;
alter table profiles add column if not exists group_period_end timestamptz;     -- paid through
alter table profiles add column if not exists group_cancel_at_period_end boolean not null default false;
alter table profiles add column if not exists stripe_customer_id text;
alter table profiles add column if not exists stripe_subscription_id text;
create index if not exists profiles_plan_idx on profiles (plan);
create unique index if not exists profiles_stripe_sub_idx on profiles (stripe_subscription_id) where stripe_subscription_id is not null;
-- (clients still can't edit any of these: the profile guard only lets them
-- change their own personal details)

-- ---- which tracks are sold in the group offer ------------------------------
alter table tracks add column if not exists group_offer boolean not null default false;
alter table tracks add column if not exists group_position int not null default 0;
alter table tracks add column if not exists chat_group_id uuid references message_groups(id) on delete set null;

-- ---- helpers for the policies below -----------------------------------------
create or replace function public.is_group_plan(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = uid and plan = 'group')
$$;
-- a group member who isn't paid up (never paid, or canceled)
create or replace function public.group_locked(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = uid and plan = 'group' and coalesce(group_status, 'pending') not in ('active', 'past_due'))
$$;
grant execute on function public.is_group_plan(uuid) to authenticated;
grant execute on function public.group_locked(uuid) to authenticated;

-- ---- enforce it in the database, not just the screens ----------------------
-- RESTRICTIVE policies are ANDed with the existing ones, so these only ever
-- take access away from group members; the coach and 1:1 clients are untouched.

-- 1:1-only features: direct messages, weekly check-ins, form checks, calls
drop policy if exists "group members cannot message coach" on messages;
create policy "group members cannot message coach" on messages as restrictive for insert
  with check (is_coach() or not is_group_plan(auth.uid()));
drop policy if exists "group members no weekly checkins" on checkins;
create policy "group members no weekly checkins" on checkins as restrictive for insert
  with check (is_coach() or not is_group_plan(auth.uid()));
drop policy if exists "group members no form checks" on form_checks;
create policy "group members no form checks" on form_checks as restrictive for insert
  with check (is_coach() or not is_group_plan(auth.uid()));
do $$ begin
  if to_regclass('public.bookings') is not null then
    execute 'drop policy if exists "group members no calls" on bookings';
    execute 'create policy "group members no calls" on bookings as restrictive for insert with check (is_coach() or not is_group_plan(auth.uid()))';
  end if;
end $$;

-- the program itself (and logging) only while paid up
drop policy if exists "paid group members only (days)" on program_days;
create policy "paid group members only (days)" on program_days as restrictive for select
  using (is_coach() or not group_locked(auth.uid()));
drop policy if exists "paid group members only (exercises)" on program_exercises;
create policy "paid group members only (exercises)" on program_exercises as restrictive for select
  using (is_coach() or not group_locked(auth.uid()));
drop policy if exists "paid group members only (logging)" on workout_logs;
create policy "paid group members only (logging)" on workout_logs as restrictive for insert
  with check (is_coach() or not group_locked(auth.uid()));
drop policy if exists "paid group members only (log edits)" on workout_logs;
create policy "paid group members only (log edits)" on workout_logs as restrictive for update
  using (is_coach() or not group_locked(auth.uid()));

-- ===== ASSISTANT (VA) ACCOUNTS (Update 179) =====
--
-- An assistant gets their own login and can do everything the coach can,
-- EXCEPT create or change programs or the exercise/conditioning/lifestyle/
-- warm-up libraries (they can still view them, and assign programs to clients).
--
-- How it works:
--   * profiles.role gains 'assistant'. is_coach() now also returns true for an
--     ACTIVE assistant, so every existing coach permission carries over.
--   * Program and library tables get a trigger that refuses any insert/update/
--     delete from an assistant. A trigger (not just a policy) so it also holds
--     inside coach-only database functions, which run with elevated rights.
--   * Assistants work the coach's inbox: anything they send to clients
--     (messages, group chat, form-check replies, community posts) goes out
--     from the coach's account so threads stay in one place, and the row
--     records who really sent it (sent_by / sent_by_name).
--   * Only the head coach can change roles, edit the coach's or a team
--     member's account, or change their login email/password.
--   * Deactivating an assistant (status 'exited') cuts access on their very
--     next request.

-- ---- 1. the role ------------------------------------------------------------
do $fn$ declare c text; begin
  for c in select conname from pg_constraint
            where conrelid = 'public.profiles'::regclass and contype = 'c'
              and pg_get_constraintdef(oid) ilike '%role%' and pg_get_constraintdef(oid) ilike '%coach%'
  loop execute format('alter table public.profiles drop constraint %I', c); end loop;
end $fn$;
alter table profiles add constraint profiles_role_check check (role in ('coach', 'client', 'assistant'));

-- ---- 2. who is who ---------------------------------------------------------
create or replace function public.is_head_coach()
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (select 1 from profiles where id = auth.uid() and role = 'coach');
$fn$;

create or replace function public.is_assistant()
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (select 1 from profiles where id = auth.uid() and role = 'assistant' and coalesce(status, 'active') = 'active');
$fn$;

-- every existing "coach can..." rule now also covers an active assistant
create or replace function public.is_coach()
returns boolean language sql stable security definer set search_path = public as $fn$
  select exists (select 1 from profiles where id = auth.uid()
                  and (role = 'coach' or (role = 'assistant' and coalesce(status, 'active') = 'active')));
$fn$;

-- the head coach's account (the shared inbox assistants work from)
create or replace function public.coach_id()
returns uuid language sql stable security definer set search_path = public as $fn$
  select id from profiles where role = 'coach' order by created_at limit 1;
$fn$;

revoke all on function public.is_head_coach(), public.is_assistant(), public.coach_id() from public, anon;
grant execute on function public.is_head_coach(), public.is_assistant(), public.coach_id() to authenticated;

-- ---- 3. programs and libraries are view-only for assistants -----------------
create or replace function public.block_assistant_program_edits()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  if is_assistant() then
    raise exception 'View only: assistants cannot create or change programs or the library.'
      using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $fn$;

do $fn$ declare t text; begin
  foreach t in array array['programs', 'program_blocks', 'program_days', 'program_exercises',
                           'program_rotations', 'exercise_library', 'exercise_alternatives',
                           'conditioning_library', 'lifestyle_library', 'routine_library']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists assistant_view_only on public.%I', t);
      execute format('create trigger assistant_view_only before insert or update or delete on public.%I
                      for each row execute function public.block_assistant_program_edits()', t);
    end if;
  end loop;
end $fn$;

-- ---- 4. the shared inbox ---------------------------------------------------
-- who actually sent it, when it went out from the coach's account
do $fn$ declare t text; begin
  foreach t in array array['messages', 'group_messages', 'form_check_comments', 'community_posts', 'community_comments']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I add column if not exists sent_by uuid references profiles(id) on delete set null', t);
      execute format('alter table public.%I add column if not exists sent_by_name text', t);
    end if;
  end loop;
end $fn$;

-- An assistant's message goes out from the coach's account (so the client sees
-- one "Coach" thread) and is stamped with who really wrote it. Works whether the
-- app sends it as the assistant or as the coach. TG_ARGV[0] = the sender column.
create or replace function public.send_as_coach()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare col text := tg_argv[0]; j jsonb; cid uuid;
begin
  if not is_assistant() then return new; end if;
  cid := coach_id();
  j := to_jsonb(new);
  if cid is not null and (j ->> col)::uuid = auth.uid() then
    j := jsonb_set(j, array[col], to_jsonb(cid));
  end if;
  j := j || jsonb_build_object('sent_by', auth.uid(),
                               'sent_by_name', (select case when length(btrim(full_name)) > 0 then btrim(full_name) end from profiles where id = auth.uid()));
  new := jsonb_populate_record(new, j);
  return new;
end $fn$;

do $fn$ declare t text; c text; begin
  for t, c in select * from (values ('messages', 'sender_id'), ('group_messages', 'sender_id'),
                                    ('form_check_comments', 'sender_id'), ('community_posts', 'author_id'),
                                    ('community_comments', 'author_id')) v(t, c)
  loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists send_as_coach on public.%I', t);
      execute format('create trigger send_as_coach before insert on public.%I
                      for each row execute function public.send_as_coach(%L)', t, c);
    end if;
  end loop;
end $fn$;

-- assistants read and send in the coach's 1-on-1 threads
drop policy if exists "assistant reads coach inbox" on messages;
create policy "assistant reads coach inbox" on messages for select
  using (is_assistant() and (sender_id = coach_id() or recipient_id = coach_id()));
drop policy if exists "assistant sends as coach" on messages;
create policy "assistant sends as coach" on messages for insert
  with check (is_assistant() and sender_id = coach_id());

-- marking a thread read marks it read in the coach's inbox
create or replace function mark_messages_read(other_id uuid)
returns int language plpgsql security definer set search_path = public as $fn$
declare n int; me uuid := case when is_assistant() then coach_id() else auth.uid() end;
begin
  update messages set read_at = now()
   where recipient_id = me and sender_id = other_id and read_at is null;
  get diagnostics n = row_count;
  return n;
end $fn$;
revoke all on function mark_messages_read(uuid) from public, anon;
grant execute on function mark_messages_read(uuid) to authenticated;

drop policy if exists "assistant posts to groups as coach" on group_messages;
create policy "assistant posts to groups as coach" on group_messages for insert
  with check (is_assistant() and sender_id = coach_id()
              and exists (select 1 from message_groups g where g.id = group_id and not g.archived));

do $fn$ begin
  if to_regclass('public.form_check_comments') is not null then
    execute 'drop policy if exists "assistant replies to form checks as coach" on form_check_comments';
    execute 'create policy "assistant replies to form checks as coach" on form_check_comments for insert
             with check (is_assistant() and sender_id = coach_id())';
    execute 'drop policy if exists "assistant reads form check comments" on form_check_comments';
    execute 'create policy "assistant reads form check comments" on form_check_comments for select using (is_assistant())';
    execute 'drop policy if exists "assistant marks form check comments read" on form_check_comments';
    execute 'create policy "assistant marks form check comments read" on form_check_comments for update
             using (is_assistant()) with check (is_assistant())';
  end if;
end $fn$;

drop policy if exists "assistant posts to community as coach" on community_posts;
create policy "assistant posts to community as coach" on community_posts for insert
  with check (is_assistant() and author_id = coach_id());
drop policy if exists "assistant comments in community as coach" on community_comments;
create policy "assistant comments in community as coach" on community_comments for insert
  with check (is_assistant() and author_id = coach_id());

-- voice notes and attachments an assistant sends are filed under the coach's
-- folder, exactly like ones the coach sends, so clients can always open them
drop policy if exists "assistant uploads coach attachments" on storage.objects;
create policy "assistant uploads coach attachments" on storage.objects for insert
  with check (bucket_id in ('message-files', 'voice-notes')
              and (storage.foldername(name))[1] = public.coach_id()::text and public.is_assistant());
drop policy if exists "assistant reads coach attachments" on storage.objects;
create policy "assistant reads coach attachments" on storage.objects for select
  using (bucket_id in ('message-files', 'voice-notes') and public.is_assistant());

-- ---- 5. only the head coach manages the team --------------------------------
-- Runs after the existing client guard. Nobody but the head coach (or a server
-- job) may change a role, and team accounts can only edit their own details.
create or replace function public.guard_staff_profile_update()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  editable text[] := array['full_name','phone','age','height_in','sex','goal','limitations','last_seen_at','avatar_url'];
begin
  if auth.uid() is null or is_head_coach() then return new; end if;
  if new.role is distinct from old.role then
    raise exception 'Only the head coach can change account roles.' using errcode = '42501';
  end if;
  if old.role in ('coach', 'assistant') then
    if old.id <> auth.uid() then
      raise exception 'Only the head coach can edit team accounts.' using errcode = '42501';
    end if;
    new := jsonb_populate_record(new, to_jsonb(old) - editable);   -- own name/photo only, never status
  end if;
  return new;
end $fn$;

drop trigger if exists guard_staff_profile_update on profiles;
create trigger guard_staff_profile_update
  before update on profiles
  for each row execute function public.guard_staff_profile_update();

-- An assistant can reset a CLIENT's password or email (Clients page), but never
-- the coach's or a teammate's: that would hand over the account.
create or replace function public.guard_staff_login_change()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  if auth.uid() is not null and not is_head_coach() and old.id <> auth.uid()
     and exists (select 1 from public.profiles where id = old.id and role in ('coach', 'assistant')) then
    raise exception 'Only the head coach can change team logins.' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end $fn$;

drop trigger if exists guard_staff_login_change on auth.users;
create trigger guard_staff_login_change
  before update or delete on auth.users
  for each row execute function public.guard_staff_login_change();

-- the same check, up front, in the coach's password/email tools
do $fn$ begin
  if to_regprocedure('public.admin_reset_password(uuid,text)') is not null
     and to_regprocedure('public.admin_reset_password_core(uuid,text)') is null then
    alter function public.admin_reset_password(uuid, text) rename to admin_reset_password_core;
  end if;
  if to_regprocedure('public.admin_update_email(uuid,text)') is not null
     and to_regprocedure('public.admin_update_email_core(uuid,text)') is null then
    alter function public.admin_update_email(uuid, text) rename to admin_update_email_core;
  end if;
end $fn$;

create or replace function public.staff_target_ok(target uuid)
returns boolean language sql stable security definer set search_path = public as $fn$
  select is_head_coach()
      or target = auth.uid()
      or not exists (select 1 from profiles where id = target and role in ('coach', 'assistant'));
$fn$;

do $fn$ begin
  if to_regprocedure('public.admin_reset_password_core(uuid,text)') is not null then
    revoke all on function public.admin_reset_password_core(uuid, text) from public, anon, authenticated;
    execute $f$
      create or replace function public.admin_reset_password(target_user_id uuid, new_password text)
      returns void language plpgsql security definer set search_path = public as $b$
      begin
        if not staff_target_ok(target_user_id) then
          raise exception 'Only the head coach can change team logins.' using errcode = '42501';
        end if;
        perform public.admin_reset_password_core(target_user_id, new_password);
      end $b$ $f$;
    revoke all on function public.admin_reset_password(uuid, text) from public, anon;
    grant execute on function public.admin_reset_password(uuid, text) to authenticated;
  end if;
  if to_regprocedure('public.admin_update_email_core(uuid,text)') is not null then
    revoke all on function public.admin_update_email_core(uuid, text) from public, anon, authenticated;
    execute $f$
      create or replace function public.admin_update_email(target_user_id uuid, new_email text)
      returns void language plpgsql security definer set search_path = public as $b$
      begin
        if not staff_target_ok(target_user_id) then
          raise exception 'Only the head coach can change team logins.' using errcode = '42501';
        end if;
        perform public.admin_update_email_core(target_user_id, new_email);
      end $b$ $f$;
    revoke all on function public.admin_update_email(uuid, text) from public, anon;
    grant execute on function public.admin_update_email(uuid, text) to authenticated;
  end if;
end $fn$;

-- ===== WORKHORSE 90 (Update 180) =====

-- which group offer each member is on, and how long it lasts
alter table profiles add column if not exists group_tier text not null default 'monthly';
alter table profiles drop constraint if exists profiles_group_tier_check;
alter table profiles add constraint profiles_group_tier_check check (group_tier in ('monthly', 'w90'));
alter table profiles add column if not exists group_option text;
alter table profiles drop constraint if exists profiles_group_option_check;
alter table profiles add constraint profiles_group_option_check check (group_option is null or group_option in ('full', 'split'));
alter table profiles add column if not exists group_access_until timestamptz;   -- end of the 90 days (null = runs until cancelled)
alter table profiles add column if not exists group_last_checkout text;        -- so one payment never adds 90 days twice

-- a group member is locked when not paid up, or when their 90 days are over
create or replace function public.group_locked(uid uuid) returns boolean
language sql stable security definer set search_path = public as $fn$
  select exists (select 1 from profiles where id = uid and plan = 'group'
                  and (coalesce(group_status, 'pending') not in ('active', 'past_due')
                       or (group_access_until is not null and group_access_until <= now())));
$fn$;
grant execute on function public.group_locked(uuid) to authenticated;

-- the monthly group call
create table if not exists group_calls (
  id uuid primary key default gen_random_uuid(),
  tier text not null default 'w90' check (tier in ('w90')),
  title text not null default 'Workhorse 90 group call' check (length(btrim(title)) between 1 and 120),
  starts_at timestamptz not null,
  duration_minutes int not null default 60 check (duration_minutes between 10 and 240),
  link_url text not null check (link_url ~* '^https?://'),
  notes text not null default '',
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists group_calls_starts_idx on group_calls (starts_at);
alter table group_calls enable row level security;

create or replace function public.is_w90_member(uid uuid) returns boolean
language sql stable security definer set search_path = public as $fn$
  select exists (select 1 from profiles where id = uid and plan = 'group' and group_tier = 'w90')
     and not group_locked(uid);
$fn$;
grant execute on function public.is_w90_member(uuid) to authenticated;

drop policy if exists "coach manages group calls" on group_calls;
create policy "coach manages group calls" on group_calls for all using (is_coach()) with check (is_coach());
drop policy if exists "workhorse 90 members read group calls" on group_calls;
create policy "workhorse 90 members read group calls" on group_calls for select using (is_w90_member(auth.uid()));
grant select, insert, update, delete on group_calls to authenticated;

-- reminders before the call go out through the existing reminder job
do $fn$ begin
  if to_regclass('public.agenda_sends') is not null then
    alter table agenda_sends drop constraint if exists agenda_sends_kind_check;
    alter table agenda_sends add constraint agenda_sends_kind_check check (kind in ('call', 'task', 'digest', 'group_call'));
  end if;
end $fn$;

-- ===== GROUP NUTRITION GUIDE (Update 181) =====
create table if not exists group_guides (
  id text primary key check (id in ('nutrition')),
  title text not null default 'The Workhorse Nutrition Guide',
  body_md text not null default '',
  updated_by uuid references profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table group_guides enable row level security;

drop policy if exists "coach manages group guides" on group_guides;
create policy "coach manages group guides" on group_guides for all using (is_coach()) with check (is_coach());
drop policy if exists "paid group members read group guides" on group_guides;
create policy "paid group members read group guides" on group_guides for select
  using (is_group_plan(auth.uid()) and not group_locked(auth.uid()));
grant select, insert, update, delete on group_guides to authenticated;

-- ===== GROUP SELF-ADJUST (Update 182) =====
-- The rules, straight from the guide:
--   * give any change two full weeks (first check three weeks after joining)
--   * at least 6 of 7 days logged, both of the last two weeks
--   * at least 4 weigh-ins in the last 7 days and in the comparison week
--   * cutting and the weekly average dropped less than 0.5 percent in two weeks:
--     30 g of carbs off. Building and it rose less than 0.25 percent: 30 g on.
--   * protein and fat never change, carbs never go under 100 g
-- Everything is worked out here from the member's own logs, never taken from
-- the app, so the change can't be triggered early or sized differently.

-- 1. the member guard lets this one function change this one member's macros
create or replace function public.guard_client_profile_update()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  editable text[] := array['full_name','phone','age','height_in','sex','goal','limitations','last_seen_at','avatar_url'];
begin
  if auth.uid() is null or is_coach() then return new; end if;
  -- set only inside apply_self_adjustment(), for this row, for one transaction
  if current_setting('workhorse.self_adjust', true) = old.id::text then return new; end if;
  new := jsonb_populate_record(new, to_jsonb(old) - editable);
  return new;
end $fn$;

-- 2. is a change due? (read-only: the Eat tab card shows this)
create or replace function public.self_adjust_check(p_today date default null)
returns jsonb language plpgsql stable security definer set search_path = public as $fn$
declare
  me uuid := auth.uid();
  p record;
  today date := current_date;
  g_goal text;
  step int := 30;
  carb_floor int := 100;
  anchor date;
  changed boolean;
  next_check date;
  logged_b int; logged_a int;
  wb int; w0 int; avg_b numeric; avg_0 numeric; pct numeric;
  kcal int;
  newc int;
  r jsonb;
begin
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select id, plan, goal, phase, protein_g, carbs_g, fat_g, calories, group_joined_at, created_at
    into p from profiles where id = me;
  if p.id is null or p.plan is distinct from 'group' or group_locked(me) then
    raise exception 'This is for group members.' using errcode = '42501';
  end if;
  -- the phone sends its own date; allow a day either way for time zones, nothing more
  if p_today is not null and abs(p_today - current_date) <= 1 then today := p_today; end if;

  g_goal := case when p.goal in ('cut', 'build', 'maintain') then p.goal
               when p.phase in ('cut', 'build') then p.phase
               else 'maintain' end;
  r := jsonb_build_object('goal', g_goal, 'step', step, 'floor', carb_floor, 'today', today,
         'from', jsonb_build_object('p', p.protein_g, 'c', p.carbs_g, 'f', p.fat_g, 'kcal', p.calories));
  if g_goal = 'maintain' or p.protein_g is null or p.carbs_g is null or p.fat_g is null then
    return r || jsonb_build_object('kind', 'none');
  end if;

  -- two full weeks after a change; three after joining (a week to compare against, then two)
  select max(created_at)::date into anchor from macro_changes where client_id = me;
  changed := anchor is not null;
  if not changed then anchor := coalesce(p.group_joined_at, p.created_at)::date; end if;
  next_check := anchor + case when changed then 14 else 21 end;
  r := r || jsonb_build_object('changed_on', case when changed then anchor end, 'next_check', next_check);
  if today < next_check then return r || jsonb_build_object('kind', 'wait'); end if;

  -- logged days: any food entry with numbers on it (meals, daily totals or synced)
  select count(distinct logged_on) filter (where logged_on between today - 7 and today - 1),
         count(distinct logged_on) filter (where logged_on between today - 14 and today - 8)
    into logged_b, logged_a
    from meal_logs
   where client_id = me and logged_on between today - 14 and today - 1
     and coalesce(protein_g, 0) + coalesce(carbs_g, 0) + coalesce(fat_g, 0) > 0;
  r := r || jsonb_build_object('logged_recent', logged_b, 'logged_prior', logged_a);
  if logged_b < 6 or logged_a < 6 then return r || jsonb_build_object('kind', 'logging'); end if;

  -- weekly averages: the last 7 days against the week two weeks before it
  select count(*) filter (where log_date between today - 7 and today - 1),
         count(*) filter (where log_date between today - 21 and today - 15),
         avg(weight) filter (where log_date between today - 7 and today - 1),
         avg(weight) filter (where log_date between today - 21 and today - 15)
    into wb, w0, avg_b, avg_0
    from daily_logs
   where client_id = me and weight > 0 and log_date between today - 21 and today - 1;
  r := r || jsonb_build_object('weighins_recent', wb, 'weighins_base', w0);
  if wb < 4 or w0 < 4 then return r || jsonb_build_object('kind', 'weighins'); end if;

  pct := (avg_b - avg_0) / avg_0 * 100;
  r := r || jsonb_build_object('avg_base', round(avg_0, 1), 'avg_recent', round(avg_b, 1),
              'change_lb', round(avg_b - avg_0, 1), 'change_pct', round(pct, 2));
  if (g_goal = 'cut' and pct <= -0.5) or (g_goal = 'build' and pct >= 0.25) then
    return r || jsonb_build_object('kind', 'moving');
  end if;
  if g_goal = 'cut' and p.carbs_g - step < carb_floor then return r || jsonb_build_object('kind', 'floor'); end if;

  newc := p.carbs_g + case when g_goal = 'cut' then -step else step end;
  kcal := coalesce(p.calories, p.protein_g * 4 + p.carbs_g * 4 + p.fat_g * 9) + (newc - p.carbs_g) * 4;
  return r || jsonb_build_object('kind', case when g_goal = 'cut' then 'down' else 'up' end,
                'to', jsonb_build_object('p', p.protein_g, 'c', newc, 'f', p.fat_g, 'kcal', kcal));
end $fn$;

-- 3. apply it: new targets, the history line, and the meal plan resized to match
create or replace function public.apply_self_adjustment(p_today date default null)
returns jsonb language plpgsql security definer set search_path = public as $fn$
declare
  me uuid := auth.uid();
  r jsonb;
  delta int;
  carb_src numeric;
  factor numeric;
  resized int := 0;
begin
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  perform 1 from profiles where id = me for update;   -- a double tap waits, then sees the new change and stops
  r := self_adjust_check(p_today);
  if coalesce(r ->> 'kind', 'none') not in ('down', 'up') then
    raise exception 'No change is due right now.' using errcode = 'P0001';
  end if;
  delta := (r -> 'to' ->> 'c')::int - (r -> 'from' ->> 'c')::int;

  perform set_config('workhorse.self_adjust', me::text, true);
  update profiles set carbs_g = (r -> 'to' ->> 'c')::int, calories = (r -> 'to' ->> 'kcal')::int where id = me;
  perform set_config('workhorse.self_adjust', 'off', true);

  insert into macro_changes (client_id, from_macros, to_macros, reason)
  values (me, r -> 'from', r -> 'to',
          format('Self-adjusted from the nutrition guide: weekly average %s lb over two weeks, %s/7 and %s/7 days logged. Carbs %s to %s g.',
                 r ->> 'change_lb', r ->> 'logged_recent', r ->> 'logged_prior', r -> 'from' ->> 'c', r -> 'to' ->> 'c'));

  -- carb-source foods only (mostly-carb foods like rice, oats, potatoes, fruit),
  -- scaled together so the plan moves by the same grams of carbs
  select sum(carbs100 * grams / 100) into carb_src
    from meal_plan_items
   where client_id = me and carbs100 >= 15
     and carbs100 * 4 >= 0.5 * (protein100 * 4 + carbs100 * 4 + fat100 * 9);
  if coalesce(carb_src, 0) >= 30 then
    factor := greatest(0.5, least(1.5, (carb_src + delta) / carb_src));
    update meal_plan_items
       set grams = case when grams * factor >= 50 then round(grams * factor / 5) * 5
                        else greatest(5, round(grams * factor)) end
     where client_id = me and carbs100 >= 15
       and carbs100 * 4 >= 0.5 * (protein100 * 4 + carbs100 * 4 + fat100 * 9);
    get diagnostics resized = row_count;
  end if;

  return r || jsonb_build_object('applied', true, 'plan_items_resized', resized,
                                 'next_check', coalesce((r ->> 'today')::date, current_date) + 14);
end $fn$;

revoke all on function public.self_adjust_check(date), public.apply_self_adjustment(date) from public, anon;
grant execute on function public.self_adjust_check(date), public.apply_self_adjustment(date) to authenticated;

-- ===== Update 183: 3-day option for group tracks =====
alter table tracks add column if not exists program_3day_id uuid references programs(id) on delete set null;
alter table profiles add column if not exists group_days smallint not null default 4;
alter table profiles drop constraint if exists profiles_group_days_check;
alter table profiles add constraint profiles_group_days_check check (group_days in (3, 4));

-- ===== Update 184: hands-free onboarding for new 1:1 clients =====

-- ===== SETTINGS (single row) =====
create table if not exists onboarding_settings (
  id int primary key default 1 check (id = 1),
  enabled boolean not null default false,
  contract_template_id uuid references contract_templates(id) on delete set null,
  form_ids uuid[] not null default '{}',
  call_type_id uuid references call_types(id) on delete set null,
  kit_setup_sequence_id bigint,      -- "set up your account" email (has the setup link)
  kit_welcome_sequence_id bigint,    -- welcome email, sent once the contract is signed
  updated_at timestamptz not null default now()
);
-- the two Kit sequences made for this (Client onboarding: 1. Set up your account / 2. Welcome)
insert into onboarding_settings (id, kit_setup_sequence_id, kit_welcome_sequence_id) values (1, 2974471, 2974472) on conflict (id) do nothing;
alter table onboarding_settings enable row level security;
drop policy if exists "coach manages onboarding settings" on onboarding_settings;
drop policy if exists "signed in reads onboarding settings" on onboarding_settings;
create policy "coach manages onboarding settings" on onboarding_settings for all using (is_coach()) with check (is_coach());
-- clients read it to know which call type is the onboarding call (nothing secret in here)
create policy "signed in reads onboarding settings" on onboarding_settings for select using (auth.uid() is not null);
grant select, insert, update on onboarding_settings to authenticated;

-- ===== WHERE EACH NEW CLIENT IS =====
alter table profiles add column if not exists onboarding_started_at timestamptz;   -- set when a payment made the account
alter table profiles add column if not exists onboarding_welcome_at timestamptz;   -- welcome email handed to Kit
alter table profiles add column if not exists onboarding_source text;              -- e.g. 'stripe:sub_123'

-- ===== ONE-TIME SETUP LINKS =====
-- Only a hash of the token is stored. No policies: only the server (service
-- role) ever reads or writes these.
create table if not exists onboarding_tokens (
  token_hash text primary key,
  client_id uuid not null references profiles(id) on delete cascade,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists onboarding_tokens_client_idx on onboarding_tokens (client_id);
alter table onboarding_tokens enable row level security;

-- ===== OPEN SLOTS FOR CLIENT BOOKING =====
-- Clients can't read other people's bookings, so the free times are worked
-- out here. Same rules book_call checks: weekly hours, blackouts, buffer,
-- notice and how far ahead booking is open. Starts every 30 minutes.
create or replace function public.open_slots(target_call_type_id uuid default null)
returns table (starts_at timestamptz, ends_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare
  cfg coach_call_settings%rowtype;
  mins int;
  d date;
  today date;
  rule record;
  m int;
  s timestamptz;
begin
  if auth.uid() is null then return; end if;
  select * into cfg from coach_call_settings where id = 1;
  if cfg is null then return; end if;
  if target_call_type_id is not null then
    select duration_minutes into mins from call_types where id = target_call_type_id and active;
  end if;
  mins := coalesce(mins, cfg.slot_minutes);
  today := (now() at time zone cfg.timezone)::date;
  for d in select generate_series(today, today + cfg.max_days_ahead, interval '1 day')::date loop
    for rule in select a.start_minute, a.end_minute from coach_availability a
                where a.active and a.weekday = extract(isodow from d)::int - 1 order by a.start_minute loop
      m := rule.start_minute;
      while m + mins <= rule.end_minute loop
        s := (d::timestamp + make_interval(mins => m)) at time zone cfg.timezone;
        if s >= now() + make_interval(hours => cfg.min_notice_hours)
           and s <= now() + make_interval(days => cfg.max_days_ahead)
           and public.slot_is_open(s, s + make_interval(mins => mins)) then
          starts_at := s; ends_at := s + make_interval(mins => mins);
          return next;
        end if;
        m := m + 30;
      end loop;
    end loop;
  end loop;
end $$;
revoke all on function public.open_slots(uuid) from public;
grant execute on function public.open_slots(uuid) to authenticated;

-- ===== SAVED MEALS (Update 185) =====
-- Run once in the Supabase SQL Editor before merging. Safe to re-run.
-- A client's own named meals ("Usual breakfast") they can log in one tap.
-- items holds the food lines: [{meal_name, protein_g, carbs_g, fat_g, fiber_g, grams, estimated}]
create table if not exists saved_meals (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  created_at timestamptz not null default now()
);
create index if not exists saved_meals_client_idx on saved_meals (client_id, created_at desc);
alter table saved_meals enable row level security;

drop policy if exists "client manages own saved meals" on saved_meals;
create policy "client manages own saved meals" on saved_meals for all
  using (client_id = auth.uid()) with check (client_id = auth.uid());
drop policy if exists "coach manages saved meals" on saved_meals;
create policy "coach manages saved meals" on saved_meals for all using (is_coach()) with check (is_coach());
grant select, insert, update, delete on saved_meals to authenticated;

-- Speeds up "your recent foods" (one client's logs, newest first).
create index if not exists meal_logs_client_recent_idx on meal_logs (client_id, logged_on desc);

-- ============ Update 186: program-ending reminders ============

-- Coach notification setting (on by default).
alter table reminder_prefs add column if not exists programs boolean not null default true;

-- Which "program ending" reminders have gone out, so each one sends once.
-- bucket: 14 = two weeks left, 7 = one week left, 0 = the program has ended.
-- end_key: the end date for Auto-week clients; for Manual-week clients the
-- block/week they're on (their end date is only an estimate that slides).
-- A new end (next block added, new program assigned, week moved) starts fresh.
create table if not exists program_end_alerts (
  assignment_id uuid not null references program_assignments(id) on delete cascade,
  end_key text not null,
  bucket int not null check (bucket in (0, 7, 14)),
  coach_id uuid not null references profiles(id) on delete cascade,
  sent_at timestamptz not null default now(),
  primary key (assignment_id, end_key, bucket, coach_id)
);
alter table program_end_alerts enable row level security;
-- No policies on purpose: only the server (service role) reads or writes it.

-- ============ Update 187: auto swaps + block-long swaps ============

-- Where each alternative came from: 'coach' (you added it) or 'auto' (Claude filled it in).
-- Refilling only ever replaces 'auto' ones; yours are never touched.
alter table exercise_alternatives add column if not exists source text not null default 'coach';
alter table exercise_alternatives drop constraint if exists exercise_alternatives_source_check;
alter table exercise_alternatives add constraint exercise_alternatives_source_check check (source in ('coach', 'auto'));

-- Library exercises Claude has already been asked about, so it isn't asked twice
-- (some exercises honestly have no good swap in your library).
alter table exercise_library add column if not exists swaps_filled_at timestamptz;

-- A swap the client keeps for the rest of the block. Program exercises belong to
-- one block, so it ends by itself when the next block starts.
create table if not exists exercise_block_swaps (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  exercise_id uuid not null references program_exercises(id) on delete cascade,
  from_name text not null,
  alt_library_id uuid references exercise_library(id) on delete set null,
  alt_name text not null,
  reason text not null default '' check (reason in ('', 'taken', 'hurts', 'equipment', 'other')),
  created_at timestamptz not null default now(),
  unique (client_id, exercise_id)
);
alter table exercise_block_swaps enable row level security;
drop policy if exists "client manages own block swaps" on exercise_block_swaps;
drop policy if exists "coach manages block swaps" on exercise_block_swaps;
create policy "client manages own block swaps" on exercise_block_swaps for all using (client_id = auth.uid()) with check (client_id = auth.uid());
create policy "coach manages block swaps" on exercise_block_swaps for all using (is_coach()) with check (is_coach());
grant select, insert, update, delete on exercise_block_swaps to authenticated;

-- ============ Update 188: text blasts (see migration_update188_text_blasts.sql) ============
create table if not exists text_blasts (
  id uuid primary key default gen_random_uuid(),
  body text not null check (length(trim(body)) > 0),
  created_by uuid references profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
alter table text_blasts enable row level security;
drop policy if exists "coach manages text blasts" on text_blasts;
create policy "coach manages text blasts" on text_blasts for all using (is_coach()) with check (is_coach());
grant select, insert, update, delete on text_blasts to authenticated;
create index if not exists text_blasts_open_idx on text_blasts (created_at desc) where finished_at is null;

create table if not exists text_blast_recipients (
  blast_id uuid not null references text_blasts(id) on delete cascade,
  client_id uuid not null references profiles(id) on delete cascade,
  position int not null default 0,
  sent_at timestamptz,
  skipped_at timestamptz,
  primary key (blast_id, client_id)
);
alter table text_blast_recipients enable row level security;
drop policy if exists "coach manages text blast recipients" on text_blast_recipients;
create policy "coach manages text blast recipients" on text_blast_recipients for all using (is_coach()) with check (is_coach());
grant select, insert, update, delete on text_blast_recipients to authenticated;

-- ===== COACH DAY VIEW (Update 190) =====
-- Safe to re-run.
--
-- 1. One-off workouts: a program_days row that belongs to ONE client on ONE
--    date instead of to a program. Exercises, logging, comments and swaps all
--    hang off day_id, so they work on one-offs with no other changes.
alter table program_days alter column program_id drop not null;
alter table program_days add column if not exists client_id uuid references profiles(id) on delete cascade;
alter table program_days add column if not exists on_date date;
alter table program_days drop constraint if exists program_days_one_off_check;
alter table program_days add constraint program_days_one_off_check check (
  (client_id is null and on_date is null and program_id is not null)
  or (client_id is not null and on_date is not null)
);
create index if not exists program_days_one_off_idx on program_days (client_id, on_date) where client_id is not null;

drop policy if exists "client reads own one-off days" on program_days;
create policy "client reads own one-off days" on program_days for select using (client_id = auth.uid());
drop policy if exists "client reads own one-off exercises" on program_exercises;
create policy "client reads own one-off exercises" on program_exercises for select using (
  exists (select 1 from program_days d where d.id = program_exercises.day_id and d.client_id = auth.uid())
);

-- 2. Rate Your Effort: 1-5 and minutes. rpe (1-10) is still filled in from the
--    effort so the weekly review and AI check-in keep reading it.
alter table session_feedback add column if not exists effort int check (effort between 1 and 5);
alter table session_feedback add column if not exists minutes int check (minutes between 1 and 600);

-- 3. Missed: the client tapped MISSED on an exercise that day.
create table if not exists exercise_missed (
  client_id uuid not null references profiles(id) on delete cascade,
  exercise_id uuid not null references program_exercises(id) on delete cascade,
  missed_date date not null,
  created_at timestamptz not null default now(),
  primary key (client_id, exercise_id, missed_date)
);
create index if not exists exercise_missed_date_idx on exercise_missed (client_id, missed_date desc);
alter table exercise_missed enable row level security;
drop policy if exists "client manages own missed" on exercise_missed;
drop policy if exists "coach reads missed" on exercise_missed;
create policy "client manages own missed" on exercise_missed for all using (client_id = auth.uid()) with check (client_id = auth.uid());
create policy "coach reads missed" on exercise_missed for select using (is_coach());
grant select, insert, update, delete on exercise_missed to authenticated;

-- 4. AM/PM training schedule: weekday "1"-"7" (Mon-Sun) -> 'am' | 'pm' | 'both'.
create or replace function public.valid_train_times(m jsonb) returns boolean
language sql immutable as $$
  select m is null or (
    jsonb_typeof(m) = 'object'
    and not exists (
      select 1 from jsonb_each(m) e
      where e.key !~ '^[1-7]$'
         or jsonb_typeof(e.value) <> 'string'
         or (e.value #>> '{}') not in ('am', 'pm', 'both')
    )
  )
$$;
alter table program_assignments add column if not exists train_times jsonb;
alter table program_assignments drop constraint if exists program_assignments_train_times_check;
alter table program_assignments add constraint program_assignments_train_times_check check (valid_train_times(train_times));

-- ===== CLIENT TAGS (Update 191) =====
-- Safe to re-run. Free-text tags on each client for the Clients table
-- ("Add to tag", search by tag). Only the coach edits them: client-side
-- profile updates go through their own policy, which this column doesn't change.
alter table profiles add column if not exists tags text[] not null default '{}';
alter table profiles drop constraint if exists profiles_tags_check;
alter table profiles add constraint profiles_tags_check check (cardinality(tags) <= 20);
create index if not exists profiles_tags_idx on profiles using gin (tags);

-- ===== CLIENT EQUIPMENT (Update 192) =====
-- Safe to re-run. What the client has to train with, ticked on their Profile
-- (CoachRx's "Equipment"). The coach sees it on the client's Day view.
alter table profiles add column if not exists equipment text[] not null default '{}';
alter table profiles drop constraint if exists profiles_equipment_check;
alter table profiles add constraint profiles_equipment_check check (cardinality(equipment) <= 40);

-- Let clients edit it themselves: same guard as Update 177's, with 'equipment'
-- added to the list of fields a client may change on their own row.
create or replace function public.guard_client_profile_update()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  editable text[] := array['full_name','phone','age','height_in','sex','goal','limitations','last_seen_at','avatar_url','equipment'];
begin
  if auth.uid() is null or is_coach() then return new; end if;
  -- set only inside apply_self_adjustment(), for this row, for one transaction
  if current_setting('workhorse.self_adjust', true) = old.id::text then return new; end if;
  new := jsonb_populate_record(new, to_jsonb(old) - editable);
  return new;
end $fn$;

-- ===== COMPLIANCE RESTART (Update 194) =====
-- First day compliance counts from; earlier days are ignored, not missed.
-- New clients leave it null (the app falls back to when they were added / started).
alter table profiles add column if not exists compliance_start date;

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

-- ===== TRAINING AVAILABILITY ON THE CLIENT (Update 196) =====
-- Safe to re-run. When a client can train (AM / PM per weekday) belongs to the
-- client, not to a program, so it can be set before any program exists and
-- used to build one. Format: {"1":"am","3":"both","6":"pm"} (1 = Monday).
-- Copies over anything already set on their program assignment.
alter table profiles add column if not exists train_times jsonb;
update profiles p set train_times = a.train_times
  from program_assignments a
  where a.client_id = p.id and p.train_times is null and a.train_times is not null;

-- ===== AUTO BY DEFAULT + PAUSE (Update 197) =====
-- Safe to re-run.
--  * week_mode: 'auto' (default), 'manual', or 'paused'
--  * paused_at: the day the current pause started; pauses: finished pauses
--    [{ "from": "YYYY-MM-DD", "to": "YYYY-MM-DD" }] so paused days never turn
--    into missed workouts later
--  * ONE TIME ONLY: everyone on manual moves to auto, keeping the block and
--    week they're on now (their start date is set so auto lands there).
--    A marker row stops this from ever running twice.
alter table program_assignments add column if not exists week_mode text;
alter table program_assignments add column if not exists paused_at date;
alter table program_assignments add column if not exists pauses jsonb not null default '[]';
update program_assignments set week_mode = 'manual' where week_mode is null or week_mode not in ('auto', 'manual', 'paused');

do $$ declare c record; begin
  for c in select conname from pg_constraint
           where conrelid = 'program_assignments'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%week_mode%' loop
    execute format('alter table program_assignments drop constraint %I', c.conname);
  end loop;
end $$;
alter table program_assignments add constraint program_assignments_week_mode_check check (week_mode in ('auto', 'manual', 'paused'));
alter table program_assignments alter column week_mode set default 'auto';
alter table program_assignments alter column week_mode set not null;

create table if not exists app_migrations (name text primary key, ran_at timestamptz default now());
alter table app_migrations enable row level security;

do $$ begin
  if not exists (select 1 from app_migrations where name = 'update197_manual_to_auto') then
    update program_assignments a set
      week_mode = 'auto',
      start_date = case
        when a.start_date is not null and a.start_date > current_date then a.start_date   -- hasn't started yet: keep it
        else date_trunc('week', current_date)::date - (7 * (
          coalesce((select sum(coalesce(b.weeks, 4)) from program_blocks b
                    join program_blocks cb on cb.id = a.current_block_id
                    where b.program_id = a.program_id and b.position < cb.position), 0)
          + greatest(coalesce(a.current_week, 1), 1) - 1))::int
      end
    where a.week_mode = 'manual';
    insert into app_migrations (name) values ('update197_manual_to_auto');
  end if;
end $$;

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


-- ===== METRIC TESTS (Update 200) =====
-- Safe to re-run. CoachRx-style testing on the Metrics panel: groups of tests
-- (Strength, Gas Tank, Power, Bulletproof), each client's results with full
-- history, logged by the client or the coach. A 1RM test that names a lift in
-- max_lift also keeps that client's max for % programming up to date.

create table if not exists metric_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  position int not null default 0,
  created_at timestamptz default now()
);

create table if not exists metric_tests (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references metric_groups(id) on delete cascade,
  name text not null,
  unit text not null default 'reps',      -- lb, reps, sec, time (mm:ss), cal, in, ft, m, bpm
  better text not null default 'higher' check (better in ('higher', 'lower')),
  description text default '',             -- how to run the test, shown to the client
  video_url text default '',
  max_lift text,                           -- e.g. 'Back Squat': results also update client_maxes
  position int not null default 0,
  created_at timestamptz default now()
);
create index if not exists metric_tests_group_idx on metric_tests (group_id, position);

create table if not exists metric_results (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  test_id uuid not null references metric_tests(id) on delete cascade,
  value numeric not null,                  -- time is stored in seconds
  tested_on date not null default current_date,
  note text default '',
  logged_by uuid default auth.uid(),
  created_at timestamptz default now()
);
create index if not exists metric_results_client_idx on metric_results (client_id, test_id, tested_on desc);

alter table metric_groups enable row level security;
alter table metric_tests enable row level security;
alter table metric_results enable row level security;

drop policy if exists "signed in reads metric groups" on metric_groups;
create policy "signed in reads metric groups" on metric_groups for select to authenticated using (true);
drop policy if exists "coach manages metric groups" on metric_groups;
create policy "coach manages metric groups" on metric_groups for all using (is_coach()) with check (is_coach());

drop policy if exists "signed in reads metric tests" on metric_tests;
create policy "signed in reads metric tests" on metric_tests for select to authenticated using (true);
drop policy if exists "coach manages metric tests" on metric_tests;
create policy "coach manages metric tests" on metric_tests for all using (is_coach()) with check (is_coach());

drop policy if exists "client manages own metric results" on metric_results;
create policy "client manages own metric results" on metric_results for all
  using (client_id = auth.uid()) with check (client_id = auth.uid());
drop policy if exists "coach manages metric results" on metric_results;
create policy "coach manages metric results" on metric_results for all using (is_coach()) with check (is_coach());

grant select, insert, update, delete on metric_groups, metric_tests, metric_results to authenticated;

-- Keep client_maxes in step with the latest 1RM test result. Runs as definer
-- because clients can read their maxes but not write them directly.
create or replace function public.sync_metric_max()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  r record;
  lift text;
  latest numeric;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  select max_lift into lift from metric_tests where id = r.test_id and unit = 'lb';
  if lift is null or btrim(lift) = '' then return null; end if;
  select value into latest from metric_results
    where client_id = r.client_id and test_id = r.test_id
    order by tested_on desc, created_at desc limit 1;
  if latest is null then return null; end if;   -- last result deleted: leave the max alone
  -- match an existing max however it was capitalised, so "back squat" isn't duplicated
  update client_maxes set max_weight = latest, updated_at = now()
    where client_id = r.client_id and lower(btrim(lift_name)) = lower(btrim(lift));
  if not found then
    insert into client_maxes (client_id, lift_name, max_weight, updated_at)
      values (r.client_id, btrim(lift), latest, now())
      on conflict (client_id, lift_name) do update set max_weight = excluded.max_weight, updated_at = now();
  end if;
  return null;
end $fn$;

drop trigger if exists sync_metric_max on metric_results;
create trigger sync_metric_max
  after insert or update or delete on metric_results
  for each row execute function public.sync_metric_max();

-- Starter tests, added once (deleting or renaming them later sticks).
create table if not exists app_migrations (name text primary key, ran_at timestamptz default now());
alter table app_migrations enable row level security;

do $seed$
declare g uuid;
begin
  if exists (select 1 from app_migrations where name = 'update200_metric_seed') then return; end if;

  insert into metric_groups (name, position) values ('Strength', 0) returning id into g;
  insert into metric_tests (group_id, name, unit, better, max_lift, position, description) values
    (g, 'Back Squat 1RM', 'lb', 'higher', 'Back Squat', 0, 'Work up in singles after your warm-up. Last clean rep with depth counts. Spotter or safeties set.'),
    (g, 'Safety Bar Squat 1RM', 'lb', 'higher', 'Safety Bar Squat', 1, 'Same as the back squat test. Safeties set just below depth.'),
    (g, 'Barbell Bench Press 1RM', 'lb', 'higher', 'Barbell Bench Press', 2, 'Touch the chest, no bounce. Only test with a spotter.'),
    (g, 'Deadlift 1RM', 'lb', 'higher', 'Deadlift', 3, 'Conventional or sumo, but test the same way every time. Stop when form breaks.'),
    (g, 'Trap Bar Deadlift 1RM', 'lb', 'higher', 'Trap Bar Deadlift', 4, 'High or low handles, same every time.'),
    (g, 'Overhead Press 1RM', 'lb', 'higher', 'Overhead Press', 5, 'Strict, no leg drive.'),
    (g, 'Weighted Pull-Up 1RM', 'lb', 'higher', null, 6, 'Log the added weight only. Dead hang to chin over bar.'),
    (g, 'Strict Pull-Up Max', 'reps', 'higher', null, 7, 'Dead hang, chin over bar, no kipping. One set to failure.'),
    (g, 'Push-Up Max', 'reps', 'higher', null, 8, 'Chest to a fist-height target, body straight. One set to failure.');

  insert into metric_groups (name, position) values ('Gas Tank', 1) returning id into g;
  insert into metric_tests (group_id, name, unit, better, position, description) values
    (g, '2k Row', 'time', 'lower', 0, 'Damper 5-6. All out for 2,000m. Log the finish time.'),
    (g, '500m Row', 'time', 'lower', 1, 'Damper 6-7. All out. Log the finish time.'),
    (g, '60 sec Air Bike', 'cal', 'higher', 2, 'All out for 60 seconds. Log calories.'),
    (g, '10 min Air Bike', 'cal', 'higher', 3, 'Best sustained pace for 10 minutes. Log calories.'),
    (g, 'Resting Heart Rate', 'bpm', 'lower', 4, 'First thing in the morning, before getting up. Average of 3 mornings is best.'),
    (g, '1 min Heart Rate Recovery', 'bpm', 'higher', 5, 'Right after the 10 min bike test, note your heart rate, sit for 60 seconds, note it again. Log the drop.');

  insert into metric_groups (name, position) values ('Power', 2) returning id into g;
  insert into metric_tests (group_id, name, unit, better, position, description) values
    (g, 'Vertical Jump', 'in', 'higher', 0, 'Best of 3, full reset between jumps.'),
    (g, 'Broad Jump', 'in', 'higher', 1, 'Two-foot takeoff, stick the landing. Measure to the back heel. Best of 3.'),
    (g, '10 yd Sprint', 'sec', 'lower', 2, 'Three-point or split stance start. Best of 3, full rest between.'),
    (g, 'Med Ball Scoop Toss', 'ft', 'higher', 3, 'Same ball every time. Best of 3 each side, log the better side.');

  insert into metric_groups (name, position) values ('Bulletproof', 3) returning id into g;
  insert into metric_tests (group_id, name, unit, better, position, description) values
    (g, 'Side Plank Left', 'sec', 'higher', 0, 'Elbow under shoulder, hips stacked. Stop when the hips drop.'),
    (g, 'Side Plank Right', 'sec', 'higher', 1, 'Elbow under shoulder, hips stacked. Stop when the hips drop.'),
    (g, 'Copenhagen Plank Left', 'sec', 'higher', 2, 'Long lever (ankle on the bench) if you can, otherwise short lever. Test the same way every time.'),
    (g, 'Copenhagen Plank Right', 'sec', 'higher', 3, 'Long lever (ankle on the bench) if you can, otherwise short lever. Test the same way every time.'),
    (g, 'Sorensen Hold', 'sec', 'higher', 4, 'Hips on the edge of a bench or GHD, body straight, arms crossed. Stop when you drop below level.'),
    (g, 'Dead Hang', 'sec', 'higher', 5, 'Overhand grip, arms straight. Stop when you let go.');

  -- carry existing maxes in as each client's first result, dated when they were set
  insert into metric_results (client_id, test_id, value, tested_on, note, logged_by)
  select m.client_id, t.id, m.max_weight, coalesce(m.updated_at::date, current_date), 'From your saved maxes', null
  from client_maxes m
  join metric_tests t on t.max_lift is not null and lower(btrim(t.max_lift)) = lower(btrim(m.lift_name));

  insert into app_migrations (name) values ('update200_metric_seed');
end $seed$;

-- ===== SESSION + INSIGHT COMMENTS (Update 201) =====

create table if not exists session_comments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  author_id uuid not null default auth.uid() references profiles(id) on delete cascade,
  kind text not null check (kind in ('workout', 'lifestyle', 'insights')),
  ref_date date not null,                -- the day the workout/log is from (insights: the day it was written)
  body text not null check (length(btrim(body)) between 1 and 2000),
  read_at timestamptz,                   -- set when the other side has seen it
  created_at timestamptz not null default now()
);
create index if not exists session_comments_thread_idx on session_comments (client_id, kind, ref_date, created_at);
create index if not exists session_comments_recent_idx on session_comments (client_id, created_at desc);

alter table session_comments enable row level security;

drop policy if exists "coach manages session comments" on session_comments;
create policy "coach manages session comments" on session_comments for all
  using (is_coach()) with check (is_coach());

drop policy if exists "client reads own session comments" on session_comments;
create policy "client reads own session comments" on session_comments for select
  using (client_id = auth.uid());

-- a client can only add replies to their own threads, as themselves
drop policy if exists "client replies on own session comments" on session_comments;
create policy "client replies on own session comments" on session_comments for insert
  with check (client_id = auth.uid() and author_id = auth.uid());

grant select, insert, update, delete on session_comments to authenticated;

-- Clients can't update rows directly (that would let them edit the coach's
-- words), so marking the coach's comments as read goes through this.
create or replace function public.mark_session_comments_read()
returns integer language plpgsql security definer set search_path = public as $fn$
declare n integer;
begin
  update session_comments set read_at = now()
   where client_id = auth.uid() and author_id <> auth.uid() and read_at is null;
  get diagnostics n = row_count;
  return n;
end $fn$;
revoke all on function public.mark_session_comments_read() from public, anon;
grant execute on function public.mark_session_comments_read() to authenticated;

-- ===== VOICE & VIDEO REPLIES TO CHECK-INS (Update 202) =====
-- Safe to re-run. The coach can answer a check-in with a voice note or a video.
-- The recording is stored privately under the client's own folder and listed
-- on the check-in, so the client plays it right under their check-in.

-- 1. which recordings belong to which check-in: [{ kind, path, seconds, at }]
alter table checkins add column if not exists feedback_media jsonb not null default '[]';

-- 2. private bucket, 100 MB per file, audio and video only
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('checkin-replies', 'checkin-replies', false, 104857600, array['audio/*', 'video/*'])
on conflict (id) do update set public = false, file_size_limit = 104857600, allowed_mime_types = array['audio/*', 'video/*'];

-- 3. coach (and assistants) record and manage them; a client can only play
--    the ones in their own folder
drop policy if exists "coach manages check-in replies" on storage.objects;
create policy "coach manages check-in replies" on storage.objects for all
  using (bucket_id = 'checkin-replies' and public.is_coach())
  with check (bucket_id = 'checkin-replies' and public.is_coach());

drop policy if exists "client plays own check-in replies" on storage.objects;
create policy "client plays own check-in replies" on storage.objects for select
  using (bucket_id = 'checkin-replies' and (storage.foldername(name))[1] = auth.uid()::text);

-- ===== REST DAYS FROM THE CLIENT CALENDAR (Update 204) =====
-- Safe to re-run. "Rest day" on a client's calendar skips what's scheduled that
-- day, so it doesn't count as missed. It's stored as a session move that's
-- marked skipped; Undo deletes it. A client moving that session clears it.
alter table session_moves add column if not exists skipped boolean not null default false;

-- ===== COMPLIANCE RESET TO DEC 1 (Update 205) =====
-- Safe to re-run. Every current client's compliance counts from Dec 1, 2026,
-- overwriting any earlier date. Change one client later in Clients > Edit.
alter table profiles add column if not exists compliance_start date;
update profiles set compliance_start = date '2026-12-01' where role = 'client';

-- ===== GYM VERSIONS (Update 210) =====
-- Run once in the Supabase SQL Editor BEFORE merging. Safe to re-run.
--
-- A client who trains at two places (e.g. the Performance Center and a home
-- gym) gets a second version of each exercise. When they open a workout they
-- tap which gym they're at, and every exercise with a home version shows that
-- one instead. Sets, reps, RIR and the week-by-week progression are the SAME
-- as the main exercise: only the exercise itself changes.
--
-- programs.main_gym_label / alt_gym_label   names on the client's toggle
--                                           (blank = "Main gym" / "Home gym")
-- program_exercises.alt_name                the exercise at the second gym
--                                           (blank = same exercise at both)
-- program_exercises.alt_library_id          its library row, for video + icon
-- program_exercises.alt_notes               cue for the home version (optional)
-- session_gyms                              which gym the client picked for a
--                                           workout on a date

alter table programs add column if not exists main_gym_label text;
alter table programs add column if not exists alt_gym_label text;

alter table program_exercises add column if not exists alt_name text not null default '';
alter table program_exercises add column if not exists alt_library_id uuid references exercise_library(id) on delete set null;
alter table program_exercises add column if not exists alt_notes text not null default '';

create table if not exists session_gyms (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  day_id uuid not null references program_days(id) on delete cascade,
  session_date date not null,
  gym text not null default 'main' check (gym in ('main', 'alt')),
  updated_at timestamptz not null default now(),
  unique (client_id, day_id, session_date)
);
create index if not exists session_gyms_client_idx on session_gyms (client_id, updated_at desc);
alter table session_gyms enable row level security;
drop policy if exists "client manages own session gyms" on session_gyms;
drop policy if exists "coach reads session gyms" on session_gyms;
create policy "client manages own session gyms" on session_gyms for all using (client_id = auth.uid()) with check (client_id = auth.uid());
create policy "coach reads session gyms" on session_gyms for select using (is_coach());
grant select, insert, update, delete on session_gyms to authenticated;

-- ===== FORM CHECKS INSIDE THE WORKOUT LOGGER (Update 215) =====
-- Run once in the Supabase SQL Editor BEFORE merging. Safe to re-run.
--
-- Clients film a set from the exercise they're logging, so each clip carries
-- which exercise, which set and which day it was. The weight / reps / RIR are
-- read live from the set they logged; the copies here are the fallback if that
-- set or exercise is later removed.
--
-- program_exercises.film_request   coach ticked "Film this" in the builder

alter table form_checks add column if not exists exercise_id uuid references program_exercises(id) on delete set null;
alter table form_checks add column if not exists exercise_name text;
alter table form_checks add column if not exists set_number int;
alter table form_checks add column if not exists logged_date date;
alter table form_checks add column if not exists weight numeric;
alter table form_checks add column if not exists reps numeric;
alter table form_checks add column if not exists rir numeric;
create index if not exists form_checks_client_created_idx on form_checks (client_id, created_at desc);
create index if not exists form_checks_exercise_idx on form_checks (exercise_id);

alter table program_exercises add column if not exists film_request boolean not null default false;

-- 100 MB per clip: a 30-second phone video fits, a long 4K one is refused
update storage.buckets set file_size_limit = 104857600 where id = 'form-checks';

-- ===== ROAD WARRIOR MODE (Update 216) =====
-- Run once in the Supabase SQL Editor BEFORE merging. Safe to re-run.
-- Lets a workout be saved as done in a hotel gym ('road') or with no gym ('room').
alter table session_gyms drop constraint if exists session_gyms_gym_check;
alter table session_gyms add constraint session_gyms_gym_check check (gym in ('main', 'alt', 'road', 'room'));

-- ===== SCHEDULED MESSAGES (Update 219) =====
-- Run once in the Supabase SQL Editor BEFORE merging. Safe to re-run.
--
-- scheduled_messages       what to send, to whom, when, and how often
-- scheduled_message_sends  one row per client per send: stops doubles, and
--                          shows who got it

create table if not exists scheduled_messages (
  id uuid primary key default gen_random_uuid(),
  body text not null check (length(trim(body)) > 0 and length(body) <= 4000),
  msg_type text not null default 'text' check (msg_type in ('text', 'audio', 'file')),
  audio_path text,
  file_path text,
  file_name text,
  audience text not null default 'picked' check (audience in ('picked', 'everyone', 'coaching', 'group', 'uprising', 'w90', 'checkin_day')),
  client_ids uuid[] not null default '{}',
  checkin_day int check (checkin_day between 0 and 6),
  send_date date not null,
  send_time time not null,
  timezone text not null default 'America/New_York',
  repeat text not null default 'none' check (repeat in ('none', 'daily', 'weekly', 'biweekly', 'monthly')),
  end_date date,
  status text not null default 'scheduled' check (status in ('scheduled', 'paused', 'done')),
  next_at timestamptz,
  last_at timestamptz,
  last_count int,
  last_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (audience <> 'picked' or cardinality(client_ids) > 0),
  check (audience <> 'checkin_day' or checkin_day is not null),
  check (status <> 'scheduled' or next_at is not null)
);
create index if not exists scheduled_messages_due_idx on scheduled_messages (next_at) where status = 'scheduled';
alter table scheduled_messages enable row level security;
drop policy if exists "coach manages scheduled messages" on scheduled_messages;
create policy "coach manages scheduled messages" on scheduled_messages for all using (is_coach()) with check (is_coach());
grant select, insert, update, delete on scheduled_messages to authenticated;

create table if not exists scheduled_message_sends (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid references scheduled_messages(id) on delete set null,
  run_at timestamptz not null,
  client_id uuid not null references profiles(id) on delete cascade,
  message_id uuid references messages(id) on delete set null,
  error text,
  created_at timestamptz not null default now(),
  unique (schedule_id, run_at, client_id)
);
create index if not exists scheduled_message_sends_recent_idx on scheduled_message_sends (created_at desc);
alter table scheduled_message_sends enable row level security;
drop policy if exists "coach reads scheduled sends" on scheduled_message_sends;
create policy "coach reads scheduled sends" on scheduled_message_sends for select using (is_coach());
grant select on scheduled_message_sends to authenticated;

-- ===== PHASE CHECKPOINTS: Dark Match to Main Event (Update 220) =====
-- Run once in the Supabase SQL Editor BEFORE merging. Safe to re-run.
--
-- client_checkpoints  one row per client per phase (1 The Lock-Up, 2 The Heat,
--                     3 The Comeback, 4 The Finish)
-- checkpoint_earn     closes the current phase and starts the next, together
-- checkpoint_undo     takes the last move up back
-- checkins.blank_count  how many questions were left empty ("fully filled out")

create table if not exists client_checkpoints (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references profiles(id) on delete cascade,
  phase int not null check (phase between 1 and 4),
  started_on date not null,
  status text not null default 'active' check (status in ('active', 'earned')),
  earned_on date,
  off_days date[] not null default '{}',
  marks jsonb not null default '{}',
  passed text[] not null default '{}',
  retries int not null default 0,
  retry_from date,
  task_for date,
  created_at timestamptz not null default now(),
  unique (client_id, phase)
);
create unique index if not exists client_checkpoints_one_active on client_checkpoints (client_id) where status = 'active';
alter table client_checkpoints enable row level security;
drop policy if exists "coach manages checkpoints" on client_checkpoints;
drop policy if exists "client reads own checkpoints" on client_checkpoints;
create policy "coach manages checkpoints" on client_checkpoints for all using (is_coach()) with check (is_coach());
create policy "client reads own checkpoints" on client_checkpoints for select using (client_id = auth.uid());
grant select, insert, update, delete on client_checkpoints to authenticated;

create or replace function public.checkpoint_earn(p_id uuid, p_today date, p_next_start date)
returns void language plpgsql security invoker set search_path = public as $fn$
declare r client_checkpoints;
begin
  if not is_coach() then raise exception 'Only the coach can do this'; end if;
  update client_checkpoints set status = 'earned', earned_on = p_today where id = p_id and status = 'active' returning * into r;
  if r.id is null then raise exception 'That phase is already done. Reload the page.'; end if;
  if r.phase < 4 then
    insert into client_checkpoints (client_id, phase, started_on) values (r.client_id, r.phase + 1, p_next_start);
  end if;
end $fn$;

create or replace function public.checkpoint_undo(p_client uuid)
returns void language plpgsql security invoker set search_path = public as $fn$
declare p int;
begin
  if not is_coach() then raise exception 'Only the coach can do this'; end if;
  select max(phase) into p from client_checkpoints where client_id = p_client and status = 'earned';
  if p is null then raise exception 'Nothing to undo'; end if;
  delete from client_checkpoints where client_id = p_client and phase > p;
  update client_checkpoints set status = 'active', earned_on = null where client_id = p_client and phase = p;
end $fn$;
revoke all on function public.checkpoint_earn(uuid, date, date) from public, anon;
revoke all on function public.checkpoint_undo(uuid) from public, anon;
grant execute on function public.checkpoint_earn(uuid, date, date) to authenticated;
grant execute on function public.checkpoint_undo(uuid) to authenticated;

alter table checkins add column if not exists blank_count int;

-- ===== HQ CALLS (Update 224) =====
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

-- ===== INITIAL CONSULTATION TEMPLATE (Update 226) =====
-- "-" = a question, ">" = a reminder only the coach sees, anything else = a heading.
do $do$
declare q text := $t$General
- What are your fitness and/or athletic experiences?
- Have you ever had a coach before? If so, what did you like and/or dislike about that experience?

Exercise
- What type of fitness do you enjoy doing?
- What are you excited to do in the gym?
- What makes you dread going to the gym?
- How capable do you feel in the gym?

Priorities and Values
- What is in your personal space?
- Where do you spend most of your energy?
- Where do you focus the most? Where do you focus your thoughts? Your emotions?
- What do you love talking about to others?
- Where are you most organized?

Nutrition/Behavior
- Take me through a normal day, from wake-up to bed.
- How is your energy throughout the day?
- How much sunshine do you get in a day?
- What is the quality of your sleep?
- How many bowel movements do you have per day? What is the quality of those bowel movements?
- What are your stress levels?
- How often do you move during the day?
- How is your food hygiene?

Goals
- What are your goals?
> Begin linking priorities/values to their goals.
- What goals have you set that show signs of coming true?
- What can I do to help you reach those goals?$t$;
begin
  update consultation_templates set body = q, position = 0 where name = 'Initial Consultation';
  if not found then
    insert into consultation_templates (name, body, position) values ('Initial Consultation', q, 0);
  end if;
end $do$;

-- ===== REST DAY LOGS AREN'T WORKOUTS (Update 238) =====
-- Safe to re-run. Sets logged on a "Rest day" / "Off day" card (steps, mobility)
-- were saved as a normal workout, so the week showed one extra completed session.
-- This re-tags the ones already logged. Nothing is deleted: the entries stay in
-- the client's logs. Same label rule as isRestDay() in src/lib/dashboard.js.
update workout_logs w set session_track = 'lifestyle'
from program_exercises e join program_days d on d.id = e.day_id
where e.id = w.exercise_id
  and w.session_track <> 'lifestyle'
  and d.day_label ~* '^\s*(rest\M(?![[:space:]-]*pause)|off\s*(day)?\s*$)';

-- ===== VOICE, VIDEO & SCREEN REPLIES ON WORKOUTS AND FORM CHECKS (Update 240) =====
-- Run once in the Supabase SQL Editor BEFORE merging. Safe to re-run.
-- Lists the recordings that belong to a comment: [{ kind, path, seconds, at, source }].
-- The files go in the private 'checkin-replies' bucket from Update 202, under the
-- client's own folder, so its existing rules already cover who can play them.
alter table session_comments add column if not exists media jsonb not null default '[]';
alter table form_check_comments add column if not exists media jsonb not null default '[]';

-- ===== CLIENT APP COLORS (Update 249) =====
-- Run once in the Supabase SQL Editor BEFORE merging. Safe to re-run.
-- Remembers the app color each client picks, and Night or Day. Clients can only
-- change their own, and only to a color on this list (same as src/lib/themes.js).
alter table profiles add column if not exists theme text;
alter table profiles add column if not exists theme_mode text;

drop function if exists public.set_my_theme(text);   -- the first version, color only
create or replace function public.set_my_theme(p_theme text, p_mode text)
returns void language plpgsql security definer set search_path = public as $fn$
declare
  me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if p_theme is null or not (p_theme = any (array['orange','gold','green','teal','blue','purple','pink','silver'])) then
    raise exception 'That color is not available.' using errcode = '22023';
  end if;
  if p_mode is null or p_mode not in ('night', 'day') then
    raise exception 'Pick night or day.' using errcode = '22023';
  end if;
  -- the profile guard keeps every other field locked; this opens it for this
  -- one update to this one row (same switch Update 182 uses), then closes it
  perform set_config('workhorse.self_adjust', me::text, true);
  update profiles set theme = p_theme, theme_mode = p_mode where id = me;
  perform set_config('workhorse.self_adjust', 'off', true);
end $fn$;

revoke all on function public.set_my_theme(text, text) from public, anon;
grant execute on function public.set_my_theme(text, text) to authenticated;
