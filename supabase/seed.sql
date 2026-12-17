-- Demo farm for local development only. Never run this on a hosted project.
-- Every account uses the password: kuku-demo-1
--   owner@farm.test    Owner
--   manager@farm.test  Manager
--   aline@farm.test    Worker, House 1
--   eric@farm.test     Worker, House 2
--   grace@farm.test    Worker, House 3
--   viewer@farm.test   Viewer
-- Size follows the default in docs/open-questions-answers.md (about 2,000 birds, 3 workers), plus a third and
-- an empty fourth house, half cleaned, to try access rules, transfers and cleaning.

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                        confirmation_token, recovery_token, email_change, email_change_token_new)
select '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated', email,
       extensions.crypt('kuku-demo-1', extensions.gen_salt('bf')), now(),
       '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', name), now(), now(), '', '', '', ''
from (values ('owner@farm.test', 'Diane Uwase'), ('manager@farm.test', 'Jean Mugabo'), ('aline@farm.test', 'Aline Iradukunda'),
             ('eric@farm.test', 'Eric Habimana'), ('grace@farm.test', 'Grace Mukamana'), ('viewer@farm.test', 'Paul Nkusi')) u (email, name);

insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), id::text, id, jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true),
       'email', now(), now(), now()
from auth.users where email like '%@farm.test';

do $$
declare
  v_owner uuid := (select id from auth.users where email = 'owner@farm.test');
  v_farm uuid := gen_random_uuid();
  v_breed uuid := gen_random_uuid();
  v_house uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  v_batch uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  v_worker uuid[] := array(select u.id from unnest(array['aline', 'eric', 'grace']) with ordinality n (name, i)
                           join auth.users u on u.email = n.name || '@farm.test' order by n.i);
  v_count int[] := array[1000, 800, 420];
  v_age int[] := array[210, 122, 46];
  v_stay int[] := array[60, 45, 46];
  v_day int;
  i int;
begin
  insert into public.farms (id, name, location, created_by) values (v_farm, 'Inkoko Demo Farm', 'Rwamagana', v_owner);
  insert into public.farm_members (farm_id, user_id, role_code, created_by)
  select v_farm, id, case split_part(email, '@', 1) when 'owner' then 'owner' when 'manager' then 'manager'
                     when 'viewer' then 'viewer' else 'worker' end, v_owner
  from auth.users where email like '%@farm.test';
  insert into public.breeds (id, farm_id, name, supplier, guide_version, created_by)
  values (v_breed, v_farm, 'ISA Brown', 'Demo hatchery', 'Cage production guide', v_owner);
  insert into public.houses (id, farm_id, name, type, capacity, status, created_by) values
    (v_house[1], v_farm, 'House 1', 'laying', 1200, 'empty', v_owner),
    (v_house[2], v_farm, 'House 2', 'laying', 1000, 'empty', v_owner),
    (v_house[3], v_farm, 'House 3', 'brooding', 600, 'empty', v_owner),
    (v_house[4], v_farm, 'House 4', 'rearing', 500, 'ready', v_owner);

  for i in 1..3 loop
    insert into public.house_assignments (id, farm_id, user_id, house_id, start_date, created_by)
    values (gen_random_uuid(), v_farm, v_worker[i], v_house[i], current_date - 60, v_owner);
    insert into public.batches (id, farm_id, code, breed_id, source, arrival_type, hatch_date, hatch_date_estimated, arrival_date,
                                opening_count, health_warning, created_by)
    values (v_batch[i], v_farm, 'ISA-' || to_char(current_date - v_age[i], 'YYMM') || '-' || i, v_breed, 'Demo hatchery',
            case i when 2 then 'month_old' else 'day_old' end, current_date - v_age[i], i = 2,
            current_date - v_age[i] + case i when 2 then 30 else 0 end, v_count[i],
            case i when 2 then 'Vaccination record from the supplier is incomplete' end, v_owner);
    insert into public.batch_placements (id, farm_id, batch_id, house_id, start_date, created_by)
    values (gen_random_uuid(), v_farm, v_batch[i], v_house[i], current_date - v_stay[i], v_owner);
    insert into public.bird_movements (id, farm_id, batch_id, house_id, type, quantity, recorded_at, received_at, event_at, created_by)
    values (gen_random_uuid(), v_farm, v_batch[i], v_house[i], 'placed', v_count[i],
            now() - make_interval(days => v_stay[i]), now() - make_interval(days => v_stay[i]), now() - make_interval(days => v_stay[i]), v_owner);
    -- A quiet, repeatable pattern of losses, with one bad day in House 3.
    for v_day in reverse v_stay[i] - 1..1 loop
      if (v_day * 7 + i * 3) % 5 < 2 or (i = 3 and v_day = 3) then
        insert into public.bird_movements (id, farm_id, batch_id, house_id, type, quantity, cause, recorded_at, received_at, event_at, created_by)
        values (gen_random_uuid(), v_farm, v_batch[i], v_house[i], case when v_day % 9 = 0 then 'culled' else 'died' end,
                case when i = 3 and v_day = 3 then 7 else 1 + (v_day + i) % 2 end,
                (array['Unknown', 'Weak bird', 'Injury', 'Heat'])[1 + v_day % 4],
                date_trunc('day', now()) - make_interval(days => v_day) + interval '5 hours',
                date_trunc('day', now()) - make_interval(days => v_day) + interval '5 hours 10 minutes',
                date_trunc('day', now()) - make_interval(days => v_day) + interval '5 hours', v_worker[i]);
      end if;
    end loop;
  end loop;
