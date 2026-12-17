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
create function pg_temp.clean(p_house uuid, p_steps jsonb, p_product text default null, p_dilution text default null, p_at timestamptz default now(),
  p_corrects uuid default null, p_cancel boolean default false, p_id uuid default gen_random_uuid()) returns uuid language plpgsql as $$
begin
  insert into public.cleaning_records (id, farm_id, house_id, checklist, product, dilution, done_by, recorded_at, corrects_id, correction_reason, cancelled)
  values (p_id, '{{F1}}', p_house, p_steps, p_product, p_dilution, auth.uid(), p_at, p_corrects, case when p_corrects is not null then 'Mistake' end, p_cancel);
  return p_id;
end $$;
create function pg_temp.manure(p_house uuid, p_qty numeric, p_day date default current_date, p_at timestamptz default now(), p_corrects uuid default null,
  p_cancel boolean default false, p_id uuid default gen_random_uuid()) returns uuid language plpgsql as $$
begin
  insert into public.manure_records (id, farm_id, house_id, removed_on, quantity, unit, recorded_at, corrects_id, correction_reason, cancelled)
  values (p_id, '{{F1}}', p_house, p_day, p_qty, 'bags', p_at, p_corrects, case when p_corrects is not null then 'Mistake' end, p_cancel);
  return p_id;
end $$;
create function pg_temp.place(p_batch uuid, p_house uuid, p_id uuid default gen_random_uuid()) returns uuid language plpgsql as $$
begin
  insert into public.batch_placements (id, farm_id, batch_id, house_id, start_date) values (p_id, '{{F1}}', p_batch, p_house, current_date);
  return p_id;
end $$;
grant execute on all functions in schema pg_temp to public;

-- A house that has not been cleaned refuses a new batch -----------------------------------------------
select pg_temp.act('{{M}}');
insert into batches (id, farm_id, code, breed_id, source, arrival_type, hatch_date, arrival_date, opening_count) values
  ('{{BN}}', '{{F1}}', 'NEW', '{{BREED1}}', 'Hatchery', 'day_old', current_date, current_date, 100),
  ('{{BN2}}', '{{F1}}', 'NEW2', '{{BREED1}}', 'Hatchery', 'day_old', current_date, current_date, 100);
