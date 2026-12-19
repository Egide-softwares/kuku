-- Two years of use on a second demo farm, for local development only. Never run this on a hosted project.
-- Run with `pnpm seed:years` after `pnpm seed`: it uses the same demo accounts (see supabase/seed.sql), and the owner
-- moves between the farms under My farms. Records go through the same database rules as the app's, written as
-- the server, so flags, the egg store, feed and medicine stock, and house status are worked out as usual.
--
-- The farm, Kuku Hills, in Bugesera:
--   House 1 and House 2: laying. House 3: brooding. House 4: rearing. House 5: fattening (broilers). Isolation.
--   ISA-L1: 1,000 day-old chicks two years ago, laid for a year, sold as spent hens. House 1 was cleaned after.
--   ISA-L2: 1,180 pullets bought at a month old, laying in House 2 now.
--   ISA-L3: 900 day-old chicks four months ago, moved to House 1 two weeks ago, about to lay.
--   Broilers: a batch of 500 every 54 days in House 5. Thirteen are sold, one is growing.
--
-- What did not go as planned, and what the farm did about it:
--   - Day 200: many deaths in House 1. The vet came, sick birds went to isolation, an antibiotic held the eggs,
--     and the held eggs were thrown away. 18 birds came back, 7 died.
--   - Day 236 to 257: layer mash deliveries were not written down, the stock went below zero, and a count put
--     it right, with the owner's approval.
--   - Day 300: no daily record for House 1, the worker was ill. It was written down two days later for its day.
--   - Day 350: House 1's day written twice, by the worker and the manager. The manager's copy was cancelled
--     by a correction and the flag marked as checked.
--   - Day 382: ISA-L2 moved to House 2 over its capacity, with a reason.
--   - Day 400: a lot of Newcastle vaccine expired and was thrown away.
--   - Day 410: a burst pipe in House 2, water down by half for a day.
--   - Day 420: 5,400 eggs typed for 540, corrected the same day.
--   - Day 455: 12 deaths typed for 2, corrected.
--   - Day 470 to 476: a heat wave. More deaths, less feed eaten, multivitamin in the water, a broiler batch
--     sold light.
--   - Day 480: Grace left. Eric took over House 3 and House 4.
--   - Day 520: a medicine count the owner refused: count again.
--   - Day 530: 15 hens missing from House 2 at a count: theft, reported.
--   - Day 610: the egg store counted 45 short (rats).
--   - Day 640: a treatment started on the wrong batch, cancelled, and started on the right one.
--   - Broilers: one batch arrived with 60 chicks over the house's capacity, one was sold a week late.
--   - Last days: a feed count waiting for the owner, a refused record on a phone, and the usual alerts.

do $$
begin
  if exists (select 1 from public.farms where name = 'Kuku Hills Farm') then
    raise exception 'The two-year demo farm is already there.' using errcode = 'P0001';
  end if;
end $$;

create function pg_temp.at(p_day date, p_hour double precision) returns timestamptz language sql immutable as $$
  select (p_day::timestamp + p_hour * interval '1 hour') at time zone 'Africa/Kigali'
$$;
create function pg_temp.rnd() returns numeric language sql volatile as $$ select random()::numeric $$;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$
  select id from auth.users where email = p_name || '@farm.test'
$$;
create function pg_temp.live(p_house uuid, p_batch uuid) returns int language sql stable as $$
  select coalesce(app.house_live(p_house, p_batch), 0)::int
$$;

create function pg_temp.move(p_farm uuid, p_batch uuid, p_house uuid, p_type text, p_qty int, p_at timestamptz, p_by uuid,
  p_cause text default null, p_to uuid default null, p_reason text default null, p_weight numeric default null) returns uuid
language plpgsql as $$
declare v uuid := gen_random_uuid();
begin
  insert into public.bird_movements (id, farm_id, batch_id, house_id, to_house_id, type, quantity, cause, reason, weight_kg, recorded_at, event_at, received_at, created_by)
  values (v, p_farm, p_batch, p_house, p_to, p_type, p_qty, p_cause, p_reason, p_weight, p_at, p_at, p_at + interval '25 minutes', p_by);
  return v;
end $$;

create function pg_temp.place(p_farm uuid, p_batch uuid, p_house uuid, p_day date, p_qty int, p_by uuid, p_reason text default null) returns void
language plpgsql as $$
begin
  insert into public.batch_placements (id, farm_id, batch_id, house_id, start_date, over_capacity_reason, created_by)
  values (gen_random_uuid(), p_farm, p_batch, p_house, p_day, p_reason, p_by);
  perform pg_temp.move(p_farm, p_batch, p_house, 'placed', p_qty, pg_temp.at(p_day, 8), p_by, null, null, p_reason);
end $$;

create function pg_temp.transfer(p_farm uuid, p_batch uuid, p_from uuid, p_to uuid, p_day date, p_qty int, p_by uuid, p_reason text default null) returns void
language plpgsql as $$
declare v_live int := pg_temp.live(p_from, p_batch);
begin
  if not exists (select 1 from public.batch_placements where batch_id = p_batch and house_id = p_to and end_date is null) then
    insert into public.batch_placements (id, farm_id, batch_id, house_id, start_date, over_capacity_reason, created_by)
    values (gen_random_uuid(), p_farm, p_batch, p_to, p_day, p_reason, p_by);
  end if;
  perform pg_temp.move(p_farm, p_batch, p_from, 'transfer', least(p_qty, v_live), pg_temp.at(p_day, 9), p_by, null, p_to, p_reason);
  if p_qty >= v_live then
    update public.batch_placements set end_date = p_day where batch_id = p_batch and house_id = p_from and end_date is null;
  end if;
end $$;

-- Every bird leaves: sold, then the batch closes and the house waits for cleaning.
create function pg_temp.sell_all(p_farm uuid, p_batch uuid, p_house uuid, p_day date, p_by uuid, p_kg_each numeric default null) returns void
language plpgsql as $$
declare v_live int := pg_temp.live(p_house, p_batch);
begin
  if v_live > 0 then
    perform pg_temp.move(p_farm, p_batch, p_house, 'removed', v_live, pg_temp.at(p_day, 10), p_by, 'sold', null, null,
                         case when p_kg_each is not null then round(v_live * p_kg_each, 1) end);
  end if;
  update public.batch_placements set end_date = p_day where batch_id = p_batch and end_date is null;
  update public.batches set status = 'closed', closed_date = p_day where id = p_batch;
end $$;

create function pg_temp.clean(p_farm uuid, p_house uuid, p_day date, p_by uuid, p_steps jsonb default app.cleaning_steps()) returns void
language sql as $$
  insert into public.cleaning_records (id, farm_id, house_id, cleaned_on, checklist, product, dilution, done_by, remarks, recorded_at, received_at, created_by)
  values (gen_random_uuid(), p_farm, p_house, p_day, p_steps,
          case when p_steps @> '["disinfected"]' then 'Virkon S' end, case when p_steps @> '["disinfected"]' then '1:100' end,
          p_by, null, pg_temp.at(p_day, 15), pg_temp.at(p_day, 15.5), p_by)
$$;

