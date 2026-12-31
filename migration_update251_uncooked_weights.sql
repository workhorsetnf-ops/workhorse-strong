-- ===== UNCOOKED WEIGHTS FOR EVERYONE (Update 251) =====
-- 1. Adds raw / dry foods to the food library.
-- 2. Converts every client's current meal plan and every saved meal plan
--    template from cooked to uncooked grams. Macros stay the same.
-- Backs up first, all or nothing, and the conversion only ever runs once.
begin;

insert into food_library (name, category, protein, carbs, fat, fiber)
select v.name, v.category, v.protein, v.carbs, v.fat, v.fiber
from (values
  ('Chicken Breast (raw)',   'Protein', 22.5, 0,    2.6,  0),
  ('93/7 Ground Beef (raw)', 'Protein', 20.9, 0,    7,    0),
  ('Salmon (raw)',           'Protein', 20.4, 0,    13.4, 0),
  ('White Rice (dry)',       'Carb',    7.1,  80,   0.7,  1.3),
  ('Pasta (dry)',            'Carb',    13,   75,   1.5,  3.2),
  ('Potato (raw)',           'Carb',    2.1,  17.5, 0.1,  2.1),
  ('Sweet Potato (raw)',     'Carb',    1.6,  20.1, 0.1,  3),
  ('Broccoli (raw)',         'Veg',     2.8,  6.6,  0.4,  2.6),
  ('Green Beans (raw)',      'Veg',     1.8,  7,    0.2,  2.7)
) as v(name, category, protein, carbs, fat, fiber)
where not exists (select 1 from food_library f where lower(trim(f.name)) = lower(v.name));

do $$
declare
  t record; m jsonb; it jsonb; f record; g numeric; ms jsonb; its jsonb; sw text; was_raw boolean;
  potato_old constant text := 'Potatoes for rice (3/4 of the weight) or pasta (2/3 of the weight).';
  potato_new constant text := 'Potatoes for rice or pasta, weighed dry (1/4 of the weight).';
  cooked_note constant text := ' (meat, rice, pasta and potato weights in this swap are cooked)';
  has_food constant text := '(chicken|beef|turkey|steak|sirloin|salmon|tuna|fish|cod|tilapia|shrimp|pork|bison|\mrice\M(?! cake)|pasta|potato)';