end $$;

-- Feed for each age. The pullet feed is nearly finished, so the warning for it shows.
insert into public.feed_types (id, farm_id, name, stage, bag_weight_kg, created_by)
select gen_random_uuid(), f.id, x.name, x.stage, 50, (select id from auth.users where email = 'manager@farm.test')
from public.farms f, (values ('Layer mash', 'layer'), ('Pullet mash', 'pullet'), ('Grower mash', 'grower')) x (name, stage)
where f.name = 'Inkoko Demo Farm';
insert into public.feed_movements (id, farm_id, feed_type_id, type, kg, bags, recorded_at, created_by)
select gen_random_uuid(), farm_id, id, 'received', n * 50, n, now() - interval '15 days', created_by
from (select *, case stage when 'layer' then 60 when 'pullet' then 28 else 20 end as n from public.feed_types) x;

-- Two weeks of daily work. House 3 has no record for yesterday, so the missing-record notice shows.
do $$
declare
  v_farm uuid := (select id from public.farms where name = 'Inkoko Demo Farm' order by created_at limit 1);
  v_manager uuid := (select id from auth.users where email = 'manager@farm.test');
  h record;
  v_at timestamptz;
  v_lay int;
  v_day int;
begin
  for h in
    select x.id, x.name, p.batch_id, a.user_id, row_number() over (order by x.name)::int as n,
           (select live_birds from public.house_live_counts l where l.house_id = x.id and l.batch_id = p.batch_id)::int as live
    from public.houses x
    join public.batch_placements p on p.house_id = x.id and p.end_date is null
    join public.house_assignments a on a.house_id = x.id and a.end_date is null
    where x.farm_id = v_farm and x.name in ('House 1', 'House 2', 'House 3')
  loop
    for v_day in reverse 14..1 loop
      continue when h.n = 3 and v_day = 1;
      v_at := date_trunc('day', now()) - make_interval(days => v_day) + interval '5 hours';
      insert into public.daily_checks (id, farm_id, batch_id, house_id, check_date, deaths_entered, feed_type_id, feed_kg, water_l, temp_c, remarks,
                                       recorded_at, received_at, created_by)
      values (gen_random_uuid(), v_farm, h.batch_id, h.id, v_at::date, true,
              (select id from public.feed_types where farm_id = v_farm and stage = (array['layer', 'pullet', 'grower'])[h.n]),
              round(h.live * (array[0.115, 0.095, 0.06])[h.n]), round(h.live * (array[0.23, 0.19, 0.12])[h.n]), 22 + (v_day * 3 + h.n) % 5,
              case when h.n = 1 and v_day = 4 then 'One drinker line leaked. Fixed before noon.' end, v_at, v_at + interval '10 minutes', h.user_id);
      continue when h.n <> 1;
      v_lay := round(h.live * (0.86 + ((v_day * 7) % 6) * 0.01));
      insert into public.egg_collections (id, farm_id, batch_id, house_id, collected_at, good, broken, dirty, recorded_at, received_at, created_by)
      values
        (gen_random_uuid(), v_farm, h.batch_id, h.id, v_at + interval '3 hours', round(v_lay * 0.65), 3 + v_day % 4, 5 + v_day % 3,
         v_at + interval '3 hours', v_at + interval '4 hours', h.user_id),
        (gen_random_uuid(), v_farm, h.batch_id, h.id, v_at + interval '9 hours', round(v_lay * 0.32), 1 + v_day % 3, 2 + v_day % 4,
         v_at + interval '9 hours', v_at + interval '10 hours', h.user_id);
      if v_day % 3 = 1 then
        insert into public.egg_movements (id, farm_id, type, quantity, destination, reason, recorded_at, received_at, created_by)
        values (gen_random_uuid(), v_farm, 'out', case when v_day = 13 then 1500 else 2400 end, 'sold', 'Market day',
                v_at + interval '10 hours', v_at + interval '10 hours', v_manager);
      end if;
    end loop;
  end loop;

  insert into public.tasks (id, farm_id, house_id, title, due_date, assigned_to, created_by)
  select gen_random_uuid(), v_farm, (select id from public.houses where farm_id = v_farm and name = t.house), t.title, current_date + t.due,
         (select id from auth.users where email = t.person || '@farm.test'), v_manager
  from (values ('House 1', 'Clean the drinkers', 0, 'aline'), ('House 1', 'Change the footbath', -1, 'aline'),
               ('House 2', 'Weigh 20 birds', 0, 'eric'), ('House 3', 'Check the brooder temperature at night', 0, 'grace'),
               (null, 'Order egg trays', 2, 'manager')) t (house, title, due, person);