create function pg_temp.receive_feed(p_farm uuid, p_feed uuid, p_day date, p_bags int, p_by uuid) returns void language sql as $$
  insert into public.feed_movements (id, farm_id, feed_type_id, type, kg, bags, move_date, recorded_at, received_at, created_by)
  values (gen_random_uuid(), p_farm, p_feed, 'received', p_bags * 50, p_bags, p_day, pg_temp.at(p_day, 11), pg_temp.at(p_day, 11.2), p_by)
$$;

-- A dose given for the day's task, which marks the task done.
create function pg_temp.dose(p_farm uuid, p_batch uuid, p_house uuid, p_treatment uuid, p_medicine uuid, p_lot uuid, p_birds int, p_qty numeric, p_at timestamptz, p_by uuid) returns void
language sql as $$
  insert into public.treatment_doses (id, farm_id, task_id, treatment_id, batch_id, house_id, medicine_id, lot_id, birds_treated, quantity, given_by, given_at, recorded_at, received_at, created_by)
  values (gen_random_uuid(), p_farm,
          (select id from public.tasks where treatment_id = p_treatment and house_id = p_house and due_date = app.farm_date(p_farm, p_at) and status = 'open' limit 1),
          p_treatment, p_batch, p_house, p_medicine, p_lot, p_birds, p_qty, p_by, p_at, p_at, p_at + interval '30 minutes', p_by)
$$;

-- A lot that is in date and has enough left. When none has, the manager buys a new one that day.
create function pg_temp.lot_for(p_farm uuid, p_medicine uuid, p_day date, p_need numeric, p_by uuid) returns uuid
language plpgsql as $$
declare
  v uuid;
  v_unit text := (select unit from public.medicines where id = p_medicine);
begin
  select l.id into v from public.medicine_lots l left join public.medicine_stock s on s.lot_id = l.id
  where l.medicine_id = p_medicine and l.expiry_date > p_day + 5 and coalesce(s.available, 0) >= p_need
  order by l.expiry_date limit 1;
  if v is null then
    v := gen_random_uuid();
    insert into public.medicine_lots (id, farm_id, medicine_id, lot_number, expiry_date, created_by)
    values (v, p_farm, p_medicine, (select upper(left(name, 3)) from public.medicines where id = p_medicine) || '-' || to_char(p_day, 'YYMMDD'), p_day + 365, p_by);
    insert into public.medicine_movements (id, farm_id, lot_id, type, quantity, recorded_at, received_at, created_by)
    values (gen_random_uuid(), p_farm, v, 'received', greatest(case v_unit when 'doses' then 2000 else 1000 end, ceil(p_need / 500) * 500),
            pg_temp.at(p_day, 6.5), pg_temp.at(p_day, 6.6), p_by);
  end if;
  return v;
end $$;

-- A treatment, and a dose every day of it.
create function pg_temp.treat(p_farm uuid, p_batch uuid, p_medicine uuid, p_lot uuid, p_reason text, p_dose text, p_route text, p_from date, p_to date,
  p_by uuid, p_advice uuid default null, p_per_bird numeric default 1) returns uuid
language plpgsql as $$
declare
  v uuid := gen_random_uuid();
  v_day date;
  p record;
begin
  insert into public.treatments (id, farm_id, batch_id, medicine_id, consultation_id, reason, dose, route, start_date, end_date, recorded_at, received_at, created_by)
  values (v, p_farm, p_batch, p_medicine, p_advice, p_reason, p_dose, p_route, p_from, p_to, pg_temp.at(p_from, 7), pg_temp.at(p_from, 7.1), p_by);
  for v_day in select generate_series(p_from, p_to, interval '1 day')::date loop
    for p in select house_id from public.batch_placements where batch_id = p_batch and start_date <= v_day and (end_date is null or end_date > v_day) loop
      continue when pg_temp.live(p.house_id, p_batch) = 0;
      perform pg_temp.dose(p_farm, p_batch, p.house_id, v, p_medicine,
                           pg_temp.lot_for(p_farm, p_medicine, v_day, round(pg_temp.live(p.house_id, p_batch) * p_per_bird, 1), p_by),
                           pg_temp.live(p.house_id, p_batch), round(pg_temp.live(p.house_id, p_batch) * p_per_bird, 1), pg_temp.at(v_day, 7.5), p_by);
    end loop;
  end loop;
  return v;
end $$;

-- What a bird eats in grams a day, and what it weighs, by age in days. Rough guide values for the demo.
create function pg_temp.layer_feed(p_age int) returns numeric language sql immutable as $$
  select case when p_age < 7 then 12 when p_age < 14 then 18 when p_age < 21 then 25 when p_age < 28 then 32 when p_age < 42 then 40
              when p_age < 70 then 55 when p_age < 98 then 68 when p_age < 126 then 82 when p_age < 160 then 108 else 116 end
$$;
create function pg_temp.broiler_feed(p_age int) returns numeric language sql immutable as $$
  select case when p_age < 7 then 25 when p_age < 14 then 55 when p_age < 21 then 95 when p_age < 28 then 130 when p_age < 35 then 165 else 190 end
$$;
create function pg_temp.broiler_g(p_age int) returns numeric language sql immutable as $$
  select round(42 + 2600 * power(greatest(p_age, 0) / 42.0, 1.6))
$$;
create function pg_temp.layer_g(p_age int) returns numeric language sql immutable as $$
  select round(least(1950, 40 + 1600 * power(least(p_age, 150) / 140.0, 1.15)))
$$;
-- Eggs a day for every hen, by age. First eggs at 18 weeks, the top near 27 weeks, then slowly down.
create function pg_temp.lay(p_age int) returns numeric language sql immutable as $$
  select case when p_age < 126 then 0 when p_age < 154 then 0.04 + (p_age - 126) * 0.025 when p_age < 190 then 0.74 + (p_age - 154) * 0.0053
              when p_age < 300 then 0.93 else greatest(0.6, 0.93 - (p_age - 300) * 0.0006) end
$$;

do $$
declare
  v_owner uuid := pg_temp.person('owner');
  v_manager uuid := pg_temp.person('manager');
  v_aline uuid := pg_temp.person('aline');
  v_eric uuid := pg_temp.person('eric');
  v_grace uuid := pg_temp.person('grace');
  v_farm uuid := gen_random_uuid();
  v_start date := (now() at time zone 'Africa/Kigali')::date - 730;
  v_today date := (now() at time zone 'Africa/Kigali')::date;
  v_layer_breed uuid := gen_random_uuid();
  v_meat_breed uuid := gen_random_uuid();
  h1 uuid := gen_random_uuid(); h2 uuid := gen_random_uuid(); h3 uuid := gen_random_uuid();
  h4 uuid := gen_random_uuid(); h5 uuid := gen_random_uuid(); h6 uuid := gen_random_uuid();
  l1 uuid := gen_random_uuid(); l2 uuid := gen_random_uuid(); l3 uuid := gen_random_uuid();
  v_br uuid[] := array(select gen_random_uuid() from generate_series(0, 13));
  f_chick uuid := gen_random_uuid(); f_grower uuid := gen_random_uuid(); f_pullet uuid := gen_random_uuid();
  f_layer uuid := gen_random_uuid(); f_bstart uuid := gen_random_uuid(); f_bfinish uuid := gen_random_uuid();
  m_marek uuid := gen_random_uuid(); m_ndib uuid := gen_random_uuid(); m_gumboro uuid := gen_random_uuid();
  m_pox uuid := gen_random_uuid(); m_nd uuid := gen_random_uuid(); m_anti uuid := gen_random_uuid(); m_vit uuid := gen_random_uuid();
  m_wormer uuid := gen_random_uuid();
  v_vet uuid := gen_random_uuid();
  v_advice uuid;
  v_treat uuid;
  v_id uuid;
  v_id2 uuid;
  d int;
  v_day date;
  v_age int;
  v_live int;
  v_n int;
  v_feed uuid;
  v_kg numeric;
  v_water numeric;
  v_temp numeric;
  v_eggs int;
  v_k int;
  v_arrive int;
  v_sell int;
  v_have numeric;
  v_need numeric;
  v_hot boolean;
  v_note text;
  p record;
  f record;