begin
  if to_regclass('public.backup_251_items') is not null then return; end if;   -- already converted

  create table public.backup_251_items as select * from meal_plan_items;
  create table public.backup_251_meals as select * from meal_plan_meals;
  create table public.backup_251_templates as select * from plan_templates where kind = 'meal_plan';
  alter table public.backup_251_items enable row level security;      -- no policies: only you, here in Supabase
  alter table public.backup_251_meals enable row level security;
  alter table public.backup_251_templates enable row level security;

  create temp table cook_map on commit drop as
  select c.old_name, c.macro, l.id, l.name, l.category, l.protein, l.carbs, l.fat, l.fiber
  from (values
    ('chicken breast (cooked)',   'chicken breast (raw)',   'p'),
    ('93/7 ground beef (cooked)', '93/7 ground beef (raw)', 'p'),
    ('salmon (cooked)',           'salmon (raw)',           'p'),
    ('white rice (cooked)',       'white rice (dry)',       'c'),
    ('pasta (cooked)',            'pasta (dry)',            'c'),
    ('potato (baked)',            'potato (raw)',           'c'),
    ('sweet potato (baked)',      'sweet potato (raw)',     'c')
  ) as c(old_name, new_name, macro)
  join food_library l on lower(trim(l.name)) = c.new_name
  where case c.macro when 'p' then l.protein else l.carbs end > 0;

  -- swap lines first, while we can still see which meals were cooked weights
  update meal_plan_meals set swap = replace(swap, potato_old, potato_new) where swap like '%' || potato_old || '%';
  update meal_plan_meals pm set swap = pm.swap || cooked_note
  where pm.swap ~* '\d\s*(g|oz)\M' and pm.swap ~* has_food and pm.swap !~* '\m(cooked|raw|uncooked)\M'
    and not exists (select 1 from meal_plan_items i where i.meal_id = pm.id and i.food_name ~* '\(raw\)|(rice|pasta) \(dry\)');

  -- live plans
  update meal_plan_items i set
    grams = case when x.g < 100 then round(x.g) else round(x.g / 5) * 5 end,
    food_id = c.id, food_name = c.name, category = c.category,
    protein100 = c.protein, carbs100 = c.carbs, fat100 = c.fat, fiber100 = c.fiber,
    note = replace(coalesce(i.note, ''), 'Weigh after cooking', 'Weigh raw, before cooking')
  from cook_map c, lateral (select 1) one,
       lateral (select s.id, s.grams * case c.macro when 'p' then s.protein100 / c.protein else s.carbs100 / c.carbs end as g from meal_plan_items s) x
  where x.id = i.id and lower(trim(i.food_name)) = c.old_name and x.g > 0;
  update meal_plan_items set food_name = 'Black Beans (canned, drained)' where lower(trim(food_name)) = 'black beans (cooked)';

  -- saved templates (same maths, stored as JSON)
  for t in select id, data from plan_templates where kind = 'meal_plan' and jsonb_typeof(data->'meals') = 'array' loop
    ms := '[]';
    for m in select value from jsonb_array_elements(t.data->'meals') loop
      its := '[]'; was_raw := false;
      for it in select value from jsonb_array_elements(coalesce(m->'items', '[]')) loop
        if it->>'food_name' ~* '\(raw\)|(rice|pasta) \(dry\)' then was_raw := true; end if;
        select * into f from cook_map where old_name = lower(trim(it->>'food_name'));
        if found then
          g := (it->>'grams')::numeric * case f.macro when 'p' then (it->>'protein100')::numeric / f.protein else (it->>'carbs100')::numeric / f.carbs end;
          if g > 0 then
            it := it || jsonb_build_object('grams', case when g < 100 then round(g) else round(g / 5) * 5 end,
              'food_id', f.id, 'food_name', f.name, 'category', f.category,
              'protein100', f.protein, 'carbs100', f.carbs, 'fat100', f.fat, 'fiber100', f.fiber,
              'note', replace(coalesce(it->>'note', ''), 'Weigh after cooking', 'Weigh raw, before cooking'));
          end if;
        elsif lower(trim(it->>'food_name')) = 'black beans (cooked)' then
          it := it || '{"food_name": "Black Beans (canned, drained)"}';
        end if;
        its := its || jsonb_build_array(it);
      end loop;
      sw := replace(coalesce(m->>'swap', ''), potato_old, potato_new);
      if not was_raw and sw ~* '\d\s*(g|oz)\M' and sw ~* has_food and sw !~* '\m(cooked|raw|uncooked)\M' then sw := sw || cooked_note; end if;
      ms := ms || jsonb_build_array(m || jsonb_build_object('items', its, 'swap', sw));
    end loop;
    update plan_templates set data = jsonb_set(t.data, '{meals}', ms) where id = t.id;
  end loop;

  -- the group nutrition guide, if you've saved your own copy
  if to_regclass('public.group_guides') is not null then
    update group_guides set body_md = replace(body_md,
      '**Weigh your food cooked.** Meat, rice and potatoes are listed as cooked weights.',
      '**Weigh your food uncooked.** Meat and potatoes raw, rice, oats and pasta dry, before you cook them.');
  end if;
end $$;

commit;

-- Foods this couldn't safely convert. Fix these by hand in each client's plan.
select p.full_name as client, m.label as meal, i.food_name as food, i.grams,
  case when i.food_name ~* '\m(cooked|baked|grilled|roasted|boiled|steamed)\M' then 'still a cooked weight' else 'doesn''t say raw or cooked' end as why
from meal_plan_items i
join meal_plan_meals m on m.id = i.meal_id
join profiles p on p.id = i.client_id
where i.food_name !~* '\m(raw|dry|uncooked|deli|canned|jerky)\M'
  and (i.food_name ~* '\m(cooked|baked|grilled|roasted|boiled|steamed)\M'
    or i.food_name ~* '(chicken|beef|turkey|steak|sirloin|round|salmon|tuna|tilapia|\mcod\M|shrimp|pork|bison|pasta|potato|\mrice\M(?! cake))')
  and i.food_name !~* 'cream of rice'
order by 1, 2, 3;
