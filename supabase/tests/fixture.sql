-- The shared test farm. {{NAMES}} are replaced with UUIDs by tests/fixture.mjs, so a test run can commit
-- its own copy: nothing can be deleted afterwards.
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                        confirmation_token, recovery_token, email_change, email_change_token_new)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email,
       extensions.crypt('{{PASSWORD}}', extensions.gen_salt('bf', 6)), now(),
       '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', u.name), now(), now(), '', '', '', ''
from (values
  ('{{O}}',  'o-{{RUN}}@example.test',  'Olive Owner'),
  ('{{M}}',  'm-{{RUN}}@example.test',  'Mugabo Manager'),
  ('{{V}}',  'v-{{RUN}}@example.test',  'Vera Viewer'),
  ('{{W1}}', 'w1-{{RUN}}@example.test', 'Wanda One'),
  ('{{W2}}', 'w2-{{RUN}}@example.test', 'Wilson Two'),
  ('{{WX}}', 'wx-{{RUN}}@example.test', 'Removed Worker'),
  ('{{O2}}', 'o2-{{RUN}}@example.test', 'Other Owner')) as u (id, email, name);

insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), id::text, id, jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true),
       'email', now(), now(), now()
from auth.users where email like '%-{{RUN}}@example.test';

insert into public.farms (id, name, created_by) values
  ('{{F1}}', 'Test farm {{RUN}}', '{{O}}'), ('{{F2}}', 'Other farm {{RUN}}', '{{O2}}');

insert into public.farm_members (farm_id, user_id, role_code, status, created_by) values
  ('{{F1}}', '{{O}}',  'owner',   'active',  '{{O}}'),
  ('{{F1}}', '{{M}}',  'manager', 'active',  '{{O}}'),
  ('{{F1}}', '{{V}}',  'viewer',  'active',  '{{O}}'),
  ('{{F1}}', '{{W1}}', 'worker',  'active',  '{{O}}'),
  ('{{F1}}', '{{W2}}', 'worker',  'active',  '{{O}}'),
  ('{{F1}}', '{{WX}}', 'worker',  'removed', '{{O}}'),
  ('{{F2}}', '{{O2}}', 'owner',   'active',  '{{O2}}');

-- Laying from week 8, so that the young test batches in laying houses may collect eggs.
insert into public.breeds (id, farm_id, name, lay_start_week, created_by) values
  ('{{BREED1}}', '{{F1}}', 'ISA Brown', 8, '{{O}}'), ('{{BREED2}}', '{{F2}}', 'ISA Brown', 8, '{{O2}}');

insert into public.houses (id, farm_id, name, type, capacity, created_by) values
  ('{{H1}}', '{{F1}}', 'House 1', 'laying', 1200, '{{O}}'),
  ('{{H2}}', '{{F1}}', 'House 2', 'laying', 1000, '{{O}}'),
  ('{{H3}}', '{{F1}}', 'House 3', 'rearing', 500, '{{O}}'),
  ('{{H4}}', '{{F1}}', 'House 4', 'rearing', 100, '{{O}}'),
  ('{{H9}}', '{{F2}}', 'House 9', 'laying', 1000, '{{O2}}');

insert into public.house_assignments (id, farm_id, user_id, house_id, start_date, end_date, created_by) values
  ('{{A1}}', '{{F1}}', '{{W1}}', '{{H1}}', current_date - 90, null, '{{O}}'),
  ('{{A2}}', '{{F1}}', '{{W2}}', '{{H2}}', current_date - 90, null, '{{O}}'),
  ('{{A3}}', '{{F1}}', '{{W2}}', '{{H3}}', current_date - 90, current_date - 1, '{{O}}'),
  ('{{AX}}', '{{F1}}', '{{WX}}', '{{H1}}', current_date - 90, null, '{{O}}');

