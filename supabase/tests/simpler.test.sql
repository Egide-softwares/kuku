select no_plan();

create function pg_temp.act(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.admin() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

-- Checking a flagged record --------------------------------------------------------------------------
select pg_temp.act('{{W1}}');
select throws_ok($$insert into public.record_reviews (id, farm_id, record_id, created_by) values (gen_random_uuid(), '{{F1}}', '{{RX}}', '{{W1}}')$$,
  '42501', null, 'a worker cannot mark a record as checked');
select pg_temp.act('{{M}}');
select lives_ok($$insert into public.record_reviews (id, farm_id, record_id, created_by) values (gen_random_uuid(), '{{F1}}', '{{RX}}', '{{M}}')$$, 'a manager can');
select throws_ok($$insert into public.record_reviews (id, farm_id, record_id, created_by) values (gen_random_uuid(), '{{F1}}', '{{RX}}', '{{M}}')$$,
  '23505', null, 'once is enough');
select throws_ok($$update public.record_reviews set note = 'x' where record_id = '{{RX}}'$$, '42501', null, 'and it stays as it is');
select pg_temp.act('{{V}}');
select is((select count(*)::int from public.record_reviews where record_id = '{{RX}}'), 1, 'everybody on the farm sees it');
select pg_temp.act('{{O2}}');
select is((select count(*)::int from public.record_reviews where record_id = '{{RX}}'), 0, 'another farm does not');

-- Weekly summary ------------------------------------------------------------------------------------
select pg_temp.admin();
create temp table monday as select ((date_trunc('week', now() at time zone 'Africa/Kigali') + interval '9 hours') at time zone 'Africa/Kigali') as at;
select app.weekly_summary('{{F1}}', (select at from monday));
select is((select count(*)::int from public.alerts where farm_id = '{{F1}}' and metric = 'weekly_summary'), 1, 'Monday morning brings a summary');
select ok((select params ?& array['eggs', 'deaths', 'feed', 'before', 'now', 'missed', 'open', 'date'] from public.alerts where farm_id = '{{F1}}' and metric = 'weekly_summary'),
  'with every number');
select is((select array_agg(distinct m.role_code) from public.notifications n join public.farm_members m on m.user_id = n.user_id and m.farm_id = n.farm_id
  where n.farm_id = '{{F1}}' and n.metric = 'weekly_summary'), array['owner'], 'for the owner');
select app.weekly_summary('{{F1}}', (select at from monday) + interval '1 hour');
select is((select count(*)::int from public.alerts where farm_id = '{{F1}}' and metric = 'weekly_summary'), 1, 'once a week');
select app.weekly_summary('{{F1}}', (select at from monday) + interval '7 days');
select is((select count(*)::int from public.alerts where farm_id = '{{F1}}' and metric = 'weekly_summary' and resolved_at is null), 1, 'the new week replaces the old one');

-- Broilers -----------------------------------------------------------------------------------------
select pg_temp.admin();
select throws_ok($$update public.breeds set market_weight_g = 2200 where id = '{{BREED1}}'$$, '23514', null, 'a laying breed has no market weight');
update public.breeds set purpose = 'meat', lay_start_week = null, market_weight_g = 2200 where id = '{{BREED1}}';
select is((select market_weight_g from public.breeds where id = '{{BREED1}}'), 2200::numeric, 'a meat breed has one');
select pg_temp.act('{{M}}');
select lives_ok($$insert into public.bird_movements (id, farm_id, batch_id, house_id, type, quantity, cause, weight_kg, recorded_at, event_at, created_by)
  values ('{{SOLD}}', '{{F1}}', '{{B3}}', '{{H3}}', 'removed', 100, 'sold', 215.5, now(), now(), '{{M}}')$$, 'birds are sold by weight');
select is((select weight_kg from public.bird_movements_effective where id = '{{SOLD}}'), 215.5, 'and the weight is kept');
select throws_ok($$insert into public.bird_movements (id, farm_id, batch_id, house_id, type, quantity, weight_kg, recorded_at, event_at, created_by)
  values (gen_random_uuid(), '{{F1}}', '{{B3}}', '{{H3}}', 'died', 1, 2, now(), now(), '{{M}}')$$, '23514', null, 'only birds that leave are weighed');

-- Shared isolation house -------------------------------------------------------------------------------
select pg_temp.admin();
insert into public.houses (id, farm_id, name, type, capacity, created_by) values ('{{HISO}}', '{{F1}}', 'Isolation', 'isolation', 100, '{{O}}');
select pg_temp.act('{{M}}');
select lives_ok($$
  insert into public.batch_placements (id, farm_id, batch_id, house_id, start_date, created_by) values (gen_random_uuid(), '{{F1}}', '{{B1}}', '{{HISO}}', current_date, '{{M}}');
  insert into public.bird_movements (id, farm_id, batch_id, house_id, to_house_id, type, quantity, recorded_at, event_at, created_by)
  values (gen_random_uuid(), '{{F1}}', '{{B1}}', '{{H1}}', '{{HISO}}', 'transfer', 5, now(), now(), '{{M}}')$$, 'sick birds of one batch go to isolation');
select lives_ok($$
  insert into public.batch_placements (id, farm_id, batch_id, house_id, start_date, created_by) values (gen_random_uuid(), '{{F1}}', '{{B2}}', '{{HISO}}', current_date, '{{M}}');
  insert into public.bird_movements (id, farm_id, batch_id, house_id, to_house_id, type, quantity, recorded_at, event_at, created_by)
  values (gen_random_uuid(), '{{F1}}', '{{B2}}', '{{H2}}', '{{HISO}}', 'transfer', 3, now(), now(), '{{M}}')$$, 'and of another batch too');
select pg_temp.admin();
select is(app.house_live('{{HISO}}'), 8, 'the house counts both');
select is(app.house_live('{{HISO}}', '{{B2}}'), 3, 'each batch keeps its own count');
select pg_temp.act('{{M}}');
select throws_ok($$insert into public.batch_placements (id, farm_id, batch_id, house_id, start_date, created_by)
  values (gen_random_uuid(), '{{F1}}', '{{B2}}', '{{HISO}}', current_date, '{{M}}')$$, '23505', null, 'a batch is placed there once');
select throws_ok($$insert into public.batch_placements (id, farm_id, batch_id, house_id, start_date, created_by)
  values (gen_random_uuid(), '{{F1}}', '{{B2}}', '{{H1}}', current_date, '{{M}}')$$, '23505', null, 'any other house holds one batch');
select throws_ok($$update public.houses set type = 'laying' where id = '{{HISO}}'$$, 'PF031', null, 'and the isolation house stays one while it holds two');
select lives_ok($$
  insert into public.daily_checks (id, farm_id, batch_id, house_id, check_date, deaths_entered, recorded_at, created_by)
  values ('{{DISO1}}', '{{F1}}', '{{B1}}', '{{HISO}}', current_date, true, now(), '{{M}}')$$, 'each batch has its daily record');
select pg_temp.act('{{O}}');
insert into public.daily_checks (id, farm_id, batch_id, house_id, check_date, deaths_entered, recorded_at, created_by)
  values ('{{DISO2}}', '{{F1}}', '{{B2}}', '{{HISO}}', current_date, true, now(), '{{O}}');
select is((select review_flags from public.daily_checks where id = '{{DISO2}}'), '{}'::text[], 'which is not a duplicate of the other batch');
select pg_temp.act('{{M}}');
select lives_ok($$insert into public.bird_movements (id, farm_id, batch_id, house_id, to_house_id, type, quantity, recorded_at, event_at, created_by)
  values (gen_random_uuid(), '{{F1}}', '{{B1}}', '{{HISO}}', '{{H1}}', 'transfer', 5, now(), now(), '{{M}}')$$, 'well again, they go back home');
select pg_temp.admin();
select is(app.house_live('{{HISO}}'), 3, 'and leave the others');

-- Reports: meat, isolation and eggs out ------------------------------------------------------------------
-- Here B3 is a meat batch that sold 100 birds for 215.5 kg, and the isolation house took 5 of B1 back home and holds 3 of B2.
select pg_temp.admin();
insert into public.weight_samples (id, farm_id, batch_id, house_id, sample_date, birds_weighed, average_g, recorded_at, created_by)
  values (gen_random_uuid(), '{{F1}}', '{{B3}}', '{{H3}}', current_date, 20, 2300, now(), '{{M}}');
select pg_temp.act('{{O}}');
create temp table rep2 as select farm_report('{{F1}}', current_date - 7, current_date) as r;
create temp table b3 as select x as b from rep2, jsonb_array_elements(r -> 'batches') x where x ->> 'code' = 'B3';
select is((select (b ->> 'sold')::int from b3), 100, 'the report counts the birds sold');
select is((select (b ->> 'sold_kg')::numeric from b3), 215.5, 'and their weight');
select is((select b -> 'weigh_ins' -> 0 ->> 'average_g' from b3), '2300.0', 'and the weigh-ins of a meat batch');
select is((select x ->> 'isolated' || '/' || (x ->> 'recovered') || '/' || (x ->> 'lost_isolated') from rep2, jsonb_array_elements(r -> 'batches') x where x ->> 'code' = 'B1'),
  '5/5/0', 'birds into isolation and back');
select ok((select r ? 'eggs_out' and r -> 'egg_stock' ? 'available' from rep2), 'eggs out and the store');

select * from finish();
