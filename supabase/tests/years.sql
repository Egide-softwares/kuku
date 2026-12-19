-- Years of work on the shared test farm, to see how the app does when it has been used for long.
-- Four more houses, {{DAYS}} days. Triggers are off for speed, so what they would fill in is filled in here:
-- phones keep 14 days of daily records (history_days) and 30 days of farm care and stock (phone_days).
set local session_replication_role = replica;

create temp table y_house on commit drop as
select i, gen_random_uuid() as id, 'Long ' || i as name from generate_series(1, 4) i;
insert into public.houses (id, farm_id, name, type, capacity, status, created_by)
select id, '{{F1}}', name, 'laying', 1200, 'occupied', '{{O}}' from y_house;
insert into public.house_assignments (id, farm_id, user_id, house_id, start_date, is_active, created_by)
select gen_random_uuid(), '{{F1}}', '{{W1}}', id, current_date - 90, true, '{{O}}' from y_house where i = 1;

-- A batch lays for 500 days, then the house is empty for two weeks. The houses take turns.
create temp table y_batch on commit drop as
select gen_random_uuid() as id, h.id as house_id, h.i, n, start_day, least(start_day + 499, current_date) as last_day, start_day + 499 < current_date as closed
from y_house h, generate_series(0, 20) n, lateral (select current_date - {{DAYS}} + n * 514 + h.i * 90 as start_day) s where start_day < current_date - 20;
insert into public.batches (id, farm_id, code, breed_id, source, arrival_type, hatch_date, arrival_date, opening_count, status, closed_date, created_by)
select id, '{{F1}}', 'L' || i || '-' || n + 1, '{{BREED1}}', 'Hatchery', 'month_old', start_day - 110, start_day, 1000, case when closed then 'closed' else 'open' end, case when closed then last_day end, '{{O}}' from y_batch;
insert into public.batch_placements (id, farm_id, batch_id, house_id, start_date, end_date, created_by)
select gen_random_uuid(), '{{F1}}', id, house_id, start_day, case when closed then last_day end, '{{O}}' from y_batch;