insert into public.batches (id, farm_id, code, breed_id, source, arrival_type, hatch_date, arrival_date, opening_count, created_by) values
  ('{{BOLD}}', '{{F1}}', 'OLD', '{{BREED1}}', 'Hatchery', 'day_old', current_date - 500, current_date - 500, 900, '{{O}}'),
  ('{{B0}}',   '{{F1}}', 'B0',  '{{BREED1}}', 'Hatchery', 'day_old', current_date - 400, current_date - 400, 900, '{{O}}'),
  ('{{B1}}',   '{{F1}}', 'B1',  '{{BREED1}}', 'Hatchery', 'day_old', current_date - 60, current_date - 60, 1000, '{{O}}'),
  ('{{B2}}',   '{{F1}}', 'B2',  '{{BREED1}}', 'Hatchery', 'month_old', current_date - 90, current_date - 60, 800, '{{O}}'),
  ('{{B3}}',   '{{F1}}', 'B3',  '{{BREED1}}', 'Hatchery', 'day_old', current_date - 60, current_date - 60, 300, '{{O}}'),
  ('{{B9}}',   '{{F2}}', 'B9',  '{{BREED2}}', 'Hatchery', 'day_old', current_date - 60, current_date - 60, 500, '{{O2}}');

-- Two closed batches: one long ago (no longer recent), one this week with a transfer from H1 to H2.
insert into public.batch_placements (id, farm_id, batch_id, house_id, start_date, end_date, created_by) values
  ('{{POLD}}', '{{F1}}', '{{BOLD}}', '{{H1}}', current_date - 500, current_date - 40, '{{O}}');
-- A house is cleaned before the next batch comes in. Each cleaning is the whole checklist.
insert into public.cleaning_records (id, farm_id, house_id, cleaned_on, checklist, product, dilution, done_by, recorded_at, created_by) values
  ('{{CLOLD}}', '{{F1}}', '{{H1}}', current_date - 39, app.cleaning_steps(), 'Virkon', '1:100', '{{W1}}', now() - interval '39 days', '{{W1}}');
insert into public.batch_placements (id, farm_id, batch_id, house_id, start_date, end_date, created_by) values
  ('{{P0A}}',  '{{F1}}', '{{B0}}',   '{{H1}}', current_date - 39, current_date - 5, '{{O}}'),
  ('{{P0B}}',  '{{F1}}', '{{B0}}',   '{{H2}}', current_date - 39, current_date - 5, '{{O}}');
insert into public.bird_movements (id, farm_id, batch_id, house_id, to_house_id, type, quantity, recorded_at, event_at, created_by) values
  (gen_random_uuid(), '{{F1}}', '{{BOLD}}', '{{H1}}', null, 'placed', 900, now() - interval '500 days', now() - interval '500 days', '{{O}}');
update public.batches set status = 'closed', closed_date = current_date - 40 where id = '{{BOLD}}';
insert into public.bird_movements (id, farm_id, batch_id, house_id, to_house_id, type, quantity, recorded_at, event_at, created_by) values
  (gen_random_uuid(), '{{F1}}', '{{B0}}', '{{H1}}', null, 'placed', 900, now() - interval '39 days', now() - interval '39 days', '{{O}}'),
  ('{{MTRANSFER}}', '{{F1}}', '{{B0}}', '{{H1}}', '{{H2}}', 'transfer', 100, now() - interval '20 days', now() - interval '20 days', '{{O}}');
update public.batches set status = 'closed', closed_date = current_date - 5 where id = '{{B0}}';

insert into public.cleaning_records (id, farm_id, house_id, cleaned_on, checklist, product, dilution, done_by, recorded_at, created_by) values
  ('{{CL1}}', '{{F1}}', '{{H1}}', current_date - 4, app.cleaning_steps(), 'Virkon', '1:100', '{{W1}}', now() - interval '4 days', '{{W1}}'),
  ('{{CL2}}', '{{F1}}', '{{H2}}', current_date - 4, app.cleaning_steps(), 'Virkon', '1:100', '{{W2}}', now() - interval '4 days', '{{W2}}');
insert into public.batch_placements (id, farm_id, batch_id, house_id, start_date, created_by) values
  ('{{P1}}', '{{F1}}', '{{B1}}', '{{H1}}', current_date - 4, '{{O}}'),
  ('{{P2}}', '{{F1}}', '{{B2}}', '{{H2}}', current_date - 4, '{{O}}'),
  ('{{P3}}', '{{F1}}', '{{B3}}', '{{H3}}', current_date - 60, '{{O}}'),
  ('{{P9}}', '{{F2}}', '{{B9}}', '{{H9}}', current_date - 60, '{{O2}}');
