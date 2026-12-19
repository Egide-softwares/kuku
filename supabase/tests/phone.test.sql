-- Phones stay small: balances the server keeps, 30 days of movements, and the month of each record.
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
-- Every balance of the farm against the views that hold the counting rules.
create function pg_temp.balances_right() returns boolean language sql as $$
  select coalesce((select s.available = b.available and s.on_hold = b.on_hold from public.egg_store s
                   join public.stock_balances b on b.id = 'eggs:' || s.farm_id where s.farm_id = '{{F1}}'), false)
     and not exists (select 1 from public.feed_types f left join public.feed_stock s on s.feed_type_id = f.id
                     left join public.stock_balances b on b.id = 'feed:' || f.id
                     where f.farm_id = '{{F1}}' and coalesce(s.available_kg, 0) is distinct from coalesce(b.available, 0))
     and not exists (select 1 from public.medicine_lots l left join public.medicine_stock s on s.lot_id = l.id
                     left join public.stock_balances b on b.id = 'medicine:' || l.id
                     where l.farm_id = '{{F1}}' and coalesce(s.available, 0) is distinct from coalesce(b.available, 0))
$$;

-- Balances ---------------------------------------------------------------------------------------------
select ok(pg_temp.balances_right(), 'the farm starts with the balances of its records');
select ok((select available > 0 from public.stock_balances where id = 'eggs:{{F1}}'), 'eggs are in the store');

select pg_temp.act('{{M}}');
select lives_ok($$insert into public.egg_movements (id, farm_id, type, quantity, destination, recorded_at, created_by)
  values ('{{PS1}}', '{{F1}}', 'out', 30, 'sold', now(), '{{M}}')$$, 'a manager sells eggs');
select lives_ok($$insert into public.feed_movements (id, farm_id, feed_type_id, type, kg, bags, recorded_at, created_by)
  values ('{{PF1}}', '{{F1}}', '{{FT1}}', 'received', 500, 10, now(), '{{M}}')$$, 'and receives feed');
select lives_ok($$insert into public.medicine_movements (id, farm_id, lot_id, type, quantity, recorded_at, created_by)
  values ('{{PM1}}', '{{F1}}', '{{LA}}', 'received', 100, now(), '{{M}}')$$, 'and medicine');
select lives_ok($$insert into public.daily_checks (id, farm_id, batch_id, house_id, check_date, deaths_entered, feed_kg, feed_type_id, recorded_at, created_by)
  values ('{{PC1}}', '{{F1}}', '{{B1}}', '{{H1}}', app.farm_date('{{F1}}'), true, 120, '{{FT1}}', now(), '{{M}}')$$, 'and records what the birds ate');
select pg_temp.admin();
select ok(pg_temp.balances_right(), 'every balance follows at once');

select pg_temp.act('{{M}}');
select lives_ok($$insert into public.daily_checks (id, farm_id, batch_id, house_id, check_date, deaths_entered, feed_kg, feed_type_id, recorded_at, created_by, corrects_id, correction_reason)
  values ('{{PC2}}', '{{F1}}', '{{B1}}', '{{H1}}', app.farm_date('{{F1}}'), true, 100, '{{FT2}}', now(), '{{M}}', '{{PC1}}', 'Other bag')$$, 'the feed was another one');
select pg_temp.admin();
select ok(pg_temp.balances_right(), 'both feeds follow, the one taken back and the one used');

-- A treatment holds eggs already in the store; the balance moves them too.
insert into public.medicines (id, farm_id, name, category, unit, egg_withdrawal_days, meat_withdrawal_days, created_by)
values ('{{PWORM}}', '{{F1}}', 'Dewormer', 'other', 'g', 5, 5, '{{M}}');
select lives_ok($$insert into public.treatments (id, farm_id, batch_id, medicine_id, reason, dose, route, start_date, end_date, recorded_at, created_by)
  values ('{{PT1}}', '{{F1}}', '{{B1}}', '{{PWORM}}', 'Worms', '1 g', 'water', app.farm_date('{{F1}}') - 3, app.farm_date('{{F1}}'), now(), '{{M}}')$$, 'a dewormer started three days ago');
select ok((select on_hold > 0 from public.stock_balances where id = 'eggs:{{F1}}'), 'puts eggs on hold');
select ok(pg_temp.balances_right(), 'as the store counts them');

-- Who sees them.
select pg_temp.act('{{V}}');
select ok((select count(*) from public.stock_balances) > 0, 'a viewer sees the balances');
select pg_temp.act('{{W1}}');
select is((select count(*)::int from public.stock_balances), 0, 'a worker does not: they do not see the stock either');
select pg_temp.act('{{O2}}');
select is((select count(*)::int from public.stock_balances where farm_id = '{{F1}}'), 0, 'nor does another farm');
select throws_ok($$insert into public.stock_balances (id, farm_id, kind, item_id) values ('x', '{{F2}}', 'eggs', '{{F2}}')$$, '42501', null, 'nobody writes them');
select pg_temp.admin();

-- Months and 30 days on phones --------------------------------------------------------------------------
select is((select history_month from public.feed_movements where id = '{{PF1}}'), to_char(app.farm_date('{{F1}}'), 'YYYY-MM'), 'a record knows its month on the farm');
select is((select history_month from public.egg_movements where id = '{{E1}}'), to_char(app.farm_date('{{F1}}', now() - interval '1 day'), 'YYYY-MM'), 'also eggs the server books');

insert into public.feed_movements (id, farm_id, feed_type_id, type, kg, reason, recorded_at, created_by)
values ('{{POLD}}', '{{F1}}', '{{FT1}}', 'adjusted_down', 5, 'Counted', now() - interval '40 days', '{{M}}');
select app.refresh_phone_windows();
select is((select is_recent from public.feed_movements where id = '{{PF1}}'), true, 'today''s feed stays on phones');
select is((select is_recent from public.feed_movements where id = '{{POLD}}'), false, 'a count of 40 days ago leaves them');
select is((select count(*)::int from public.feed_movements where farm_id = '{{F1}}' and is_recent and move_date < app.farm_date('{{F1}}') - 30), 0,
  'nothing older than 30 days does');
select ok(pg_temp.balances_right(), 'and the balances do not change when records leave phones');
select throws_ok($$update public.feed_movements set kg = 1 where id = '{{PF1}}'$$, 'PF001', null, 'records still cannot be changed');
select lives_ok($$update public.feed_movements set is_recent = false where id = '{{PF1}}'$$, 'only moved off phones');

select * from finish();