create temp table y_day on commit drop as
select b.id as batch_id, b.house_id, b.i, b.closed, b.last_day, d::date as day, d::date - b.start_day as n, d::date + time '08:00' as at, d::date >= current_date - 14 as recent
from y_batch b, generate_series(b.start_day, least(b.last_day, current_date - 1), interval '1 day') d;
insert into public.bird_movements (id, farm_id, batch_id, house_id, type, quantity, cause, recorded_at, event_at, received_at, is_recent, created_by)
select gen_random_uuid(), '{{F1}}'::uuid, id, house_id, 'placed', 1000, null, start_day + time '07:00', start_day + time '07:00', start_day + time '07:00', not closed or last_day >= current_date - 14, '{{O}}'::uuid from y_batch
union all
select gen_random_uuid(), '{{F1}}'::uuid, batch_id, house_id, case when n % 25 = 0 then 'culled' else 'died' end, 1, 'Unknown', at, at, at, not closed or last_day >= current_date - 14, '{{W1}}'::uuid from y_day where (n + i) % 3 = 1;
insert into public.daily_checks (id, farm_id, batch_id, house_id, check_date, deaths_entered, feed_kg, feed_type_id, water_l, temp_c, recorded_at, received_at, is_recent, created_by)
select gen_random_uuid(), '{{F1}}', batch_id, house_id, day, true, 100 + n % 12, '{{FT1}}', 200 + n % 20, 22 + n % 5, at + interval '9 hours', at + interval '9 hours', recent, '{{W1}}' from y_day;
insert into public.egg_collections (id, farm_id, batch_id, house_id, collected_at, good, broken, dirty, recorded_at, received_at, is_recent, created_by)
select gen_random_uuid(), '{{F1}}', batch_id, house_id, at + h * interval '1 hour', case h when 2 then 520 else 260 end + n % 30, n % 6, n % 4, at + h * interval '1 hour', at + h * interval '1 hour', recent, '{{W1}}'
from y_day, unnest(array[2, 7]) h where n > 20;
-- What the server books for each record, and the manager's own entries.
insert into public.egg_movements (id, farm_id, type, quantity, batch_id, moved_on, recorded_at, received_at, created_by, history_month)
select e.id, e.farm_id, 'in', e.good + e.dirty, e.batch_id, app.farm_date(e.farm_id, e.collected_at), e.collected_at, e.collected_at, e.created_by, to_char(app.farm_date(e.farm_id, e.collected_at), 'YYYY-MM') from public.egg_collections e join y_batch b on b.id = e.batch_id;
insert into public.egg_movements (id, farm_id, type, quantity, destination, moved_on, recorded_at, received_at, created_by, history_month)
select gen_random_uuid(), '{{F1}}', 'out', sum(quantity), 'sold', max(m.moved_on), max(m.recorded_at) + interval '2 hours', max(m.recorded_at) + interval '2 hours', '{{M}}', to_char(max(m.moved_on), 'YYYY-MM')
from public.egg_movements m join y_batch b on b.id = m.batch_id where m.type = 'in' group by date_trunc('week', m.recorded_at);
insert into public.feed_movements (id, farm_id, feed_type_id, type, kg, batch_id, house_id, move_date, recorded_at, received_at, created_by, history_month)
select c.id, c.farm_id, c.feed_type_id, 'used', c.feed_kg, c.batch_id, c.house_id, c.check_date, c.recorded_at, c.recorded_at, c.created_by, to_char(c.check_date, 'YYYY-MM') from public.daily_checks c join y_batch b on b.id = c.batch_id;
insert into public.feed_movements (id, farm_id, feed_type_id, type, kg, bags, move_date, recorded_at, received_at, created_by, history_month)
select gen_random_uuid(), '{{F1}}', '{{FT1}}', 'received', ceil(sum(kg) / 50) * 50, ceil(sum(kg) / 50), min(move_date), min(m.recorded_at) - interval '1 day', min(m.recorded_at), '{{M}}', to_char(min(move_date), 'YYYY-MM')
from public.feed_movements m join y_batch b on b.id = m.batch_id where m.type = 'used' group by date_trunc('week', move_date);
insert into public.manure_records (id, farm_id, house_id, removed_on, quantity, unit, destination, recorded_at, received_at, is_recent, created_by, history_month)
select gen_random_uuid(), '{{F1}}', house_id, day, 10 + n % 9, 'bags', 'own_crops', at, at, day >= current_date - 30, '{{W1}}', to_char(day, 'YYYY-MM') from y_day where n % 7 = 3;
insert into public.litter_records (id, farm_id, house_id, action, material, condition, done_on, recorded_at, received_at, is_recent, created_by, history_month)
select gen_random_uuid(), '{{F1}}', house_id, case when n % 2 = 0 then 'checked' else 'topped_up' end, 'Wood shavings', 'dry', day, at, at, day >= current_date - 30, '{{W1}}', to_char(day, 'YYYY-MM') from y_day where n % 9 = 4;
insert into public.cleaning_records (id, farm_id, house_id, cleaned_on, checklist, product, dilution, done_by, recorded_at, received_at, is_recent, created_by, history_month)
select gen_random_uuid(), '{{F1}}', house_id, last_day + 3, app.cleaning_steps(), 'Virkon', '1:100', '{{W1}}', last_day + 3 + time '09:00', last_day + 3 + time '09:00', last_day + 3 >= current_date - 30, '{{W1}}', to_char(last_day + 3, 'YYYY-MM') from y_batch where closed and last_day + 3 <= current_date;
insert into public.visitors (id, farm_id, name, purpose, recent_poultry_contact, entered_at, recorded_at, received_at, is_recent, created_by)
select gen_random_uuid(), '{{F1}}', 'Visitor ' || n, 'Delivery', false, at, at, at, day > current_date - 90, '{{M}}' from y_day where i = 1 and n % 3 = 0;
insert into public.vet_consultations (id, farm_id, vet_id, batch_id, consulted_on, channel, advice, document_status, recorded_at, received_at, created_by)
select gen_random_uuid(), '{{F1}}', '{{VET}}', batch_id, day, 'phone', 'Check number ' || n, 'on_file', at, at, '{{M}}' from y_day where n % 30 = 7;
insert into public.treatments (id, farm_id, batch_id, medicine_id, reason, dose, route, start_date, end_date, egg_withdrawal_end, meat_withdrawal_end, recorded_at, received_at, created_by)
select gen_random_uuid(), '{{F1}}', batch_id, '{{VIT}}', 'Heat', '1 g per litre', 'water', day, day + 2, day + 2, day + 2, at, at, '{{M}}' from y_day where n % 20 = 5;
insert into public.treatment_doses (id, farm_id, treatment_id, batch_id, house_id, medicine_id, birds_treated, given_by, given_at, recorded_at, received_at, created_by)
select gen_random_uuid(), '{{F1}}', t.id, t.batch_id, b.house_id, '{{VIT}}', 900, '{{W1}}', d, d, d, '{{W1}}'
from public.treatments t join y_batch b on b.id = t.batch_id, generate_series(t.start_date, t.end_date, interval '1 day') d where d < now();
insert into public.weight_samples (id, farm_id, batch_id, house_id, birds_weighed, average_g, sample_date, recorded_at, received_at, is_recent, created_by)
select gen_random_uuid(), '{{F1}}', batch_id, house_id, 20, 1700 + least(n, 300), day, at, at, recent, '{{W1}}' from y_day where n % 14 = 2;
insert into public.alerts (farm_id, metric, event_key, params, batch_id, house_id, raised_at, resolved_at, is_recent)
select '{{F1}}', 'water_drop', 'year:' || house_id || day, '{"percent": 20}', batch_id, house_id, at, at + interval '1 day', day > current_date - 30 from y_day where n % 2 = 0;
insert into public.approvals (id, farm_id, action_type, target_table, target_id, payload, reason, requested_by, requested_at, status, decided_by, decided_at)
select gen_random_uuid(), '{{F1}}', 'batch.close', 'batches', batch_id, '{}', 'Request ' || n, '{{M}}', at, case when n % 40 = 0 then 'rejected' else 'approved' end, '{{O}}', at + interval '1 hour' from y_day where n % 20 = 0 and day < current_date - 3;
insert into public.audit_log (farm_id, user_id, action, table_name, record_id, new_value, at)
select farm_id, created_by, 'insert', 'daily_checks', id, to_jsonb(c) - 'is_recent', recorded_at from public.daily_checks c where batch_id in (select id from y_batch)
union all
select farm_id, created_by, 'insert', 'egg_collections', id, to_jsonb(e) - 'is_recent', recorded_at from public.egg_collections e where batch_id in (select id from y_batch);
-- What the server's hourly jobs and stock triggers would have done.
select app.refresh_phone_windows(), app.refresh_care_windows();
select app.refresh_stock('{{F1}}', 'eggs', '{{F1}}'), app.refresh_stock('{{F1}}', 'feed', '{{FT1}}');