insert into public.bird_movements (id, farm_id, batch_id, house_id, type, quantity, recorded_at, event_at, corrects_id, correction_reason, created_by) values
  (gen_random_uuid(), '{{F1}}', '{{B1}}', '{{H1}}', 'placed', 1000, now() - interval '4 days', now() - interval '4 days', null, null, '{{O}}'),
  (gen_random_uuid(), '{{F1}}', '{{B2}}', '{{H2}}', 'placed', 800, now() - interval '4 days', now() - interval '4 days', null, null, '{{O}}'),
  (gen_random_uuid(), '{{F1}}', '{{B3}}', '{{H3}}', 'placed', 300, now() - interval '60 days', now() - interval '60 days', null, null, '{{O}}'),
  (gen_random_uuid(), '{{F2}}', '{{B9}}', '{{H9}}', 'placed', 500, now() - interval '60 days', now() - interval '60 days', null, null, '{{O2}}'),
  ('{{MW2}}', '{{F1}}', '{{B2}}', '{{H2}}', 'died', 5, now() - interval '3 days', now() - interval '3 days', null, null, '{{W2}}');
insert into public.bird_movements (id, farm_id, batch_id, house_id, type, quantity, recorded_at, event_at, corrects_id, correction_reason, created_by) values
  ('{{MFIX}}', '{{F1}}', '{{B2}}', '{{H2}}', 'died', 4, now() - interval '2 days', now() - interval '2 days', '{{MW2}}', 'Counted twice', '{{M}}');

insert into public.approvals (id, farm_id, action_type, target_table, target_id, reason, requested_by) values
  ('{{AP0}}', '{{F1}}', 'batch.close', 'batches', '{{B3}}', 'Fixture request', '{{M}}');
insert into public.sync_rejections (id, farm_id, user_id, table_name, record_id, payload, error) values
  ('{{R1}}', '{{F1}}', '{{W1}}', 'bird_movements', gen_random_uuid(), '{}', 'Fixture'),
  ('{{RX}}', '{{F1}}', '{{WX}}', 'bird_movements', gen_random_uuid(), '{}', 'Fixture');
-- Daily work: one record too old for a worker's phone, yesterday in each house, and another farm.
insert into public.daily_checks (id, farm_id, batch_id, house_id, check_date, deaths_entered, feed_kg, recorded_at, created_by) values
  ('{{COLD}}', '{{F1}}', '{{BOLD}}', '{{H1}}', app.farm_date('{{F1}}', now() - interval '60 days'), true, 90, now() - interval '60 days', '{{W1}}'),
  ('{{C1}}',   '{{F1}}', '{{B1}}',   '{{H1}}', app.farm_date('{{F1}}', now() - interval '1 days'), true, 110, now() - interval '1 day', '{{W1}}'),
  ('{{C2}}',   '{{F1}}', '{{B2}}',   '{{H2}}', app.farm_date('{{F1}}', now() - interval '1 days'), true, 80, now() - interval '1 day', '{{W2}}'),
  ('{{C3}}',   '{{F1}}', '{{B3}}',   '{{H3}}', app.farm_date('{{F1}}', now() - interval '1 days'), true, 30, now() - interval '1 day', '{{W2}}'),
  ('{{C9}}',   '{{F2}}', '{{B9}}',   '{{H9}}', app.farm_date('{{F1}}', now() - interval '1 days'), true, 50, now() - interval '1 day', '{{O2}}');
insert into public.egg_collections (id, farm_id, batch_id, house_id, collected_at, good, broken, dirty, recorded_at, created_by) values
  ('{{EOLD}}', '{{F1}}', '{{BOLD}}', '{{H1}}', now() - interval '60 days', 0, 10, 0, now() - interval '60 days', '{{W1}}'),
  ('{{E1}}',   '{{F1}}', '{{B1}}',   '{{H1}}', now() - interval '1 day', 600, 5, 10, now() - interval '1 day', '{{W1}}'),
  ('{{E2}}',   '{{F1}}', '{{B2}}',   '{{H2}}', now() - interval '1 day', 400, 2, 0, now() - interval '1 day', '{{W2}}'),
  ('{{E9}}',   '{{F2}}', '{{B9}}',   '{{H9}}', now() - interval '1 day', 300, 0, 0, now() - interval '1 day', '{{O2}}');
