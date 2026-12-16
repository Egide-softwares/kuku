-- Demo farm for local development only. Never run this on a hosted project.
-- Every account uses the password: kuku-demo-1
--   owner@farm.test    Owner
--   manager@farm.test  Manager
--   aline@farm.test    Worker, House 1
--   eric@farm.test     Worker, House 2
--   grace@farm.test    Worker, House 3
--   viewer@farm.test   Viewer
-- Size follows the default in docs/open-questions-answers.md (about 2,000 birds, 3 workers), plus a third and
-- an empty fourth house to try access rules and transfers.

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
            now() - make_interval(days => v_stay[i]), now() - make_interval(days => v_stay[i]), now(), v_owner);
    -- A quiet, repeatable pattern of losses, with one bad day in House 3.
    for v_day in reverse v_stay[i] - 1..1 loop
      if (v_day * 7 + i * 3) % 5 < 2 or (i = 3 and v_day = 3) then
        insert into public.bird_movements (id, farm_id, batch_id, house_id, type, quantity, cause, recorded_at, received_at, event_at, created_by)
        values (gen_random_uuid(), v_farm, v_batch[i], v_house[i], case when v_day % 9 = 0 then 'culled' else 'died' end,
                case when i = 3 and v_day = 3 then 7 else 1 + (v_day + i) % 2 end,
                (array['Unknown', 'Weak bird', 'Injury', 'Heat'])[1 + v_day % 4],
                date_trunc('day', now()) - make_interval(days => v_day) + interval '5 hours',
                date_trunc('day', now()) - make_interval(days => v_day) + interval '5 hours 10 minutes', now(), v_worker[i]);
      end if;
    end loop;
  end loop;
end $$;