select is((select status from houses where id = '{{H4}}'), 'empty', 'a house nobody used is empty');
select lives_ok($$select pg_temp.place('{{B3}}', '{{H4}}', '{{PN}}')$$, 'a house nobody used takes a batch without cleaning');
select is((select empty_since from houses where id = '{{H4}}'), null, 'an occupied house is not empty');
select lives_ok($$update batch_placements set end_date = current_date where id = '{{PN}}'$$, 'the batch leaves');
select results_eq($$select status, empty_since, last_batch_id from houses where id = '{{H4}}'$$, $$values ('cleaning', current_date, '{{B3}}'::uuid)$$, 'the house waits for cleaning');
select throws_ok($$select pg_temp.place('{{BN}}', '{{H4}}')$$, 'PF025', null, 'ACCEPTANCE: a house that has not been cleaned refuses a new batch');
select lives_ok($$update houses set status = 'ready' where id = '{{H4}}'$$, 'choosing "ready" by hand');
select is((select status from houses where id = '{{H4}}'), 'cleaning', 'does not make it ready');
select throws_ok($$select pg_temp.clean('{{H4}}', '["litter_out", "disinfected"]')$$, '23514', null, 'disinfecting names the product and dilution');
select throws_ok($$select pg_temp.clean('{{H4}}', '["swept"]')$$, '23514', null, 'unknown steps are refused');
select throws_ok($$select pg_temp.clean('{{H4}}', '[]')$$, '23514', null, 'a cleaning has at least one step');
select lives_ok($$select pg_temp.clean('{{H4}}', '["litter_out", "washed", "water_lines"]')$$, 'the first half');
select throws_ok($$select pg_temp.place('{{BN}}', '{{H4}}')$$, 'PF025', null, 'half a checklist is not enough');
select is((select status from houses where id = '{{H4}}'), 'cleaning', 'and the house still waits');
select lives_ok($$select pg_temp.clean('{{H4}}', '["repaired", "disinfected", "dried"]', 'Virkon', '1:100', p_id => '{{CLH}}')$$, 'the second half on its own record');
select is((select status from houses where id = '{{H4}}'), 'ready', 'a complete checklist makes the house ready');
select lives_ok($$select pg_temp.clean('{{H4}}', '["repaired"]', p_corrects => '{{CLH}}', p_cancel => true)$$, 'the second half is taken back');
select is((select status from houses where id = '{{H4}}'), 'cleaning', 'so the house is not ready after all');
select throws_ok($$select pg_temp.place('{{BN}}', '{{H4}}')$$, 'PF025', null, 'and refuses the batch again');
select lives_ok($$select pg_temp.clean('{{H4}}', app.cleaning_steps(), 'Virkon', '1:100')$$, 'cleaned again');
select lives_ok($$select pg_temp.place('{{BN}}', '{{H4}}', '{{PN2}}')$$, 'a clean house takes the batch');
select is((select status from houses where id = '{{H4}}'), 'occupied', 'and is occupied');
select pg_temp.admin();
-- The batch leaves tomorrow: the old cleaning is from before it left.
update houses set empty_since = null where id = '{{H4}}';
alter table batch_placements disable trigger user;
update batch_placements set end_date = current_date + 1 where id = '{{PN2}}';
alter table batch_placements enable trigger user;
update houses set status = 'cleaning', empty_since = current_date + 1, last_batch_id = '{{BN}}' where id = '{{H4}}';
select ok(app.needs_cleaning('{{H4}}', '{{BN2}}'), 'a cleaning from before the batch left no longer counts');
select ok(not app.needs_cleaning('{{H4}}', '{{BN}}'), 'the same batch may come back');

-- Workers ---------------------------------------------------------------------------------------------
select pg_temp.act('{{W1}}');
select is((select count(*)::int from cleaning_records where house_id <> '{{H1}}'), 0, 'a worker sees cleaning of the assigned house only');
select ok((select count(*) from cleaning_records) > 0, 'and does see it');
select lives_ok($$select pg_temp.clean('{{H1}}', '["water_lines"]', p_id => '{{CLW}}')$$, 'a worker records cleaning');
select throws_ok($$select pg_temp.clean('{{H2}}', '["water_lines"]')$$, '42501', null, 'not in another house');
select lives_ok($$select pg_temp.manure('{{H1}}', 10, p_id => '{{MNW}}')$$, 'a worker records manure');
select throws_ok($$select pg_temp.manure('{{H2}}', 10)$$, '42501', null, 'not in another house');
select throws_ok($$select pg_temp.manure('{{H1}}', 0)$$, '23514', null, 'nothing is not a removal');
select throws_ok($$select pg_temp.manure('{{H1}}', 5, current_date + 1)$$, '23514', null, 'not in the future');
select throws_ok($$select pg_temp.manure('{{H1}}', 5, current_date - 30)$$, '23514', null, 'not long after');
select is((select batch_id from manure_records where id = '{{MNW}}'), '{{B1}}'::uuid, 'the server knows whose manure it is');
select lives_ok($$select pg_temp.manure('{{H1}}', 8, p_corrects => '{{MNW}}')$$, 'a worker corrects their own record');
select throws_ok($$select pg_temp.manure('{{H1}}', 8, p_corrects => '{{MNW}}')$$, '23505', null, 'once');
select throws_ok($$select pg_temp.manure('{{H1}}', 8, p_cancel => true)$$, '23514', null, 'only a correction cancels');
select throws_ok($$select pg_temp.manure('{{H1}}', 8, p_corrects => '{{MN1}}')$$, '42501', null, 'not a record of two days ago');
select throws_ok($$update manure_records set quantity = 1$$, '42501', null, 'records are not changed');
select throws_ok($$delete from cleaning_records$$, '42501', null, 'nor deleted');
select lives_ok($$insert into litter_records (id, farm_id, house_id, action, condition, recorded_at) values ('{{LTW}}', '{{F1}}', '{{H1}}', 'checked', 'wet', now())$$, 'a worker checks the litter');
select results_eq($$select review_flags, batch_id from litter_records where id = '{{LTW}}'$$, $$values (array['wet_litter'], '{{B1}}'::uuid)$$, 'wet litter is flagged');
select throws_ok($$insert into litter_records (id, farm_id, house_id, action, recorded_at) values (gen_random_uuid(), '{{F1}}', '{{H1}}', 'checked', now())$$, '23514', null, 'a check has a result');