insert into public.egg_movements (id, farm_id, type, quantity, destination, recorded_at, created_by) values
  ('{{S1}}', '{{F1}}', 'out', 300, 'sold', now() - interval '20 hours', '{{M}}');
insert into public.tasks (id, farm_id, house_id, title, due_date, assigned_to, status, done_at, created_by) values
  ('{{T1}}',   '{{F1}}', '{{H1}}', 'Clean the drinkers', current_date, '{{W1}}', 'open', null, '{{M}}'),
  ('{{T2}}',   '{{F1}}', '{{H2}}', 'Weigh 20 birds', current_date - 1, '{{W2}}', 'open', null, '{{M}}'),
  ('{{TOLD}}', '{{F1}}', '{{H1}}', 'Finished long ago', current_date - 60, '{{W1}}', 'done', now() - interval '60 days', '{{M}}'),
  ('{{T9}}',   '{{F2}}', '{{H9}}', 'Other farm', current_date, '{{O2}}', 'open', null, '{{O2}}');
insert into public.attachments (id, farm_id, house_id, linked_table, linked_id, file_path, recorded_at, created_by) values
  ('{{AT1}}', '{{F1}}', '{{H1}}', 'daily_checks', '{{C1}}', '{{F1}}/{{H1}}/{{AT1}}.jpg', now() - interval '1 day', '{{W1}}'),
  -- W2 no longer works in House 3, but a photo may still be waiting on their phone.
  ('{{AT3}}', '{{F1}}', '{{H3}}', 'daily_checks', '{{C3}}', '{{F1}}/{{H3}}/{{AT3}}.jpg', now() - interval '1 day', '{{W2}}'),
  ('{{AT9}}', '{{F2}}', '{{H9}}', 'daily_checks', '{{C9}}', '{{F2}}/{{H9}}/{{AT9}}.jpg', now() - interval '1 day', '{{O2}}');
-- Plans and health, quiet enough to leave the Today list and the egg store as they are.
insert into public.medicines (id, farm_id, name, category, unit, egg_withdrawal_days, meat_withdrawal_days, created_by) values
  ('{{VAC}}',  '{{F1}}', 'Pox vaccine', 'vaccine', 'doses', 0, 21, '{{M}}'),
  ('{{ANT}}',  '{{F1}}', 'Antibiotic A', 'antibiotic', 'g', 7, 10, '{{M}}'),
  ('{{VIT}}',  '{{F1}}', 'Vitamin V', 'vitamin', 'g', 0, 0, '{{M}}'),
  ('{{MED9}}', '{{F2}}', 'Other medicine', 'other', 'g', 0, 0, '{{O2}}');
insert into public.medicine_lots (id, farm_id, medicine_id, lot_number, expiry_date, created_by) values
  ('{{LV}}',  '{{F1}}', '{{VAC}}', 'POX-1', current_date + 100, '{{M}}'),
  ('{{LVX}}', '{{F1}}', '{{VAC}}', 'POX-0', current_date - 2, '{{M}}'),
  ('{{LA}}',  '{{F1}}', '{{ANT}}', 'ANT-1', current_date + 100, '{{M}}'),
  ('{{L9}}',  '{{F2}}', '{{MED9}}', 'OTH-1', current_date + 100, '{{O2}}');
insert into public.medicine_movements (id, farm_id, lot_id, type, quantity, recorded_at, created_by) values
  ('{{MM1}}', '{{F1}}', '{{LV}}', 'received', 5000, now() - interval '5 days', '{{M}}'),
  ('{{MM2}}', '{{F1}}', '{{LA}}', 'received', 1000, now() - interval '5 days', '{{M}}'),
  ('{{MM9}}', '{{F2}}', '{{L9}}', 'received', 10, now() - interval '5 days', '{{O2}}');
insert into public.vet_contacts (id, farm_id, name, phone, created_by) values
  ('{{VET}}', '{{F1}}', 'Dr. Vet', '0700000000', '{{M}}'), ('{{VET9}}', '{{F2}}', 'Dr. Other', '0700000001', '{{O2}}');