end $$;

-- Farm care. A batch left House 4 six days ago, and half of the cleaning is done, so the house refuses the next one for now.
do $$
declare
  v_farm uuid := (select id from public.farms where name = 'Inkoko Demo Farm' order by created_at limit 1);
  v_manager uuid := (select id from auth.users where email = 'manager@farm.test');
  v_house uuid := (select id from public.houses where farm_id = v_farm and name = 'House 4');
  v_batch uuid := gen_random_uuid();
begin
  insert into public.batches (id, farm_id, code, breed_id, source, arrival_type, hatch_date, arrival_date, opening_count, created_by)
  values (v_batch, v_farm, 'ISA-OLD', (select id from public.breeds where farm_id = v_farm), 'Demo hatchery', 'day_old', current_date - 120, current_date - 120, 300, v_manager);
  insert into public.batch_placements (id, farm_id, batch_id, house_id, start_date, end_date, created_by)
  values (gen_random_uuid(), v_farm, v_batch, v_house, current_date - 120, current_date - 6, v_manager);
  insert into public.bird_movements (id, farm_id, batch_id, house_id, type, quantity, cause, recorded_at, received_at, event_at, created_by) values
    (gen_random_uuid(), v_farm, v_batch, v_house, 'placed', 300, null, now() - interval '120 days', now() - interval '120 days', now() - interval '120 days', v_manager),
    (gen_random_uuid(), v_farm, v_batch, v_house, 'removed', 300, 'sold', now() - interval '6 days', now() - interval '6 days', now() - interval '6 days', v_manager);
  update public.batches set status = 'closed', closed_date = current_date - 6 where id = v_batch;

  insert into public.cleaning_records (id, farm_id, house_id, cleaned_on, checklist, done_by, recorded_at, created_by)
  values (gen_random_uuid(), v_farm, v_house, current_date - 4, '["litter_out", "washed", "water_lines"]',
          (select id from auth.users where email = 'grace@farm.test'), now() - interval '4 days', v_manager);
  insert into public.manure_records (id, farm_id, house_id, removed_on, quantity, unit, storage, destination, recorded_at, created_by)
  select gen_random_uuid(), v_farm, h.id, current_date - x.ago, x.n, 'bags', x.storage, x.destination, now() - make_interval(days => x.ago), v_manager
  from (values ('House 4', 5, 38, null, 'own_crops'), ('House 1', 3, 14, 'Shed behind House 2', null)) x (house, ago, n, storage, destination)
  join public.houses h on h.farm_id = v_farm and h.name = x.house;
  insert into public.litter_records (id, farm_id, house_id, action, material, condition, recorded_at, created_by)
  select gen_random_uuid(), v_farm, h.id, x.action, x.material, x.condition, now() - make_interval(days => x.ago), v_manager
  from (values ('House 3', 2, 'topped_up', 'Wood shavings', 'dry'), ('House 2', 1, 'checked', null, 'damp')) x (house, ago, action, material, condition)
  join public.houses h on h.farm_id = v_farm and h.name = x.house;
  insert into public.visitors (id, farm_id, name, purpose, recent_poultry_contact, entered_at, house_ids, recorded_at, created_by)
  values (gen_random_uuid(), v_farm, 'Dr. Claire Example', 'Looked at the young birds', true, now() - interval '3 days',
          array(select id from public.houses where farm_id = v_farm and name = 'House 3'), now() - interval '3 days', v_manager);