begin
  perform setseed(0.2026);

  -- Farm, people, houses, breeds, feeds, medicines -------------------------------------------------------
  insert into public.farms (id, name, location, time_zone, created_by) values (v_farm, 'Kuku Hills Farm', 'Bugesera', 'Africa/Kigali', v_owner);
  insert into public.farm_members (farm_id, user_id, role_code, created_by)
  select v_farm, id, case split_part(email, '@', 1) when 'owner' then 'owner' when 'manager' then 'manager'
                     when 'viewer' then 'viewer' else 'worker' end, v_owner
  from auth.users where email like '%@farm.test';
  -- Alerts of the past are written below as they ended. The rules come back on at the end.
  update public.alert_rules set is_on = false where farm_id = v_farm;

  insert into public.houses (id, farm_id, name, type, capacity, status, created_by) values
    (h1, v_farm, 'House 1', 'laying', 1500, 'ready', v_owner), (h2, v_farm, 'House 2', 'laying', 1100, 'ready', v_owner),
    (h3, v_farm, 'House 3', 'brooding', 1000, 'ready', v_owner), (h4, v_farm, 'House 4', 'rearing', 1200, 'ready', v_owner),
    (h5, v_farm, 'House 5', 'fattening', 500, 'ready', v_owner), (h6, v_farm, 'Isolation', 'isolation', 60, 'ready', v_owner);
  insert into public.house_assignments (id, farm_id, user_id, house_id, start_date, end_date, created_by) values
    (gen_random_uuid(), v_farm, v_aline, h1, v_start, null, v_owner), (gen_random_uuid(), v_farm, v_aline, h6, v_start, null, v_owner),
    (gen_random_uuid(), v_farm, v_eric, h2, v_start, null, v_owner), (gen_random_uuid(), v_farm, v_eric, h5, v_start, null, v_owner),
    (gen_random_uuid(), v_farm, v_grace, h3, v_start, v_start + 480, v_owner), (gen_random_uuid(), v_farm, v_grace, h4, v_start, v_start + 480, v_owner),
    (gen_random_uuid(), v_farm, v_eric, h3, v_start + 480, null, v_manager), (gen_random_uuid(), v_farm, v_eric, h4, v_start + 480, null, v_manager);

  insert into public.breeds (id, farm_id, name, supplier, guide_version, purpose, lay_start_week, market_weight_g, created_by) values
    (v_layer_breed, v_farm, 'ISA Brown', 'Rwamagana Hatchery', 'Cage production guide', 'eggs', 18, null, v_owner),
    (v_meat_breed, v_farm, 'Cobb 500', 'Kigali Broiler Hatchery', 'Broiler performance guide', 'meat', null, 2200, v_owner);
  insert into public.breed_targets (id, farm_id, breed_id, age_week, feed_g_min, feed_g_max, weight_g_min, weight_g_max, created_by)
  select gen_random_uuid(), v_farm, v_layer_breed, w, pg_temp.layer_feed(w * 7 - 7) * 0.85, pg_temp.layer_feed(w * 7) * 1.15,
         pg_temp.layer_g(w * 7) * 0.92, pg_temp.layer_g(w * 7) * 1.08, v_owner from generate_series(1, 80) w
  union all
  select gen_random_uuid(), v_farm, v_meat_breed, w, pg_temp.broiler_feed(w * 7 - 7) * 0.85, pg_temp.broiler_feed(w * 7) * 1.15,
         pg_temp.broiler_g(w * 7) * 0.9, pg_temp.broiler_g(w * 7) * 1.1, v_owner from generate_series(1, 7) w;

  insert into public.feed_types (id, farm_id, name, stage, bag_weight_kg, created_by) values
    (f_chick, v_farm, 'Chick starter', 'starter', 50, v_manager), (f_grower, v_farm, 'Grower mash', 'grower', 50, v_manager),
    (f_pullet, v_farm, 'Pullet developer', 'pullet', 50, v_manager), (f_layer, v_farm, 'Layer mash', 'layer', 50, v_manager),
    (f_bstart, v_farm, 'Broiler starter', 'starter', 50, v_manager), (f_bfinish, v_farm, 'Broiler finisher', 'grower', 50, v_manager);

  insert into public.medicines (id, farm_id, name, category, unit, egg_withdrawal_days, meat_withdrawal_days, created_by) values
    (m_marek, v_farm, 'Marek vaccine', 'vaccine', 'doses', 0, 0, v_manager),
    (m_ndib, v_farm, 'Newcastle and bronchitis vaccine', 'vaccine', 'doses', 0, 0, v_manager),
    (m_gumboro, v_farm, 'Gumboro vaccine', 'vaccine', 'doses', 0, 0, v_manager),
    (m_pox, v_farm, 'Fowl pox vaccine', 'vaccine', 'doses', 0, 21, v_manager),
    (m_nd, v_farm, 'Newcastle vaccine, injected', 'vaccine', 'doses', 0, 21, v_manager),
    (m_anti, v_farm, 'Oxytetracycline 20%', 'antibiotic', 'g', 7, 10, v_manager),
    (m_vit, v_farm, 'Multivitamin', 'vitamin', 'g', 0, 0, v_manager),
    (m_wormer, v_farm, 'Piperazine dewormer', 'other', 'g', 7, 14, v_manager);
  update public.medicines set min_stock = case unit when 'doses' then 500 else 200 end where farm_id = v_farm;

  -- A lot of each, bought three times over the two years. Lots are named by medicine and month.
  for v_k in 0..2 loop
    for f in select id, unit, upper(left(name, 3)) as code from public.medicines where farm_id = v_farm loop
      v_id := gen_random_uuid();
      insert into public.medicine_lots (id, farm_id, medicine_id, lot_number, expiry_date, created_by)
      values (v_id, v_farm, f.id, f.code || '-' || to_char(v_start + v_k * 300, 'YYMM'), v_start + v_k * 300 + 395, v_manager);
      insert into public.medicine_movements (id, farm_id, lot_id, type, quantity, recorded_at, received_at, created_by)
      values (gen_random_uuid(), v_farm, v_id, 'received', case f.unit when 'doses' then 3000 else 1500 end, 
              pg_temp.at(v_start + v_k * 300, 10), pg_temp.at(v_start + v_k * 300, 10.2), v_manager);
    end loop;
  end loop;

  insert into public.vet_contacts (id, farm_id, name, phone, licence_number, created_by)
  values (v_vet, v_farm, 'Dr. Olivier Example', '+250 700 000 111', 'DEMO-VET-02', v_manager);

  -- The batches. Each opens on the day it arrives, in the loop below.
  insert into public.batches (id, farm_id, code, breed_id, source, arrival_type, hatch_date, arrival_date, opening_count, arrival_weight_g, health_warning, created_by) values
    (l1, v_farm, 'ISA-L1', v_layer_breed, 'Rwamagana Hatchery', 'day_old', v_start, v_start, 1000, 38, null, v_manager),
    (l2, v_farm, 'ISA-L2', v_layer_breed, 'Nyagatare Pullet Farm', 'month_old', v_start + 270, v_start + 300, 1180, 310,
     'The supplier''s vaccination card shows no Gumboro 3', v_manager),
    (l3, v_farm, 'ISA-L3', v_layer_breed, 'Rwamagana Hatchery', 'day_old', v_start + 600, v_start + 600, 900, 39, null, v_manager);
  for v_k in 0..13 loop
    v_arrive := 5 + v_k * 54;
    insert into public.batches (id, farm_id, code, breed_id, source, arrival_type, hatch_date, arrival_date, opening_count, arrival_weight_g, created_by)
    values (v_br[v_k + 1], v_farm, 'COBB-' || lpad((v_k + 1)::text, 2, '0'), v_meat_breed, 'Kigali Broiler Hatchery', 'day_old',
            v_start + v_arrive, v_start + v_arrive, case when v_k = 8 then 560 else 500 end, 42, v_manager);
  end loop;
  -- Batches that arrive later are not written down yet on the day before.
  -- (They stay open with no placement until their day; the loop places them.)

  -- Day by day ---------------------------------------------------------------------------------------------
  for d in 0..729 loop
    v_day := v_start + d;
    v_hot := d between 470 and 476;

    -- Arrivals, moves and departures.
    if d = 0 then
      perform pg_temp.receive_feed(v_farm, f_chick, v_day, 20, v_manager);
      perform pg_temp.place(v_farm, l1, h3, v_day, 1000, v_manager);
    elsif d = 42 then perform pg_temp.transfer(v_farm, l1, h3, h4, v_day, 100000, v_manager);
    elsif d = 45 then perform pg_temp.clean(v_farm, h3, v_day, v_grace);
    elsif d = 112 then perform pg_temp.transfer(v_farm, l1, h4, h1, v_day, 100000, v_manager);
    elsif d = 115 then perform pg_temp.clean(v_farm, h4, v_day, v_grace);
    elsif d = 300 then
      perform pg_temp.receive_feed(v_farm, f_grower, v_day, 30, v_manager);
      perform pg_temp.place(v_farm, l2, h4, v_day, 1180, v_manager);
    elsif d = 382 then
      perform pg_temp.transfer(v_farm, l2, h4, h2, v_day, 100000, v_manager, 'All pullets stay together. Extra feeders and a drinker line added');
    elsif d = 385 then perform pg_temp.clean(v_farm, h4, v_day, v_grace);
    elsif d = 560 then perform pg_temp.sell_all(v_farm, l1, h1, v_day, v_manager, 1.9);
    elsif d = 562 then
      -- The first cleaning missed the disinfection, so House 1 stayed "cleaning" until it was done.
      perform pg_temp.clean(v_farm, h1, v_day, v_aline, '["litter_out", "washed", "water_lines"]');
    elsif d = 566 then perform pg_temp.clean(v_farm, h1, v_day, v_aline, '["repaired", "disinfected", "dried"]');
    elsif d = 600 then
      perform pg_temp.receive_feed(v_farm, f_chick, v_day, 20, v_manager);
      perform pg_temp.place(v_farm, l3, h3, v_day, 900, v_manager);
    elsif d = 642 then perform pg_temp.transfer(v_farm, l3, h3, h4, v_day, 100000, v_manager);
    elsif d = 645 then perform pg_temp.clean(v_farm, h3, v_day, v_eric);
    elsif d = 712 then perform pg_temp.transfer(v_farm, l3, h4, h1, v_day, 100000, v_manager);
    elsif d = 716 then perform pg_temp.clean(v_farm, h4, v_day, v_eric);
    end if;

    -- Broilers: in on their day, sold at six weeks (one a week late), the house cleaned two days after.
    for v_k in 0..13 loop
      v_arrive := 5 + v_k * 54;
      v_sell := v_arrive + (case when v_k = 10 then 49 else 42 end);
      if d = v_arrive then
        perform pg_temp.receive_feed(v_farm, f_bstart, v_day, 12, v_manager);
        perform pg_temp.place(v_farm, v_br[v_k + 1], h5, v_day, case when v_k = 8 then 560 else 500 end, v_manager,
                              case when v_k = 8 then 'The hatchery sent 60 extra chicks free. Two more feeders' end);
      elsif d = v_sell then
        perform pg_temp.sell_all(v_farm, v_br[v_k + 1], h5, v_day, v_manager,
                                 case when v_k = 8 then 1.85 else pg_temp.broiler_g(v_sell - v_arrive) / 1000.0 - 0.15 end);
      elsif d = v_sell + 2 then
        perform pg_temp.clean(v_farm, h5, v_day, v_eric);
      end if;
    end loop;

    -- Isolation: sick hens in on day 200, back or dead two weeks later; again a few on day 500.
    if d = 200 then perform pg_temp.transfer(v_farm, l1, h1, h6, v_day, 25, v_manager);
    elsif d = 214 then perform pg_temp.transfer(v_farm, l1, h6, h1, v_day, 100000, v_manager);
    elsif d = 217 then perform pg_temp.clean(v_farm, h6, v_day, v_aline);
    elsif d = 500 then perform pg_temp.transfer(v_farm, l2, h2, h6, v_day, 10, v_manager);
    elsif d = 510 then perform pg_temp.transfer(v_farm, l2, h6, h2, v_day, 100000, v_manager);
    elsif d = 512 then perform pg_temp.clean(v_farm, h6, v_day, v_aline);
    end if;

    -- The daily work of each house and batch.
    for p in
      select pl.house_id, pl.batch_id, b.hatch_date, br.purpose, h.type, h.name,
             (select a.user_id from public.house_assignments a where a.house_id = pl.house_id and a.start_date <= v_day
                and (a.end_date is null or a.end_date > v_day) order by a.start_date desc limit 1) as worker
      from public.batch_placements pl join public.batches b on b.id = pl.batch_id join public.breeds br on br.id = b.breed_id
      join public.houses h on h.id = pl.house_id
      where pl.farm_id = v_farm and pl.start_date <= v_day and (pl.end_date is null or pl.end_date > v_day)
      order by h.name
    loop
      v_age := v_day - p.hatch_date;
      v_live := pg_temp.live(p.house_id, p.batch_id);
      continue when v_live = 0;

      -- Deaths, first thing in the morning.
      v_n := case
        when p.type = 'isolation' then case when d in (201, 202, 204, 206, 209, 211, 213) and p.batch_id = l1 then 1 when d = 503 then 1 else 0 end
        when p.purpose = 'meat' and v_age < 4 then floor(pg_temp.rnd() * 3)::int
        when p.purpose = 'meat' then case when pg_temp.rnd() < case when v_hot then 0.95 else 0.45 end then 1 + floor(pg_temp.rnd() * case when v_hot then 5 else 2 end)::int else 0 end
        when v_age < 7 then floor(pg_temp.rnd() * 3)::int
        when d = 200 and p.house_id = h1 then 14
        when d between 201 and 204 and p.house_id = h1 then 2 + floor(pg_temp.rnd() * 3)::int
        else case when pg_temp.rnd() < case when v_hot then 0.8 else 0.25 end then 1 + floor(pg_temp.rnd() * case when v_hot then 3 else 1.3 end)::int else 0 end end;
      if v_n > 0 then
        v_id := pg_temp.move(v_farm, p.batch_id, p.house_id, 'died', least(v_n, v_live),
          pg_temp.at(v_day, 6.5 + pg_temp.rnd()), coalesce(p.worker, v_manager),
          (array['Unknown', 'Weak bird', 'Injury', 'Heat', 'Pecking'])[case when v_hot then 4 when d between 200 and 214 then 1 else 1 + floor(pg_temp.rnd() * 5)::int end]);
        -- Day 455: 12 typed for 2, put right the same day.
        if d = 455 and p.house_id = h2 then
          insert into public.bird_movements (id, farm_id, batch_id, house_id, type, quantity, cause, recorded_at, event_at, received_at, corrects_id, correction_reason, created_by)
          values (gen_random_uuid(), v_farm, p.batch_id, p.house_id, 'died', 2, 'Unknown', pg_temp.at(v_day, 12), pg_temp.at(v_day, 7), pg_temp.at(v_day, 12.1),
                  v_id, 'Typed 12 for 2', v_manager);
        end if;
      end if;
      -- Now and then a weak bird is culled.
      if p.purpose = 'eggs' and v_age > 20 and pg_temp.rnd() < 0.04 then
        perform pg_temp.move(v_farm, p.batch_id, p.house_id, 'culled', 1, pg_temp.at(v_day, 7), coalesce(p.worker, v_manager), 'Not growing');
      end if;
      if d = 530 and p.house_id = h2 then
        perform pg_temp.move(v_farm, p.batch_id, p.house_id, 'adjusted_down', 15, pg_temp.at(v_day, 16), v_manager, null, null,
                             'Count found 15 fewer hens. Theft reported to the police, a new lock on the door');
      end if;

      v_live := pg_temp.live(p.house_id, p.batch_id);
      continue when v_live = 0;

      -- The daily record. Day 300 in House 1 was written two days late, for its own day.
      continue when d = 300 and p.house_id = h1;
      v_feed := case when p.purpose = 'meat' then case when v_age < 21 then f_bstart else f_bfinish end
                     when v_age < 42 then f_chick when v_age < 98 then f_grower when v_age < 126 then f_pullet else f_layer end;
      v_kg := round(v_live * (case when p.purpose = 'meat' then pg_temp.broiler_feed(v_age) else pg_temp.layer_feed(v_age) end)
                    * (case when v_hot then 0.82 else 0.97 + pg_temp.rnd() * 0.06 end) / 1000, 1);
      v_water := round(v_kg * (case when v_hot then 2.8 else 2.0 + pg_temp.rnd() * 0.2 end) + 1, 0);
      if d = 410 and p.house_id = h2 then v_water := round(v_water * 0.5); end if;
      v_temp := round((case when p.type = 'brooding' and v_age < 14 then 31 - v_age * 0.3 else 22 + pg_temp.rnd() * 3 end + case when v_hot then 7 else 0 end)::numeric, 1);
      v_note := case
        when d = 410 and p.house_id = h2 then 'Main pipe burst at 5 am. Fixed by noon, birds drank from buckets'
        when v_hot and d = 470 then 'Very hot. Curtains open, water changed three times'
        when d = 200 and p.house_id = h1 then 'Many dead, some birds coughing and sleepy. Called the vet'
        when d = 610 then 'Store counted at month end' end;
      v_id := gen_random_uuid();
      insert into public.daily_checks (id, farm_id, batch_id, house_id, check_date, deaths_entered, feed_type_id, feed_kg, water_l, temp_c, remarks,
                                       recorded_at, received_at, created_by)
      values (v_id, v_farm, p.batch_id, p.house_id, v_day, true, v_feed, v_kg, v_water, v_temp, v_note,
              pg_temp.at(v_day, 17), pg_temp.at(v_day, 17.3), coalesce(p.worker, v_manager));
      if d = 350 and p.house_id = h1 then
        -- The manager wrote the same day again on his phone; he cancels his copy and marks the flag checked.
        v_id2 := gen_random_uuid();
        insert into public.daily_checks (id, farm_id, batch_id, house_id, check_date, deaths_entered, feed_type_id, feed_kg, water_l, temp_c,
                                         recorded_at, received_at, created_by)
        values (v_id2, v_farm, p.batch_id, p.house_id, v_day, true, v_feed, v_kg, v_water, v_temp, pg_temp.at(v_day, 18), pg_temp.at(v_day, 18.2), v_manager);
        insert into public.daily_checks (id, farm_id, batch_id, house_id, check_date, deaths_entered, feed_type_id, feed_kg, water_l, temp_c,
                                         recorded_at, received_at, corrects_id, correction_reason, created_by)
        values (gen_random_uuid(), v_farm, p.batch_id, p.house_id, v_day, true, v_feed, 0, null, null, pg_temp.at(v_day + 1, 8), pg_temp.at(v_day + 1, 8.1),
                v_id2, 'Entered twice: Aline had already written this day', v_manager);
        insert into public.record_reviews (id, farm_id, record_id, note, created_by, created_at)
        values (gen_random_uuid(), v_farm, v_id, 'Duplicate cancelled by the manager', v_manager, pg_temp.at(v_day + 1, 8.2));
      end if;

      -- Eggs, twice a day, from hens old enough to lay. None in isolation.
      if p.purpose = 'eggs' and p.type = 'laying' and v_age >= 126 then
        v_eggs := round(v_live * pg_temp.lay(v_age) * (case when v_hot then 0.88 when d between 200 and 215 and p.house_id = h1 then 0.8 else 0.97 + pg_temp.rnd() * 0.05 end));
        insert into public.egg_collections (id, farm_id, batch_id, house_id, collected_at, good, broken, dirty, recorded_at, received_at, created_by)
        values (gen_random_uuid(), v_farm, p.batch_id, p.house_id, pg_temp.at(v_day, 10), round(v_eggs * 0.6 * 0.96), round(v_eggs * 0.6 * 0.012), round(v_eggs * 0.6 * 0.028),
                pg_temp.at(v_day, 10), pg_temp.at(v_day, 10.3), coalesce(p.worker, v_manager));
        v_id := gen_random_uuid();
        insert into public.egg_collections (id, farm_id, batch_id, house_id, collected_at, good, broken, dirty, recorded_at, received_at, created_by)
        values (v_id, v_farm, p.batch_id, p.house_id, pg_temp.at(v_day, 15), case when d = 420 and p.house_id = h2 then 5400 else round(v_eggs * 0.4 * 0.96) end,
                round(v_eggs * 0.4 * 0.012), round(v_eggs * 0.4 * 0.028), pg_temp.at(v_day, 15), pg_temp.at(v_day, 15.3), coalesce(p.worker, v_manager));
        if d = 420 and p.house_id = h2 then
          insert into public.egg_collections (id, farm_id, batch_id, house_id, collected_at, good, broken, dirty, recorded_at, received_at, corrects_id, correction_reason, created_by)
          values (gen_random_uuid(), v_farm, p.batch_id, p.house_id, pg_temp.at(v_day, 15), 540, round(v_eggs * 0.4 * 0.012), round(v_eggs * 0.4 * 0.028),
                  pg_temp.at(v_day, 16), pg_temp.at(v_day, 16.1), v_id, 'Typo: one zero too many', v_manager);
        end if;
      end if;

      -- Weighing: every week while growing.
      if v_age > 0 and v_age % 7 = 0 and (p.purpose = 'meat' or v_age <= 140) and p.type <> 'isolation' then
        insert into public.weight_samples (id, farm_id, batch_id, house_id, sample_date, birds_weighed, average_g, uniformity_pct, recorded_at, received_at, created_by)
        values (gen_random_uuid(), v_farm, p.batch_id, p.house_id, v_day, case when p.purpose = 'meat' then 30 else 20 end,
                round((case when p.purpose = 'meat' then pg_temp.broiler_g(v_age) else pg_temp.layer_g(v_age) end)
                      * (case when v_hot or (p.batch_id = v_br[9]) then 0.86 else 0.96 + pg_temp.rnd() * 0.08 end)),
                round((76 + pg_temp.rnd() * 10)::numeric, 0), pg_temp.at(v_day, 9), pg_temp.at(v_day, 9.2), coalesce(p.worker, v_manager));
      end if;

      -- Litter checked weekly; topped up when damp.
      if (d + ascii(p.name)) % 7 = 0 and p.type <> 'isolation' then
        insert into public.litter_records (id, farm_id, house_id, batch_id, action, material, condition, done_on, recorded_at, received_at, created_by)
        values (gen_random_uuid(), v_farm, p.house_id, p.batch_id, case when v_hot or pg_temp.rnd() < 0.2 then 'topped_up' else 'checked' end,
                'Wood shavings', case when pg_temp.rnd() < 0.15 then 'damp' else 'dry' end, v_day, pg_temp.at(v_day, 11), pg_temp.at(v_day, 11.2), coalesce(p.worker, v_manager));
      end if;
      -- Manure out of the laying houses every two weeks.
      if p.type = 'laying' and (d + ascii(p.name)) % 14 = 3 then
        insert into public.manure_records (id, farm_id, house_id, batch_id, removed_on, quantity, unit, storage, destination, recorded_at, received_at, created_by)
        values (gen_random_uuid(), v_farm, p.house_id, p.batch_id, v_day, 18 + floor(pg_temp.rnd() * 10), 'bags',
                case when pg_temp.rnd() < 0.3 then 'Shed behind House 2' end, case when pg_temp.rnd() < 0.5 then 'own_crops' when pg_temp.rnd() < 0.7 then 'collected' else 'given_away' end,
                pg_temp.at(v_day, 14), pg_temp.at(v_day, 14.2), coalesce(p.worker, v_manager));
      end if;
    end loop;

    -- Day 300, written on day 302.
    if d = 302 then
      insert into public.daily_checks (id, farm_id, batch_id, house_id, check_date, deaths_entered, feed_type_id, feed_kg, water_l, temp_c, remarks,
                                       recorded_at, received_at, created_by)
      values (gen_random_uuid(), v_farm, l1, h1, v_day - 2, true, f_layer, round(pg_temp.live(h1, l1) * 0.115, 1), round(pg_temp.live(h1, l1) * 0.23), 23,
              'Written late: Aline was ill, Jean fed the birds and kept the numbers on paper', pg_temp.at(v_day, 18), pg_temp.at(v_day, 18.2), v_aline);
    end if;

    -- Vaccinations by age, for the layers; Gumboro and Newcastle for broilers.
    for p in
      select b.id as batch_id, b.hatch_date, br.purpose from public.batches b join public.breeds br on br.id = b.breed_id
      where b.farm_id = v_farm and b.arrival_date <= v_day and (b.closed_date is null or b.closed_date > v_day)
    loop
      v_age := v_day - p.hatch_date;
      v_id := case
        when p.purpose = 'eggs' and v_age = 10 and p.batch_id <> l2 then m_ndib
        when p.purpose = 'eggs' and v_age in (16, 23) and p.batch_id <> l2 then m_gumboro
        when p.purpose = 'eggs' and v_age = 47 then m_ndib
        when p.purpose = 'eggs' and v_age = 56 then m_pox
        when p.purpose = 'eggs' and v_age = 84 then m_nd
        when p.purpose = 'meat' and v_age = 12 then m_gumboro
        when p.purpose = 'meat' and v_age = 18 then m_ndib end;
      continue when v_id is null;
      perform pg_temp.treat(v_farm, p.batch_id, v_id,
        (select l.id from public.medicine_lots l where l.medicine_id = v_id and l.expiry_date > v_day order by l.expiry_date limit 1),
        'Vaccination by age', '1 dose a bird', case when v_id = m_ndib then 'eye_drop' when v_id = m_pox then 'wing' when v_id = m_nd then 'injection' else 'water' end,
        v_day, v_day, v_manager);
    end loop;

    -- Day 200: the vet, an antibiotic for five days, eggs held for the withdrawal, then thrown away.
    if d = 200 then
      v_advice := gen_random_uuid();
      insert into public.vet_consultations (id, farm_id, vet_id, batch_id, consulted_on, channel, advice, medicine_id, dose, duration_days,
                                            egg_withdrawal_days, meat_withdrawal_days, document_status, recorded_at, received_at, created_by)
      values (v_advice, v_farm, v_vet, l1, v_day, 'visit', 'Looks like chronic respiratory disease. Isolate the sick birds, treat the house in the water.',
              m_anti, '1 g per litre', 5, 7, 10, 'on_file', pg_temp.at(v_day, 14), pg_temp.at(v_day, 14.2), v_manager);
    elsif d = 201 then
      perform pg_temp.treat(v_farm, l1, m_anti, (select id from public.medicine_lots where medicine_id = m_anti order by expiry_date limit 1),
        'Chronic respiratory disease', '1 g per litre', 'water', v_day, v_day + 4, v_manager, v_advice, 0.2);
    end if;

    -- Eggs laid during a withdrawal are thrown away the day after it ends.
    select on_hold into v_n from public.egg_store where farm_id = v_farm;
    if v_n > 0 and not exists (select 1 from public.treatments where farm_id = v_farm and status <> 'cancelled'
                                 and egg_withdrawal_days > 0 and egg_withdrawal_end >= v_day) then
      insert into public.egg_movements (id, farm_id, type, quantity, reason, recorded_at, received_at, created_by)
      values (gen_random_uuid(), v_farm, 'discarded', v_n,
              (select 'Withdrawal of ' || m.name || ' ended ' || to_char(t.egg_withdrawal_end, 'DD Mon') || ': held eggs thrown away'
               from public.treatments t join public.medicines m on m.id = t.medicine_id
               where t.farm_id = v_farm and t.egg_withdrawal_days > 0 and t.status <> 'cancelled' order by t.egg_withdrawal_end desc limit 1),
              pg_temp.at(v_day, 16), pg_temp.at(v_day, 16.1), v_manager);
    end if;

    -- Heat wave: multivitamin in the water. Dewormer twice a year for the layers.
    if d = 470 then
      for p in select distinct batch_id from public.batch_placements where farm_id = v_farm and start_date <= v_day and (end_date is null or end_date > v_day) loop
        perform pg_temp.treat(v_farm, p.batch_id, m_vit, (select id from public.medicine_lots where medicine_id = m_vit and expiry_date > v_day order by expiry_date limit 1),
          'Heat stress', '1 g per 2 litres', 'water', v_day, v_day + 4, v_manager, null, 0.05);
      end loop;
    end if;
    if d in (330, 520) then
      perform pg_temp.treat(v_farm, case when d = 330 then l1 else l2 end, m_wormer,
        (select id from public.medicine_lots where medicine_id = m_wormer and expiry_date > v_day order by expiry_date limit 1),
        'Routine deworming', '1 g per kg of feed', 'feed', v_day, v_day + 1, v_manager, null, 0.1);
    end if;
    -- Day 640: started on the young batch by mistake, cancelled, and started on the hens.
    if d = 640 then
      -- Noticed before the first dose, so it could be cancelled (not stopped).
      v_treat := gen_random_uuid();
      insert into public.treatments (id, farm_id, batch_id, medicine_id, reason, dose, route, start_date, end_date, recorded_at, received_at, created_by)
      values (v_treat, v_farm, l3, m_wormer, 'Routine deworming', '1 g per kg of feed', 'feed', v_day, v_day + 1,
              pg_temp.at(v_day, 7), pg_temp.at(v_day, 7.1), v_manager);
      perform set_config('app.server_write', 'on', true);
      update public.treatments set status = 'cancelled', change_reason = 'Wrong batch: meant for ISA-L2' where id = v_treat;
      perform set_config('app.server_write', '', true);
      perform pg_temp.treat(v_farm, l2, m_wormer, (select id from public.medicine_lots where medicine_id = m_wormer and expiry_date > v_day order by expiry_date limit 1),
        'Routine deworming', '1 g per kg of feed', 'feed', v_day, v_day + 1, v_manager, null, 0.1);
    end if;
    -- Day 400: an expired lot thrown away.
    if d = 400 then
      select l.id, s.available into v_id, v_have from public.medicine_lots l join public.medicine_stock s on s.lot_id = l.id
      where l.medicine_id = m_nd and l.expiry_date < v_day and s.available > 0 order by l.expiry_date limit 1;
      if v_id is not null then
        insert into public.medicine_movements (id, farm_id, lot_id, type, quantity, reason, recorded_at, received_at, created_by)
        values (gen_random_uuid(), v_farm, v_id, 'adjusted_down', v_have, 'Expired, thrown away', pg_temp.at(v_day, 9), pg_temp.at(v_day, 9.1), v_manager);
      end if;
    end if;
    -- Day 520: a count the owner refused.
    if d = 520 then
      v_id := gen_random_uuid();
      insert into public.medicine_movements (id, farm_id, lot_id, type, quantity, reason, recorded_at, received_at, created_by)
      values (v_id, v_farm, (select id from public.medicine_lots where medicine_id = m_vit and expiry_date > v_day order by expiry_date limit 1),
              'adjusted_down', 300, 'Counted 300 g less', pg_temp.at(v_day, 9), pg_temp.at(v_day, 9.1), v_manager);
      update public.medicine_movements set approval_status = 'rejected' where id = v_id;
      insert into public.approvals (id, farm_id, action_type, target_table, target_id, payload, reason, requested_by, requested_at, status, decided_by, decided_at, decision_note)
      values (gen_random_uuid(), v_farm, 'stock.adjust', 'medicine_movements', v_id,
              '{"item": "Multivitamin", "unit": "g", "type": "adjusted_down", "quantity": 300}', 'Counted 300 g less', v_manager,
              pg_temp.at(v_day, 9), 'rejected', v_owner, pg_temp.at(v_day, 19), 'Count again: last week the scale showed 1,200 g');
    end if;

    -- Feed: a delivery when the stock is below ten days of use. Layer mash deliveries of day 236 to 257 were
    -- never written down; the count on day 258 put the stock right.
    if d % 3 = 1 then
      for f in select id from public.feed_types where farm_id = v_farm loop
        select coalesce(sum(kg), 0) / 7 into v_need from public.feed_movements
        where feed_type_id = f.id and type = 'used' and move_date > v_day - 7 and move_date <= v_day;
        continue when v_need = 0;
        select coalesce(available_kg, 0) into v_have from public.feed_stock where feed_type_id = f.id;
        v_have := coalesce(v_have, 0);
        continue when v_have >= v_need * 10;
        continue when f.id = f_layer and d between 236 and 257;
        perform pg_temp.receive_feed(v_farm, f.id, v_day, ceil((v_need * 18 - v_have) / 50)::int, v_manager);
      end loop;
    end if;
    if d = 258 then
      select available_kg into v_have from public.feed_stock where feed_type_id = f_layer;
      v_id := gen_random_uuid();
      insert into public.feed_movements (id, farm_id, feed_type_id, type, kg, reason, recorded_at, received_at, created_by)
      values (v_id, v_farm, f_layer, 'adjusted_up', 3000 - v_have, 'Count: 60 bags in the store. Two deliveries in the last two weeks were not written down',
              pg_temp.at(v_day, 9), pg_temp.at(v_day, 9.1), v_manager);
      update public.feed_movements set approval_status = 'approved' where id = v_id;
      insert into public.approvals (id, farm_id, action_type, target_table, target_id, payload, reason, requested_by, requested_at, status, decided_by, decided_at, decision_note)
      values (gen_random_uuid(), v_farm, 'stock.adjust', 'feed_movements', v_id,
              jsonb_build_object('item', 'Layer mash', 'unit', 'kg', 'type', 'adjusted_up', 'quantity', 3000 - v_have),
              'Count: 60 bags in the store. Two deliveries in the last two weeks were not written down', v_manager, pg_temp.at(v_day, 9), 'approved', v_owner,
              pg_temp.at(v_day, 12), 'Checked the supplier''s delivery notes');
    end if;

    -- Eggs leave the store: sold every other day, some for the staff each week, a few broken.
    if d % 2 = 0 then
      select available into v_n from public.egg_store where farm_id = v_farm;
      if coalesce(v_n, 0) >= 300 then
        insert into public.egg_movements (id, farm_id, type, quantity, destination, recorded_at, received_at, created_by)
        values (gen_random_uuid(), v_farm, 'out', floor(v_n * 0.9 / 30) * 30, case when pg_temp.rnd() < 0.15 then 'Kigali hotel' else 'sold' end,
                pg_temp.at(v_day, 16.5), pg_temp.at(v_day, 16.6), v_manager);
      end if;
    end if;
    if d % 7 = 5 then
      select available into v_n from public.egg_store where farm_id = v_farm;
      if coalesce(v_n, 0) >= 120 then
        insert into public.egg_movements (id, farm_id, type, quantity, destination, recorded_at, received_at, created_by)
        values (gen_random_uuid(), v_farm, 'out', 60, 'own', pg_temp.at(v_day, 17), pg_temp.at(v_day, 17.1), v_manager);
        insert into public.egg_movements (id, farm_id, type, quantity, reason, recorded_at, received_at, created_by)
        values (gen_random_uuid(), v_farm, 'broken', 3 + floor(pg_temp.rnd() * 10), 'Broken in the store', pg_temp.at(v_day, 17.2), pg_temp.at(v_day, 17.3), v_manager);
      end if;
    end if;
    if d = 610 then
      insert into public.egg_movements (id, farm_id, type, quantity, reason, recorded_at, received_at, created_by)
      values (gen_random_uuid(), v_farm, 'adjusted_down', 45, 'Month-end count: 45 fewer. Rats; traps set', pg_temp.at(v_day, 18), pg_temp.at(v_day, 18.1), v_manager);
    end if;

    -- Visitors: the feed truck and buyers every week, the vet every three months.
    if d % 7 = 2 then
      insert into public.visitors (id, farm_id, name, purpose, recent_poultry_contact, entered_at, house_ids, recorded_at, received_at, created_by)
      values (gen_random_uuid(), v_farm, (array['Emmanuel (feed truck)', 'Claudine (egg buyer)', 'Patrick (egg buyer)', 'Feed supplier driver'])[1 + floor(pg_temp.rnd() * 4)::int],
              'Delivery or collection at the gate', pg_temp.rnd() < 0.1, pg_temp.at(v_day, 11), '{}', pg_temp.at(v_day, 11), pg_temp.at(v_day, 11.1), v_manager);
    end if;
    if d % 91 = 30 then
      insert into public.visitors (id, farm_id, name, purpose, recent_poultry_contact, entered_at, house_ids, recorded_at, received_at, created_by)
      values (gen_random_uuid(), v_farm, 'Dr. Olivier Example', 'Routine visit of all houses', true, pg_temp.at(v_day, 9),
              array[h1, h2, h3, h4, h5], pg_temp.at(v_day, 9), pg_temp.at(v_day, 9.1), v_manager);
      insert into public.vet_consultations (id, farm_id, vet_id, consulted_on, channel, advice, document_status, recorded_at, received_at, created_by)
      values (gen_random_uuid(), v_farm, v_vet, v_day, 'visit', 'Routine visit. Birds in good health. Keep the footbaths fresh.', 'on_file',
              pg_temp.at(v_day, 12), pg_temp.at(v_day, 12.1), v_manager);
    end if;
  end loop;

  -- What happened, as the alerts that came and went -----------------------------------------------------------
  insert into public.alerts (farm_id, metric, event_key, params, batch_id, house_id, raised_at, acted_at, acted_by, resolved_at, is_recent) values
    (v_farm, 'high_deaths', 'high_deaths:demo-200', jsonb_build_object('count', 14, 'date', v_start + 200, 'house', 'House 1', 'batch', 'ISA-L1'), l1, h1,
     pg_temp.at(v_start + 200, 7), pg_temp.at(v_start + 200, 8), v_manager, pg_temp.at(v_start + 203, 7), false),
    (v_farm, 'feed_low', 'feed_low:demo-250', jsonb_build_object('title', 'Layer mash', 'left', 230, 'days', 2), null, null,
     pg_temp.at(v_start + 250, 6), pg_temp.at(v_start + 250, 9), v_manager, pg_temp.at(v_start + 258, 9), false),
    (v_farm, 'record_missing', 'record_missing:demo-300', jsonb_build_object('date', v_start + 300, 'house', 'House 1'), l1, h1,
     pg_temp.at(v_start + 301, 6), null, null, pg_temp.at(v_start + 302, 18), false),
    (v_farm, 'water_drop', 'water_drop:demo-410', jsonb_build_object('percent', 50, 'date', v_start + 410, 'house', 'House 2', 'batch', 'ISA-L2'), l2, h2,
     pg_temp.at(v_start + 410, 17), pg_temp.at(v_start + 410, 18), v_manager, pg_temp.at(v_start + 411, 17), false),
    (v_farm, 'laying_drop', 'laying_drop:demo-471', jsonb_build_object('date', v_start + 471, 'house', 'House 2', 'batch', 'ISA-L2', 'before', 88, 'now', 79, 'points', 9), l2, h2,
     pg_temp.at(v_start + 471, 18), pg_temp.at(v_start + 471, 19), v_owner, pg_temp.at(v_start + 478, 18), false);

  -- Plan tasks of past treatments were done on their day.
  perform set_config('app.server_write', 'on', true);
  update public.tasks set status = 'done', done_at = (due_date::timestamp + interval '8 hours') at time zone 'Africa/Kigali'
  where farm_id = v_farm and status = 'open' and due_date < v_today;
  perform set_config('app.server_write', '', true);

  -- A record a phone could not send: an egg collection for ISA-L1 after it was sold. The manager wrote down why.
  insert into public.sync_rejections (farm_id, user_id, table_name, record_id, payload, error, rejected_at, resolved_by, resolved_at, resolution)
  values (v_farm, v_aline, 'egg_collections', gen_random_uuid(), jsonb_build_object('good', 610, 'house', 'House 1'), 'This batch is closed. Records can no longer be added to it.',
          pg_temp.at(v_start + 561, 10), v_manager, pg_temp.at(v_start + 561, 15), 'Old phone with a day in its queue. The eggs were counted on paper and are already in the store');

  -- Left open for today: a refused record still to look at, and a feed count that waits for the owner.
  insert into public.sync_rejections (farm_id, user_id, table_name, record_id, payload, error, rejected_at)
  values (v_farm, v_eric, 'daily_checks', gen_random_uuid(), jsonb_build_object('house', 'House 3', 'feed_kg', 40, 'water_l', 80),
          'No batch is in this house on that day.', pg_temp.at(v_today - 1, 17.5));
  insert into public.tasks (id, farm_id, house_id, title, due_date, assigned_to, created_by) values
    (gen_random_uuid(), v_farm, h3, 'Set up the brooder for the next chicks', v_today + 3, v_eric, v_manager),
    (gen_random_uuid(), v_farm, null, 'Order egg trays', v_today, v_manager, v_manager),
    (gen_random_uuid(), v_farm, h2, 'Fix the broken nest box', v_today - 2, v_eric, v_manager);

  update public.alert_rules set is_on = true where farm_id = v_farm;

  v_id := gen_random_uuid();
  insert into public.feed_movements (id, farm_id, feed_type_id, type, kg, reason, recorded_at, received_at, created_by)
  values (v_id, v_farm, f_bfinish, 'adjusted_down', 150, 'Three bags wet after the roof leaked',
          now() - interval '3 hours', now() - interval '3 hours', v_eric);
  update public.feed_movements set approval_status = 'pending' where id = v_id;
  insert into public.approvals (id, farm_id, action_type, target_table, target_id, payload, reason, requested_by, requested_at)
  values (gen_random_uuid(), v_farm, 'stock.adjust', 'feed_movements', v_id,
          '{"item": "Broiler finisher", "unit": "kg", "type": "adjusted_down", "quantity": 150}', 'Three bags wet after the roof leaked',
          v_eric, now() - interval '3 hours');
end $$;

-- Phones keep their usual windows, and the stock balances follow the records.
select app.refresh_windows();
select app.refresh_care_windows();
select app.refresh_phone_windows();