insert into public.vet_consultations (id, farm_id, vet_id, batch_id, consulted_on, channel, advice, recorded_at, created_by) values
  ('{{CV}}', '{{F1}}', '{{VET}}', null, current_date - 5, 'visit', 'The programme is fine', now() - interval '5 days', '{{M}}'),
  ('{{CV9}}', '{{F2}}', '{{VET9}}', '{{B9}}', current_date - 5, 'phone', 'Other farm', now() - interval '5 days', '{{O2}}');
insert into public.breed_targets (id, farm_id, breed_id, age_week, weight_g_min, weight_g_max, created_by) values
  ('{{BT1}}', '{{F1}}', '{{BREED1}}', 8, 671, 702, '{{M}}'), ('{{BT9}}', '{{F2}}', '{{BREED2}}', 8, 671, 702, '{{O2}}');
insert into public.plan_templates (id, farm_id, breed_id, type, name, version, created_by) values
  ('{{PT1}}', '{{F1}}', '{{BREED1}}', 'medication', 'Programme', 1, '{{M}}'), ('{{PT9}}', '{{F2}}', '{{BREED2}}', 'medication', 'Programme', 1, '{{O2}}');
insert into public.plan_rules (id, farm_id, template_id, action, title, trigger, value, medicine_id, created_by) values
  ('{{PR1}}', '{{F1}}', '{{PT1}}', 'vaccination', 'Late booster', 'age_day', 200, '{{VAC}}', '{{M}}'),
  ('{{PR9}}', '{{F2}}', '{{PT9}}', 'vaccination', 'Late booster', 'age_day', 200, '{{MED9}}', '{{O2}}');
select app.start_plan('{{B1}}', '{{PT1}}', current_date), app.start_plan('{{B9}}', '{{PT9}}', current_date);
insert into public.prior_vaccinations (id, farm_id, batch_id, medicine_id, given_on, recorded_at, created_by) values
  ('{{PV1}}', '{{F1}}', '{{B1}}', '{{VAC}}', current_date - 50, now() - interval '5 days', '{{M}}');
insert into public.weight_samples (id, farm_id, batch_id, house_id, birds_weighed, average_g, recorded_at, created_by) values
  ('{{WOLD}}', '{{F1}}', '{{BOLD}}', '{{H1}}', 20, 1900, now() - interval '60 days', '{{W1}}'),
  ('{{WS1}}', '{{F1}}', '{{B1}}', '{{H1}}', 20, 700, now() - interval '2 days', '{{W1}}'),
  ('{{WS2}}', '{{F1}}', '{{B2}}', '{{H2}}', 20, 1100, now() - interval '2 days', '{{W2}}'),
  ('{{WS9}}', '{{F2}}', '{{B9}}', '{{H9}}', 20, 700, now() - interval '2 days', '{{O2}}');
insert into public.treatments (id, farm_id, batch_id, medicine_id, reason, dose, route, start_date, end_date, recorded_at, created_by) values
  ('{{TR1}}', '{{F1}}', '{{B1}}', '{{VIT}}', 'Heat', '1 g per litre', 'water', current_date - 10, current_date - 9, now() - interval '10 days', '{{M}}'),
  ('{{TR2}}', '{{F1}}', '{{B2}}', '{{VIT}}', 'Heat', '1 g per litre', 'water', current_date - 10, current_date - 9, now() - interval '10 days', '{{M}}'),
  ('{{TR9}}', '{{F2}}', '{{B9}}', '{{MED9}}', 'Heat', '1 g per litre', 'water', current_date - 10, current_date - 9, now() - interval '10 days', '{{O2}}');
insert into public.treatment_doses (id, farm_id, treatment_id, batch_id, medicine_id, birds_treated, given_by, given_at, recorded_at, created_by) values
  ('{{DS1}}', '{{F1}}', '{{TR1}}', '{{B1}}', '{{VIT}}', 1000, '{{M}}', now() - interval '10 days', now() - interval '10 days', '{{M}}'),
  ('{{DS2}}', '{{F1}}', '{{TR2}}', '{{B2}}', '{{VIT}}', 800, '{{M}}', now() - interval '10 days', now() - interval '10 days', '{{M}}'),
  ('{{DS9}}', '{{F2}}', '{{TR9}}', '{{B9}}', '{{MED9}}', 500, '{{O2}}', now() - interval '10 days', now() - interval '10 days', '{{O2}}');