-- Visitors --------------------------------------------------------------------------------------------
select lives_ok($$insert into visitors (id, farm_id, name, purpose, recent_poultry_contact, entered_at, house_ids, recorded_at)
  values ('{{VSN}}', '{{F1}}', 'Egg buyer', 'Buys eggs', true, now() - interval '1 hour', array['{{H1}}']::uuid[], now())$$, 'a worker records a visitor');
select is((select review_flags from visitors where id = '{{VSN}}'), array['poultry_contact'], 'contact with other poultry is flagged');
select is((select count(*)::int from visitors where created_by <> '{{W1}}'), 0, 'a worker reads only visits they recorded');
select throws_ok($$insert into visitors (id, farm_id, name, purpose, recent_poultry_contact, entered_at, house_ids, recorded_at)
  values (gen_random_uuid(), '{{F1}}', 'X', 'Y', false, now(), array['{{H9}}']::uuid[], now())$$, '23503', null, 'a house of another farm is refused');
select throws_ok($$insert into visitors (id, farm_id, name, purpose, recent_poultry_contact, entered_at, recorded_at)
  values (gen_random_uuid(), '{{F2}}', 'X', 'Y', false, now(), now())$$, '42501', null, 'not on another farm');
select throws_ok($$insert into visitors (id, farm_id, name, purpose, recent_poultry_contact, entered_at, recorded_at)
  values (gen_random_uuid(), '{{F1}}', 'X', 'Y', false, now() + interval '1 day', now())$$, '23514', null, 'not in the future');
select pg_temp.act('{{M}}');
select is((select count(*)::int from visitors), 4, 'a manager reads every visit of the farm');
select pg_temp.act('{{V}}');
select is((select count(*)::int from visitors), 0, 'a viewer never reads visitors');
select ok((select count(*) from cleaning_records) > 0, 'a viewer reads cleaning');
select throws_ok($$select pg_temp.clean('{{H1}}', '["water_lines"]')$$, '42501', null, 'a viewer records nothing');
select throws_ok($$insert into visitors (id, farm_id, name, purpose, recent_poultry_contact, entered_at, recorded_at)
  values (gen_random_uuid(), '{{F1}}', 'X', 'Y', false, now(), now())$$, '42501', null, 'no visitors either');
select pg_temp.act('{{WX}}');
select is((select count(*)::int from visitors) + (select count(*)::int from cleaning_records) + (select count(*)::int from manure_records), 0, 'a removed worker reads nothing');
select pg_temp.act('{{O2}}');
select is((select count(*)::int from visitors where farm_id <> '{{F2}}') + (select count(*)::int from manure_records where farm_id <> '{{F2}}'), 0, 'nothing of another farm');

-- What stays on phones --------------------------------------------------------------------------------
select pg_temp.admin();
select ok(not (select is_recent from manure_records where id = '{{MNOLD}}'), 'old manure leaves workers'' phones');
select ok(not (select is_recent from visitors where id = '{{VSOLD}}'), 'old visits leave every phone');
select ok(not (select is_recent from cleaning_records where id = '{{CLOLD}}'), 'an old cleaning leaves workers'' phones');
select ok((select count(*) from audit_log where table_name in ('cleaning_records', 'manure_records', 'litter_records', 'visitors')) > 0, 'farm care is in the audit log');
select * from finish();