end $$;

-- Plans and health. The vaccination programme is made up for trying the app: its dates follow the timing windows
-- in the specification, but a real one must come from the farm's vet. Medicine names and withdrawal days are examples.
do $$
declare
  v_farm uuid := (select id from public.farms where name = 'Inkoko Demo Farm' order by created_at limit 1);
  v_owner uuid := (select id from auth.users where email = 'owner@farm.test');
  v_manager uuid := (select id from auth.users where email = 'manager@farm.test');
  v_breed uuid := (select id from public.breeds where farm_id = v_farm);
  v_vet uuid := gen_random_uuid();
  v_advice uuid := gen_random_uuid();
  v_plan uuid := gen_random_uuid();
  v_feeding uuid;
  b record;
  r record;
begin
  if not exists (select 1 from public.plan_templates where breed_id = v_breed) then
    perform app.seed_isa_brown(v_farm, v_breed, v_owner);
  end if;
  v_feeding := (select id from public.plan_templates where breed_id = v_breed and type = 'feeding' and version = 1);

  create temp table demo_medicine on commit drop as
  select gen_random_uuid() as id, gen_random_uuid() as lot, * from (values
    ('Marek vaccine', 'vaccine', 'doses', 0, 0), ('Gumboro vaccine', 'vaccine', 'doses', 0, 0),
    ('Newcastle and bronchitis vaccine', 'vaccine', 'doses', 0, 0), ('Newcastle vaccine, injected', 'vaccine', 'doses', 0, 21),
    ('Fowl pox vaccine', 'vaccine', 'doses', 0, 21), ('Example antibiotic', 'antibiotic', 'g', 7, 10),
    ('Multivitamin', 'vitamin', 'g', 0, 0)) m (name, category, unit, egg, meat);
  insert into public.medicines (id, farm_id, name, category, unit, egg_withdrawal_days, meat_withdrawal_days, created_by)
  select id, v_farm, name, category, unit, egg, meat, v_manager from demo_medicine;
  insert into public.medicine_lots (id, farm_id, medicine_id, lot_number, expiry_date, created_by)
  select lot, v_farm, id, upper(left(name, 3)) || '-2611', current_date + case name when 'Fowl pox vaccine' then 20 else 200 end, v_manager from demo_medicine;
  insert into public.medicine_lots (id, farm_id, medicine_id, lot_number, expiry_date, created_by)
  select gen_random_uuid(), v_farm, id, 'GUM-2505', current_date - 12, v_manager from demo_medicine where name = 'Gumboro vaccine';
  insert into public.medicine_movements (id, farm_id, lot_id, type, quantity, recorded_at, created_by)
  select gen_random_uuid(), v_farm, lot, 'received', case unit when 'doses' then 2000 else 1000 end, now() - interval '5 days', v_manager from demo_medicine;

  insert into public.vet_contacts (id, farm_id, name, phone, licence_number, created_by)
  values (v_vet, v_farm, 'Dr. Claire Example', '+250 700 000 000', 'DEMO-001', v_manager);
  insert into public.vet_consultations (id, farm_id, vet_id, consulted_on, channel, advice, recorded_at, created_by)
  values (v_advice, v_farm, v_vet, current_date - 60, 'visit', 'Demo text: agreed the vaccination programme for this farm.', now() - interval '60 days', v_manager);

  insert into public.plan_templates (id, farm_id, breed_id, type, name, version, created_by)
  values (v_plan, v_farm, v_breed, 'medication', 'Demo vaccination programme', 1, v_manager);
  insert into public.plan_rules (id, farm_id, template_id, action, title, instructions, trigger, value, window_days, min_gap_days, medicine_id, created_by)
  select gen_random_uuid(), v_farm, v_plan, 'vaccination', x.title, x.how, 'age_day', x.day, x.win, x.gap, m.id, v_manager
  from (values ('Marek, at the hatchery', null, 0, 0, null, 'Marek vaccine'), ('Newcastle and bronchitis 1', 'Eye drop', 10, 3, null, 'Newcastle and bronchitis vaccine'),
               ('Gumboro 1', 'In drinking water', 16, 2, null, 'Gumboro vaccine'), ('Gumboro 2', 'In drinking water', 23, 2, 5, 'Gumboro vaccine'),
               ('Gumboro 3', 'In drinking water', 30, 2, 5, 'Gumboro vaccine'), ('Newcastle and bronchitis 2', 'In drinking water', 47, 5, 21, 'Newcastle and bronchitis vaccine'),
               ('Fowl pox', 'Wing web', 56, 40, null, 'Fowl pox vaccine'), ('Newcastle, injected', 'Injection', 84, 14, 28, 'Newcastle vaccine, injected')) x (title, how, day, win, gap, medicine)
  join demo_medicine m on m.name = x.medicine;

  perform set_config('app.server_write', 'on', true);
  update public.plan_templates set status = 'active', activated_by = v_owner, activated_at = now() - interval '50 days' where id in (v_feeding, v_plan);
  update public.plan_templates set consultation_id = v_advice where id = v_plan;
  perform set_config('app.server_write', '', true);

  -- The batches were here first, so earlier doses come from their records. One is missing in House 2.
  for b in select x.id, x.hatch_date, h.name as house, h.id as house_id from public.batches x
           join public.batch_placements p on p.batch_id = x.id and p.end_date is null join public.houses h on h.id = p.house_id
           where x.farm_id = v_farm and h.name in ('House 1', 'House 2', 'House 3') loop
    perform app.start_plan(b.id, v_plan, current_date);
    perform app.start_plan(b.id, v_feeding, current_date);
    for r in select * from public.batch_plan_rules where batch_id = b.id and status = 'supplier_to_confirm' order by due_date loop
      continue when b.house = 'House 2' and r.copied_rule ->> 'title' = 'Fowl pox';
      insert into public.prior_vaccinations (id, farm_id, batch_id, medicine_id, batch_plan_rule_id, given_on, recorded_at, created_by)
      values (gen_random_uuid(), v_farm, b.id, r.medicine_id, r.id, r.due_date, now(), v_manager);
    end loop;
    -- The older batches are past these feeds already.
    if b.house <> 'House 3' then
      update public.batch_plan_rules set status = 'skipped', change_reason = 'Already on a later feed'
      where batch_id = b.id and status = 'scheduled' and (b.house = 'House 1' or copied_rule ->> 'trigger' = 'weight_g');
    end if;
    if b.house = 'House 3' then
      insert into public.weight_samples (id, farm_id, batch_id, house_id, birds_weighed, average_g, uniformity_pct, recorded_at, created_by)
      select gen_random_uuid(), v_farm, b.id, b.house_id, 20, g, u, now() - make_interval(days => d), v_manager
      from (values (25, 190, 78), (18, 262, 80), (4, 455, 82)) w (d, g, u);
    end if;
  end loop;
end $$;