update public.treatments set status = 'stopped', change_reason = 'Finished' where id in ('{{TR1}}', '{{TR2}}', '{{TR9}}');
select app.refresh_windows();
-- Feed and alerts. House 1 eats layer feed. Nothing here is low or late.
insert into public.feed_types (id, farm_id, name, stage, bag_weight_kg, created_by) values
  ('{{FT1}}', '{{F1}}', 'Layer mash', 'layer', 50, '{{M}}'), ('{{FT2}}', '{{F1}}', 'Pullet mash', 'pullet', 25, '{{M}}'),
  ('{{FT9}}', '{{F2}}', 'Layer mash', 'layer', 50, '{{O2}}');
insert into public.feed_movements (id, farm_id, feed_type_id, type, kg, bags, move_date, recorded_at, created_by) values
  ('{{FM1}}', '{{F1}}', '{{FT1}}', 'received', 2000, 40, current_date - 5, now() - interval '5 days', '{{M}}'),
  ('{{FM9}}', '{{F2}}', '{{FT9}}', 'received', 500, 10, current_date - 5, now() - interval '5 days', '{{O2}}');
select app.raise_alert('{{F1}}', 'water_drop', 'fixture', '{"percent": 20}', '{{B1}}', '{{H1}}'),
       app.raise_alert('{{F1}}', 'vaccination_prep', 'fixture', '{"title": "Pox"}', '{{B1}}', '{{H1}}', null, '{{W1}}'),
       app.raise_alert('{{F2}}', 'water_drop', 'fixture', '{"percent": 20}', '{{B9}}', '{{H9}}');
-- Farm care: something too old for a worker's phone, something recent in each house, and another farm.
insert into public.manure_records (id, farm_id, house_id, removed_on, quantity, unit, storage, destination, recorded_at, created_by) values
  ('{{MNOLD}}', '{{F1}}', '{{H1}}', current_date - 60, 20, 'bags', null, 'own_crops', now() - interval '60 days', '{{W1}}'),
  ('{{MN1}}',   '{{F1}}', '{{H1}}', current_date - 2, 12, 'bags', 'Shed', null, now() - interval '2 days', '{{W1}}'),
  ('{{MN2}}',   '{{F1}}', '{{H2}}', current_date - 2, 150, 'kg', null, 'given_away', now() - interval '2 days', '{{W2}}'),
  ('{{MN9}}',   '{{F2}}', '{{H9}}', current_date - 2, 5, 'bags', null, 'collected', now() - interval '2 days', '{{O2}}');
insert into public.litter_records (id, farm_id, house_id, action, material, condition, recorded_at, created_by) values
  ('{{LT1}}', '{{F1}}', '{{H1}}', 'topped_up', 'Wood shavings', 'dry', now() - interval '2 days', '{{W1}}'),
  ('{{LT2}}', '{{F1}}', '{{H2}}', 'checked', null, 'damp', now() - interval '2 days', '{{W2}}'),
  ('{{LT9}}', '{{F2}}', '{{H9}}', 'added', 'Rice husks', 'dry', now() - interval '2 days', '{{O2}}');
insert into public.visitors (id, farm_id, name, purpose, recent_poultry_contact, entered_at, house_ids, recorded_at, created_by) values
  ('{{VSOLD}}', '{{F1}}', 'Long ago', 'Repairs', false, now() - interval '100 days', '{}', now() - interval '100 days', '{{M}}'),
  ('{{VSM}}', '{{F1}}', 'Vet visit', 'Check', false, now() - interval '2 days', array['{{H2}}']::uuid[], now() - interval '2 days', '{{M}}'),
  ('{{VSW}}', '{{F1}}', 'Feed driver', 'Delivery', false, now() - interval '2 days', '{}', now() - interval '2 days', '{{W1}}'),
  ('{{VS9}}', '{{F2}}', 'Other farm', 'Visit', false, now() - interval '2 days', '{}', now() - interval '2 days', '{{O2}}');
select app.refresh_care_windows();
