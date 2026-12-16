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

insert into public.breeds (id, farm_id, name, created_by) values
  ('{{BREED1}}', '{{F1}}', 'ISA Brown', '{{O}}'), ('{{BREED2}}', '{{F2}}', 'ISA Brown', '{{O2}}');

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
  ('{{POLD}}', '{{F1}}', '{{BOLD}}', '{{H1}}', current_date - 500, current_date - 40, '{{O}}'),
  ('{{P0A}}',  '{{F1}}', '{{B0}}',   '{{H1}}', current_date - 39, current_date - 5, '{{O}}'),
  ('{{P0B}}',  '{{F1}}', '{{B0}}',   '{{H2}}', current_date - 39, current_date - 5, '{{O}}');
insert into public.bird_movements (id, farm_id, batch_id, house_id, to_house_id, type, quantity, recorded_at, event_at, created_by) values
  (gen_random_uuid(), '{{F1}}', '{{BOLD}}', '{{H1}}', null, 'placed', 900, now() - interval '500 days', now(), '{{O}}');
update public.batches set status = 'closed', closed_date = current_date - 40 where id = '{{BOLD}}';
insert into public.bird_movements (id, farm_id, batch_id, house_id, to_house_id, type, quantity, recorded_at, event_at, created_by) values
  (gen_random_uuid(), '{{F1}}', '{{B0}}', '{{H1}}', null, 'placed', 900, now() - interval '39 days', now(), '{{O}}'),
  ('{{MTRANSFER}}', '{{F1}}', '{{B0}}', '{{H1}}', '{{H2}}', 'transfer', 100, now() - interval '20 days', now(), '{{O}}');
update public.batches set status = 'closed', closed_date = current_date - 5 where id = '{{B0}}';

insert into public.batch_placements (id, farm_id, batch_id, house_id, start_date, created_by) values
  ('{{P1}}', '{{F1}}', '{{B1}}', '{{H1}}', current_date - 4, '{{O}}'),
  ('{{P2}}', '{{F1}}', '{{B2}}', '{{H2}}', current_date - 4, '{{O}}'),
  ('{{P3}}', '{{F1}}', '{{B3}}', '{{H3}}', current_date - 60, '{{O}}'),
  ('{{P9}}', '{{F2}}', '{{B9}}', '{{H9}}', current_date - 60, '{{O2}}');
insert into public.bird_movements (id, farm_id, batch_id, house_id, type, quantity, recorded_at, event_at, corrects_id, correction_reason, created_by) values
  (gen_random_uuid(), '{{F1}}', '{{B1}}', '{{H1}}', 'placed', 1000, now() - interval '4 days', now(), null, null, '{{O}}'),
  (gen_random_uuid(), '{{F1}}', '{{B2}}', '{{H2}}', 'placed', 800, now() - interval '4 days', now(), null, null, '{{O}}'),
  (gen_random_uuid(), '{{F1}}', '{{B3}}', '{{H3}}', 'placed', 300, now() - interval '60 days', now(), null, null, '{{O}}'),
  (gen_random_uuid(), '{{F2}}', '{{B9}}', '{{H9}}', 'placed', 500, now() - interval '60 days', now(), null, null, '{{O2}}'),
  ('{{MW2}}', '{{F1}}', '{{B2}}', '{{H2}}', 'died', 5, now() - interval '3 days', now(), null, null, '{{W2}}');
insert into public.bird_movements (id, farm_id, batch_id, house_id, type, quantity, recorded_at, event_at, corrects_id, correction_reason, created_by) values
  ('{{MFIX}}', '{{F1}}', '{{B2}}', '{{H2}}', 'died', 4, now() - interval '2 days', now(), '{{MW2}}', 'Counted twice', '{{M}}');

insert into public.approvals (id, farm_id, action_type, target_table, target_id, reason, requested_by) values
  ('{{AP0}}', '{{F1}}', 'batch.close', 'batches', '{{B3}}', 'Fixture request', '{{M}}');
insert into public.sync_rejections (id, farm_id, user_id, table_name, record_id, payload, error) values
  ('{{R1}}', '{{F1}}', '{{W1}}', 'bird_movements', gen_random_uuid(), '{}', 'Fixture'),
  ('{{RX}}', '{{F1}}', '{{WX}}', 'bird_movements', gen_random_uuid(), '{}', 'Fixture');
select app.refresh_windows();
