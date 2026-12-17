select no_plan();
create function pg_temp.act(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.server() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
create function pg_temp.feed(p_type text, p_kg numeric, p_reason text default null, p_id uuid default gen_random_uuid(), p_corrects uuid default null, p_feed uuid default '{{FT1}}') returns void language sql as $$
  insert into public.feed_movements (id, farm_id, feed_type_id, type, kg, reason, recorded_at, corrects_id, correction_reason)
  values (p_id, '{{F1}}', p_feed, p_type, p_kg, p_reason, now(), p_corrects, case when p_corrects is not null then 'Wrong' end) $$;
create function pg_temp.day(p_id uuid, p_kg numeric, p_feed uuid default '{{FT1}}', p_corrects uuid default null, p_water numeric default null, p_house uuid default '{{H1}}', p_batch uuid default '{{B1}}') returns void language sql as $$
  insert into public.daily_checks (id, farm_id, batch_id, house_id, check_date, deaths_entered, feed_kg, feed_type_id, water_l, recorded_at, corrects_id, correction_reason)
  values (p_id, '{{F1}}', p_batch, p_house, current_date, true, p_kg, p_feed, p_water, now(), p_corrects, case when p_corrects is not null then 'Wrong' end) $$;
create function pg_temp.died(p_house uuid, p_batch uuid, p_n int) returns void language sql as $$
  insert into public.bird_movements (id, farm_id, batch_id, house_id, type, quantity, recorded_at, event_at)
  values (gen_random_uuid(), '{{F1}}', p_batch, p_house, 'died', p_n, now(), now()) $$;
create function pg_temp.stock(p_feed uuid default '{{FT1}}') returns numeric language sql as $$ select available_kg from public.feed_stock where feed_type_id = p_feed $$;
create function pg_temp.status(p_table text, p_id uuid) returns text language plpgsql as $$
declare v text; begin execute format('select approval_status from public.%I where id = $1', p_table) into v using p_id; return v; end $$;
create function pg_temp.request(p_id uuid) returns uuid language sql as $$ select id from public.approvals where target_id = p_id $$;
-- Runs the alerts as if it were that many days from now, at that hour on the farm.
create function pg_temp.at(p_days int, p_hour int) returns void language sql security definer as $$
  select app.check_farm('{{F1}}', (app.farm_date('{{F1}}') + p_days + make_interval(hours => p_hour)) at time zone 'Africa/Kigali') $$;
create function pg_temp.told(p_metric text, p_kind text default 'alert', p_subject uuid default null) returns text language sql security definer as $$
  select string_agg(p.full_name, ', ' order by p.full_name) from public.notifications n join public.alerts a on a.id = n.alert_id join public.profiles p on p.id = n.user_id
  where n.farm_id = '{{F1}}' and n.metric = p_metric and n.kind = p_kind and (p_subject is null or a.subject_id = p_subject) and a.event_key not like '%:fixture' $$;
grant execute on all functions in schema pg_temp to public;

-- Feed stock
select pg_temp.act('{{W1}}');
select is((select count(*)::int from feed_types), 2, 'a worker sees which feeds there are');
select is((select count(*)::int from feed_movements), 0, 'but not the stock');
select throws_ok($$select pg_temp.feed('received', 100)$$, '42501', null, 'or changes it');
select lives_ok($$select pg_temp.day('{{D1}}', 110)$$, 'a worker records the feed of the day');
select pg_temp.act('{{M}}');
select is(pg_temp.stock(), 1890::numeric, 'which leaves the stock');
select results_eq($$select type, kg, house_id, move_date from feed_movements where id = '{{D1}}'$$, $$values ('used', 110::numeric, '{{H1}}'::uuid, app.farm_date('{{F1}}'))$$, 'as one row with the same id');
select lives_ok($$select pg_temp.day('{{D2}}', 100, '{{FT2}}', '{{D1}}')$$, 'a correction to another feed');
select is(pg_temp.stock(), 2000::numeric, 'gives the first feed back');
select is(pg_temp.stock('{{FT2}}'), -100::numeric, 'and takes the other');
select lives_ok($$select pg_temp.day('{{D3}}', 100, null, '{{D2}}')$$, 'an older app corrects without a feed type');
select is(pg_temp.stock('{{FT2}}'), 0::numeric, 'which books nothing');
select lives_ok($$select pg_temp.day('{{D4}}', 100, '{{FT1}}', '{{D3}}')$$, 'a later correction names the feed again');
select is(pg_temp.stock(), 1900::numeric, 'and it is booked');
select throws_ok($$select pg_temp.day('{{D5}}', 10, '{{FT9}}')$$, '23503', null, 'feed of another farm is refused');
select throws_ok($$select pg_temp.feed('used', 10)$$, '42501', null, 'nobody writes a used row by hand');
select throws_ok($$select pg_temp.feed('wasted', 10)$$, '23514', null, 'waste needs a reason');
select throws_ok($$update feed_movements set kg = 1$$, '42501', null, 'no rewriting');
select lives_ok($$select pg_temp.feed('received', 100, null, '{{X1}}')$$, 'the manager receives feed');
select lives_ok($$select pg_temp.feed('received', 0, null, '{{X2}}', '{{X1}}')$$, 'and cancels it');
select is(pg_temp.stock(), 1900::numeric, 'the stock follows');
select is(pg_temp.status('feed_movements', '{{X2}}'), 'none', 'deliveries need no approval');
select pg_temp.act('{{O2}}');
select is((select count(*)::int from feed_movements where farm_id = '{{F1}}'), 0, 'another farm sees nothing');

-- Little feed eaten
select pg_temp.server();
insert into breed_targets (id, farm_id, breed_id, age_week, feed_g_min, feed_g_max, weight_g_min, weight_g_max, laying_pct, created_by) values
  (gen_random_uuid(), '{{F1}}', '{{BREED1}}', 7, 50, 55, 500, 600, null, '{{M}}'), (gen_random_uuid(), '{{F1}}', '{{BREED1}}', 20, 100, 110, 1600, 1700, 50, '{{M}}');
select is(app.target_at('{{BREED1}}', 'feed_g_min', 49), 50::numeric, 'target in a week of the guide');
select is(app.target_at('{{BREED1}}', 'feed_g_min', 94.5), 75::numeric, 'a straight line between two');
select is(app.target_at('{{BREED1}}', 'feed_g_min', 20), null, 'nothing before the first');
select is(app.target_day('{{BREED1}}', 'feed_g_min', 75), 95, 'and the way back');
select is(app.target_day('{{BREED1}}', 'feed_g_min', 500), null, 'which may never come');
select pg_temp.act('{{W2}}');
select pg_temp.day('{{D6}}', 30, p_house => '{{H2}}', p_batch => '{{B2}}');
select is((select review_flags from daily_checks where id = '{{D6}}'), array['low_feed'], 'little feed is flagged');
select pg_temp.day('{{D7}}', 70, p_corrects => '{{D6}}', p_house => '{{H2}}', p_batch => '{{B2}}');
select is((select review_flags from daily_checks where id = '{{D7}}'), '{}'::text[], 'a normal day is not');

-- Large changes wait for the owner. The stock is 1900 - 70 = 1830 kg, so the fixed 50 kg is the smaller limit.
select pg_temp.act('{{M}}');
select lives_ok($$select pg_temp.feed('adjusted_down', 50, 'Counted', '{{S5}}')$$, 'a small change');
select is(pg_temp.stock(), 1780::numeric, 'counts at once');
select lives_ok($$select pg_temp.feed('adjusted_down', 51, 'Counted', '{{S6}}')$$, 'a large change');
select is(pg_temp.status('feed_movements', '{{S6}}'), 'pending', 'waits');
select is(pg_temp.stock(), 1780::numeric, 'and does not count yet');
select results_eq($$select action_type, status, reason, payload ->> 'item', (payload ->> 'quantity')::numeric from approvals where target_id = '{{S6}}'$$,
  $$values ('stock.adjust', 'pending', 'Counted', 'Layer mash', 51::numeric)$$, 'the owner is asked');
select throws_ok($$select decide_approval(pg_temp.request('{{S6}}'), true)$$, '42501', null, 'the manager does not decide');
select throws_ok($$update feed_movements set approval_status = 'approved'$$, '42501', null, 'in any way');
select is(pg_temp.told('approval_needed', 'alert', pg_temp.request('{{S6}}')), 'Olive Owner', 'the owner gets a message');
select pg_temp.act('{{O}}');
select lives_ok($$select decide_approval(pg_temp.request('{{S6}}'), true)$$, 'the owner approves');
select is(pg_temp.stock(), 1729::numeric, 'and it counts');
select isnt((select resolved_at from alerts where event_key = 'approval_needed:' || pg_temp.request('{{S6}}')), null, 'the alert is closed');
select throws_ok($$select decide_approval(pg_temp.request('{{S6}}'), false)$$, 'PF012', null, 'once');
select lives_ok($$select pg_temp.feed('adjusted_up', 500, 'Found a pallet', '{{S7}}')$$, 'the owner''s own change');
select is(pg_temp.status('feed_movements', '{{S7}}'), 'none', 'needs nobody');
select pg_temp.act('{{M}}');
select pg_temp.feed('adjusted_up', 900, 'Counted', '{{S8}}');
select lives_ok($$select pg_temp.feed('adjusted_up', 20, 'Counted', '{{S9}}', '{{S8}}')$$, 'a correction before the decision');
select is((select status from approvals where target_id = '{{S8}}'), 'cancelled', 'withdraws the request');
select is(pg_temp.stock(), 2249::numeric, 'and only the small change counts');
select lives_ok($$select pg_temp.feed('adjusted_down', 300, 'Counted', '{{SA}}', '{{S5}}')$$, 'a large correction');
select is(pg_temp.stock(), 2249::numeric, 'leaves the old number until it is approved');
select pg_temp.act('{{O}}');
select decide_approval(pg_temp.request('{{SA}}'), false, 'Count again');
select pg_temp.act('{{M}}');
select is(pg_temp.stock(), 2249::numeric, 'a refused one never counts');
select lives_ok($$select pg_temp.feed('adjusted_down', 60, 'Counted', '{{SB}}', '{{S5}}')$$, 'and does not block a better one');
select is(pg_temp.stock(), 2239::numeric, 'which counts');
insert into egg_movements (id, farm_id, type, quantity, reason, recorded_at) values ('{{EA}}', '{{F1}}', 'adjusted_down', 61, 'Counted', now());
select is(pg_temp.status('egg_movements', '{{EA}}'), 'pending', 'eggs wait above 5 percent of the store');
insert into medicine_movements (id, farm_id, lot_id, type, quantity, reason, recorded_at) values
  ('{{MA}}', '{{F1}}', '{{LA}}', 'adjusted_down', 1, 'Counted', now()), ('{{MB}}', '{{F1}}', '{{LV}}', 'adjusted_down', 10, 'Counted', now());
select is(pg_temp.status('medicine_movements', '{{MA}}'), 'pending', 'an antibiotic always waits');
select is(pg_temp.status('medicine_movements', '{{MB}}'), 'none', 'a few doses of vaccine do not');
select is((select available from medicine_stock where lot_id = '{{LA}}'), 1000::numeric, 'the antibiotic still counts in full');
select pg_temp.act('{{O}}');
select decide_approval(pg_temp.request('{{MA}}'), true);
select is((select available from medicine_stock where lot_id = '{{LA}}'), 999::numeric, 'until the owner says yes');

-- Alerts that follow a record
select pg_temp.server();
update alerts set event_key = event_key || ':fixture' where farm_id = '{{F1}}' and metric = 'high_deaths'; -- from the fixture's own deaths
select pg_temp.act('{{W1}}');
select pg_temp.died('{{H1}}', '{{B1}}', 12);
select is(pg_temp.told('high_deaths'), 'Mugabo Manager, Olive Owner', 'many deaths tell the manager and the owner');
select pg_temp.died('{{H1}}', '{{B1}}', 5);
select is((select count(*)::int from notifications where farm_id = '{{F1}}' and metric = 'high_deaths'), 0, 'a worker is not told what they reported');
select pg_temp.act('{{M}}');
select is((select count(*)::int from alerts where farm_id = '{{F1}}' and metric = 'high_deaths' and house_id = '{{H1}}'), 1, 'once a day for each house');
select ok((select bool_and(send_after <= now()) from notifications where farm_id = '{{F1}}' and metric = 'high_deaths'), 'at any hour');
select pg_temp.server();
insert into daily_checks (id, farm_id, batch_id, house_id, check_date, deaths_entered, water_l, recorded_at, created_by)
  values ('{{DW}}', '{{F1}}', '{{B3}}', '{{H3}}', current_date - 1, true, 100, now() - interval '1 day', '{{M}}');
select pg_temp.act('{{M}}');
select pg_temp.day('{{DX}}', 1, p_water => 86, p_house => '{{H3}}', p_batch => '{{B3}}');
select is(pg_temp.told('water_drop'), null, 'water down 14 percent is normal');
select pg_temp.day('{{DY}}', 1, p_water => 85, p_house => '{{H3}}', p_batch => '{{B3}}', p_corrects => '{{DX}}');
select is(pg_temp.told('water_drop'), 'Mugabo Manager', '15 percent is not');
insert into weight_samples (id, farm_id, batch_id, house_id, birds_weighed, average_g, recorded_at) values (gen_random_uuid(), '{{F1}}', '{{B3}}', '{{H3}}', 20, 400, now());
select is((select (params ->> 'grams')::int from alerts where farm_id = '{{F1}}' and metric = 'low_weight'), 400, 'light birds');

-- A missed vaccination reaches the manager, then the owner
select pg_temp.server();
insert into tasks (id, farm_id, batch_id, house_id, medicine_id, type, title, due_date, window_end, assigned_to, created_by) values
  ('{{TV}}', '{{F1}}', '{{B1}}', '{{H1}}', '{{VAC}}', 'vaccination', 'Fowl pox', app.farm_date('{{F1}}') + 1, app.farm_date('{{F1}}') + 2, '{{W1}}', '{{M}}'),
  ('{{TW}}', '{{F1}}', '{{B2}}', '{{H2}}', '{{VAC}}', 'vaccination', 'Gumboro', app.farm_date('{{F1}}') + 1, app.farm_date('{{F1}}') + 1, '{{W2}}', '{{M}}');
select pg_temp.at(0, 12);
select is(pg_temp.told('vaccination_prep', 'alert', '{{TV}}'), 'Mugabo Manager, Wanda One', 'the day before: prepare');
select pg_temp.at(1, 5);
select is((select count(*)::int from alerts where farm_id = '{{F1}}' and metric = 'task_due' and (params ->> 'date')::date = app.farm_date('{{F1}}') + 1), 0, 'before the morning nobody is woken');
select pg_temp.at(1, 7);
select is((select count(*)::int from alerts where farm_id = '{{F1}}' and metric = 'task_due' and subject_id = '{{W1}}' and (params ->> 'date')::date = app.farm_date('{{F1}}') + 1), 1, 'in the morning the worker is reminded');
select pg_temp.at(1, 19);
select is(pg_temp.told('medicine_late', 'alert', '{{TV}}'), null, 'inside its window it is not late');
select pg_temp.at(2, 7);
select is(pg_temp.told('window_closing', 'alert', '{{TV}}'), 'Mugabo Manager, Wanda One', 'the last day of the window');
select pg_temp.at(2, 17);
select is(pg_temp.told('medicine_late', 'alert', '{{TV}}'), null, 'not late before the evening');
select pg_temp.at(2, 18);
select is(pg_temp.told('medicine_late', 'alert', '{{TV}}'), 'Mugabo Manager', 'missed: the manager knows the same evening');
select pg_temp.at(2, 23);
select is(pg_temp.told('medicine_late', 'escalation', '{{TV}}'), null, 'the owner not yet');
select pg_temp.at(3, 5);
select is(pg_temp.told('medicine_late', 'escalation', '{{TV}}'), null, 'and not at night');
select pg_temp.at(3, 6);
select is(pg_temp.told('medicine_late', 'escalation', '{{TV}}'), 'Olive Owner', 'next morning it reaches the owner');
select pg_temp.at(3, 20), pg_temp.at(4, 7);
select is((select count(*)::int from notifications n join alerts a on a.id = n.alert_id where n.metric = 'medicine_late' and a.subject_id = '{{TV}}'), 2, 'and nobody is told twice');
update tasks set status = 'skipped', skip_reason = 'Vet said so' where id in ('{{TV}}');
select pg_temp.at(4, 8);
select is((select count(*)::int from notifications n join alerts a on a.id = n.alert_id where a.subject_id = '{{TV}}' and n.closed_at is null), 0, 'it closes once the task is settled');

-- Taking an alert on
insert into tasks (id, farm_id, batch_id, house_id, medicine_id, type, title, due_date, window_end, assigned_to, created_by) values
  ('{{TX}}', '{{F1}}', '{{B1}}', '{{H1}}', '{{VAC}}', 'vaccination', 'Newcastle', app.farm_date('{{F1}}') + 5, app.farm_date('{{F1}}') + 5, '{{W1}}', '{{M}}');
select pg_temp.at(5, 19);
select pg_temp.act('{{W1}}');
select is((select count(*)::int from alerts), 0, 'a worker reads only messages to them');
select is((select count(*)::int from notifications where user_id <> '{{W1}}'), 0, 'and nobody else''s');
select lives_ok($$update notifications set read_at = now()$$, 'and marks them read');
select throws_ok($$update notifications set sent_at = now()$$, '42501', null, 'nothing more');
select pg_temp.act('{{V}}');
update alerts set acted_at = now();
select pg_temp.act('{{M}}');
select is((select count(*)::int from alerts where acted_by = '{{V}}'), 0, 'a viewer only watches');
update alerts set acted_at = '2000-01-01' where metric = 'medicine_late' and subject_id = '{{TX}}';
select is((select acted_by from alerts where farm_id = '{{F1}}' and metric = 'medicine_late' and subject_id = '{{TX}}'), '{{M}}'::uuid, 'the manager takes it on');
select pg_temp.at(6, 7);
select is(pg_temp.told('medicine_late', 'escalation', '{{TX}}'), null, 'so the owner is left in peace');

-- Daily records, laying, stock and feed changes
select ok((select count(*) > 0 from alerts where farm_id = '{{F1}}' and metric = 'record_missing' and house_id = '{{H1}}'), 'a missing daily record is noticed');
select ok(not exists (select 1 from alerts where farm_id = '{{F1}}' and metric = 'record_missing' and (params ->> 'date')::date = app.farm_date('{{F1}}') and house_id = '{{H1}}'), 'but not on a day that has one');
select pg_temp.server();
insert into egg_collections (id, farm_id, batch_id, house_id, collected_at, good, recorded_at, created_by)
select gen_random_uuid(), '{{F1}}', '{{B2}}', '{{H2}}', now() - make_interval(days => d), n, now() - make_interval(days => d), '{{W2}}' from (values (3, 440), (0, 360)) x (d, n);
select pg_temp.at(1, 8);
select is((select (params ->> 'points')::numeric from alerts where farm_id = '{{F1}}' and metric = 'laying_drop' and batch_id = '{{B2}}'), 10.1, 'laying down 10 points in 3 days');
select pg_temp.at(1, 9);
select is(pg_temp.told('feed_low'), null, 'enough feed');
insert into feed_movements (id, farm_id, feed_type_id, type, kg, reason, recorded_at, created_by) values ('{{XL}}', '{{F1}}', '{{FT1}}', 'wasted', 1400, 'Rain came in', now(), '{{O}}');
select pg_temp.at(1, 10);
select is(pg_temp.told('feed_low'), 'Mugabo Manager', 'feed for less than 7 days');
select pg_temp.at(1, 11);
select is((select count(*)::int from alerts where farm_id = '{{F1}}' and metric = 'feed_low'), 1, 'once');
insert into feed_movements (id, farm_id, feed_type_id, type, kg, recorded_at, created_by) values ('{{XR}}', '{{F1}}', '{{FT1}}', 'received', 3000, now(), '{{O}}');
select pg_temp.at(1, 12);
select isnt((select resolved_at from alerts where farm_id = '{{F1}}' and metric = 'feed_low'), null, 'until feed arrives');
update medicines set min_stock = 6000 where id = '{{VAC}}';
update medicine_lots set expiry_date = current_date + 20 where id = '{{LA}}';
select pg_temp.at(1, 13);
select is((select params ->> 'title' from alerts where farm_id = '{{F1}}' and metric = 'medicine_low'), 'Pox vaccine', 'less vaccine than the farm wants');
select is((select params ->> 'lot' from alerts where farm_id = '{{F1}}' and metric = 'medicine_expiring'), 'ANT-1', 'a lot that expires within 30 days');
insert into batch_plan_rules (id, farm_id, batch_plan_id, batch_id, copied_rule, due_date, status, created_by)
select gen_random_uuid(), farm_id, id, batch_id, '{"action": "feed_change", "title": "Change to layer feed", "trigger": "weight_g", "value": 700}', null, 'scheduled', '{{M}}' from batch_plans where batch_id = '{{B1}}';
select pg_temp.at(1, 14);
select is((select (params ->> 'date')::date from alerts where farm_id = '{{F1}}' and metric = 'feed_change_soon'), (select hatch_date from batches where id = '{{B1}}') + app.target_day('{{BREED1}}', 'weight_g_min', 700), 'a feed change that is likely soon');

-- Rules
select pg_temp.act('{{M}}');
update alert_rules set is_on = false where farm_id = '{{F1}}';
select is((select count(*)::int from alert_rules where not is_on), 0, 'the manager does not change the rules');
select pg_temp.act('{{O}}');
select lives_ok($$update alert_rules set is_on = false where metric = 'high_deaths'$$, 'the owner does');
select throws_ok($$update alert_rules set recipients = '{viewer}' where metric = 'high_deaths'$$, '23514', null, 'with people who can act');
select throws_ok($$update alert_rules set recipients = '{}' where metric = 'high_deaths'$$, '23514', null, 'and never with nobody');
select pg_temp.act('{{W2}}');
select pg_temp.died('{{H2}}', '{{B2}}', 30);
select pg_temp.server();
select is((select count(*)::int from alerts where farm_id = '{{F1}}' and metric = 'high_deaths' and house_id = '{{H2}}' and event_key not like '%:fixture'), 0, 'a rule that is off stays quiet');

-- Push messages
select pg_temp.act('{{O}}');
select lives_ok($$select save_push('https://fcm.googleapis.com/{{RUN}}', 'key', 'secret', 'Phone')$$, 'a phone signs up');
select lives_ok($$select save_push('https://fcm.googleapis.com/{{RUN}}', 'key2', 'secret', 'Phone')$$, 'and again');
select is((select count(*)::int from push_subscriptions), 1, 'without doubling');
select throws_ok($$select * from claim_pushes()$$, '42501', null, 'only the sender reads addresses');
select test_push('{{F1}}'), test_push('{{F1}}');
select is((select count(*)::int from notifications where kind = 'test'), 1, 'a test message, not a flood');
select pg_temp.act('{{M}}');
select is((select count(*)::int from push_subscriptions), 0, 'nobody sees another person''s phone');
select pg_temp.server();
create temp table taken as select * from claim_pushes() where endpoint like '%{{RUN}}';
select ok(exists (select 1 from taken where payload ->> 'metric' = 'test' and p256dh = 'key2'), 'the sender gets it');
select is((select count(*)::int from claim_pushes() where endpoint like '%{{RUN}}'), 0, 'once');
select finish_pushes(array(select id from taken), array['https://fcm.googleapis.com/{{RUN}}']);
select is((select count(*)::int from push_subscriptions where user_id = '{{O}}'), 0, 'a phone that is gone is forgotten');
select isnt((select sent_at from notifications where kind = 'test' and user_id = '{{O}}'), null, 'and the message counts as sent');

-- New farms
select is((select count(*)::int from alert_rules where farm_id = '{{F2}}'), 20, 'every farm starts with the rules');
select * from finish();
