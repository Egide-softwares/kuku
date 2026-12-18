select no_plan();

create function pg_temp.act(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;

-- House types
select pg_temp.act('{{O}}');
select lives_ok($$insert into public.houses (id, farm_id, name, type, capacity) values (gen_random_uuid(), '{{F1}}', 'Sick bay', 'isolation', 50)$$, 'an isolation house');
select lives_ok($$insert into public.houses (id, farm_id, name, type, capacity) values (gen_random_uuid(), '{{F1}}', 'Broilers', 'fattening', 500)$$, 'a fattening house');
select throws_ok($$insert into public.houses (id, farm_id, name, type, capacity) values (gen_random_uuid(), '{{F1}}', 'Odd', 'garden', 5)$$, '23514', null, 'no other house type');

-- Breeds for eggs and for meat
select lives_ok($$update public.breeds set lay_start_week = 16 where id = '{{BREED1}}'$$, 'the owner sets when a breed starts laying');
select lives_ok($$insert into public.breeds (id, farm_id, name, purpose) values (gen_random_uuid(), '{{F1}}', 'Cobb 500', 'meat')$$, 'a meat breed');
select throws_ok($$insert into public.breeds (id, farm_id, name, purpose, lay_start_week) values (gen_random_uuid(), '{{F1}}', 'Odd', 'meat', 18)$$, '23514', null, 'a meat breed has no laying week');
select throws_ok($$update public.breeds set lay_start_week = 3 where id = '{{BREED1}}'$$, '23514', null, 'a laying week from 8 to 40');

select pg_temp.act('{{V}}');
update public.breeds set lay_start_week = 30 where id = '{{BREED1}}';
select pg_temp.act('{{O}}');
select is((select lay_start_week from public.breeds where id = '{{BREED1}}'), 16, 'a viewer changes nothing');

select * from finish();
