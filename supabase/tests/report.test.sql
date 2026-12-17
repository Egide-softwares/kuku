select no_plan();

create function pg_temp.act(p_user uuid, p_aal text default 'aal1') returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated', 'aal', p_aal)::text, true);
end $$;
create function pg_temp.admin() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;
create function pg_temp.week() returns text language sql as $$ select format('select farm_report(%L, %L, %L)', '{{F1}}', current_date - 7, current_date) $$;
create function pg_temp.open(p_metric text) returns integer language sql as $$
  select count(*)::int from public.alerts where farm_id = '{{F1}}' and metric = p_metric and resolved_at is null
$$;

-- Who may read reports
select pg_temp.act('{{W1}}');
select throws_ok(pg_temp.week(), '42501', null, 'a worker gets no report');
select throws_ok($$ select batch_report('{{B1}}') $$, '42501', null, 'nor a batch report');
select throws_ok($$ select farm_upkeep('{{F1}}') $$, '42501', null, 'nor the phones');
select is((select count(*)::int from audit_log), 0, 'nor the change log');
select pg_temp.act('{{O2}}');
select throws_ok(pg_temp.week(), '42501', null, 'another owner gets no report of this farm');
select throws_ok($$ select batch_report('{{B1}}') $$, '42501', null, 'nor of its batch');
select throws_ok($$ select batch_report(gen_random_uuid()) $$, '42501', null, 'nor of one that does not exist');
select pg_temp.act('{{V}}');
select lives_ok(pg_temp.week(), 'a viewer reads the report');
select is((select count(*)::int from audit_log), 0, 'but not the change log');
select throws_ok($$ select farm_upkeep('{{F1}}') $$, '42501', null, 'nor the phones');
select pg_temp.act('{{M}}');
select lives_ok($$ select farm_upkeep('{{F1}}') $$, 'a manager sees the phones');
select cmp_ok((select count(*)::int from audit_log), '>', 0, 'and the change log');
select is((select count(*)::int from audit_log where farm_id <> '{{F1}}'), 0, 'of this farm only');
select throws_ok($$ select farm_report('{{F1}}', current_date, current_date - 1) $$, 'PF026', null, 'the last day is not before the first');
select throws_ok($$ select farm_report('{{F1}}', current_date - 500, current_date) $$, 'PF026', null, 'no more than 400 days at once');
select throws_ok($$ select app.report_rows('{{F1}}', current_date, current_date) $$, '42501', null, 'the inner functions are closed');
select throws_ok($$ select * from devices $$, '42501', null, 'the phones are not read directly');
select throws_ok($$ select * from app_errors $$, '42501', null, 'nor the errors');
select throws_ok($$ select * from backup_runs $$, '42501', null, 'nor the backups');
select throws_ok($$ select report_backup(now(), true, 1, 1, 1) $$, '42501', null, 'nobody can pretend that a backup ran');

-- What it says
create temp table rep as select farm_report('{{F1}}', current_date - 30, current_date) as r;
create temp table line as select x.* from rep, jsonb_to_recordset(r -> 'rows') x (day date, batch_id uuid, house_id uuid, birds_start int, birds_end int, died int, moved_in int, moved_out int, good int, feed_kg numeric, checked boolean);
select is((select birds_end from line where house_id = '{{H2}}' and batch_id = '{{B2}}' and day = current_date), 796, 'a corrected count is used, 4 and not 5 died');
select is((select sum(died)::int from line where batch_id = '{{B2}}'), 4, 'on the day they died');
select is((select row(moved_out, birds_end)::text from line where batch_id = '{{B0}}' and house_id = '{{H1}}' and day = current_date - 20), '(100,800)', 'a transfer leaves one house');
select is((select row(moved_in, birds_end)::text from line where batch_id = '{{B0}}' and house_id = '{{H2}}' and day = current_date - 20), '(100,100)', 'and arrives in the other');
select is((select row(good, feed_kg, checked)::text from line where house_id = '{{H1}}' and day = current_date - 1 and batch_id = '{{B1}}'), '(600,110,t)', 'eggs and feed stand on their day');
select is((select count(*)::int from line where batch_id = '{{B9}}'), 0, 'nothing of another farm');
select is((select b ->> 'live' from rep, jsonb_array_elements(r -> 'batches') b where b ->> 'code' = 'B2'), '796', 'the batch has the same count');
select is((select b ->> 'birds_week5' from rep, jsonb_array_elements(r -> 'batches') b where b ->> 'code' = 'B2'), '800', 'birds placed after week 5 count from their arrival');
select is((select sum((x ->> 'quantity')::numeric) from rep, jsonb_array_elements(r -> 'manure') x where x ->> 'unit' = 'bags'), 12::numeric, 'manure of the period');
select is((select x ->> 'result' from rep, jsonb_array_elements(r -> 'tasks') x where x ->> 'title' = 'Weigh 20 birds'), 'missed', 'a task that was not done is missed');
select is((select count(*)::int from rep, jsonb_array_elements(r -> 'tasks') x where x ->> 'title' = 'Clean the drinkers'), 0, 'one due today is not, yet');
select is((select (x ->> 'received')::numeric from rep, jsonb_array_elements(r -> 'feed') x where x ->> 'name' = 'Layer mash'), 2000::numeric, 'feed received');
select is((select sum(birds_end)::int from line where day = current_date), 2096, 'birds left in a closed batch are not counted: 1,000, 796 and 300');
create temp table vet as select batch_report('{{B1}}') as r;
select is((select r #>> '{prior,0,medicine}' from vet), 'Pox vaccine', 'the vet reads what the supplier gave');
select is((select r #>> '{doses,0,medicine}' from vet), 'Vitamin V', 'and what the farm gave');
select is((select count(*)::int from vet, (values ('Olive'), ('Mugabo'), ('Wanda'), ('Wilson')) n (name) where r::text like '%' || name || '%'), 0, 'and no names of staff');

-- Two-step login
select pg_temp.admin();
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret) values ('{{FAC}}', '{{O}}', 'Phone', 'totp', 'unverified', now(), now(), 'X');
select is((select two_step from farm_members where user_id = '{{O}}'), false, 'a second step that was never used changes nothing');
update auth.mfa_factors set status = 'verified' where id = '{{FAC}}';
select is((select two_step from farm_members where user_id = '{{O}}'), true, 'the first code turns it on');
select pg_temp.act('{{O}}');
select is((select count(*)::int from farms), 0, 'the password alone opens nothing');
select is((select count(*)::int from bird_movements), 0, 'no records');
select throws_ok(pg_temp.week(), '42501', null, 'no reports');
select throws_ok($$ select change_member('{{F1}}', '{{W1}}', 'manager', 'active') $$, '42501', null, 'and changes nobody');
select throws_ok($$ insert into houses (id, farm_id, name, type, capacity, created_by) values (gen_random_uuid(), '{{F1}}', 'X', 'laying', 10, '{{O}}') $$, '42501', null, 'and adds nothing');
select pg_temp.act('{{O}}', 'aal2');
select is((select count(*)::int from farms), 1, 'with the code the farm is there');
select lives_ok(pg_temp.week(), 'and the reports');
select throws_ok($$ update farm_members set two_step = false where user_id = '{{O}}' $$, '42501', null, 'nobody switches it off in the list');
select lives_ok($$ select change_member('{{F1}}', '{{W1}}', 'manager', 'active') $$, 'the owner changes a role');
select pg_temp.act('{{M}}');
select is((select count(*)::int from farms), 1, 'other people are not asked');
select pg_temp.admin();
select is((select two_step from farm_members where user_id = '{{W1}}'), false, 'a new role does not turn it on');
delete from auth.mfa_factors where id = '{{FAC}}';
select pg_temp.act('{{O}}');
select is((select count(*)::int from farms), 1, 'without a second step the password is enough again');

-- Phones and errors
select lives_ok($$ select report_device('{{DEV}}', 'Old phone', '1', 3, now() - interval '13 hours', '[{"message": "Boom"}, {"message": "Boom"}]') $$, 'a phone reports');
select lives_ok($$ select report_device('{{DEV2}}', 'Good phone', '1', 0, null) $$, 'another one has nothing waiting');
select lives_ok($$ select report_device('{{DEV2}}', 'Good phone', '1', 0, null, (select jsonb_agg(jsonb_build_object('message', 'Error ' || n)) from generate_series(1, 50) n)) $$, 'a phone in trouble sends many errors');
select pg_temp.admin();
select is((select count(*)::int from app_errors where user_id = '{{O}}'), 20, 'twenty a day are kept');
select app.check_upkeep('{{F1}}', now());
select is(pg_temp.open('sync_stuck'), 1, 'records that wait for 13 hours raise an alert');
select app.check_upkeep('{{F1}}', now());
select is(pg_temp.open('sync_stuck'), 1, 'once');
select is((select params ->> 'count' from alerts where farm_id = '{{F1}}' and metric = 'sync_stuck'), '3', 'with their number');
select is((select count(*)::int from alerts where farm_id = '{{F2}}' and metric = 'sync_stuck'), 0, 'on this farm only');
select pg_temp.act('{{O}}');
select report_device('{{DEV}}', 'Old phone', '1', 0, null);
select pg_temp.admin();
select app.check_upkeep('{{F1}}', now());
select is(pg_temp.open('sync_stuck'), 0, 'it ends when they are through');

-- Refused records
select is(pg_temp.open('sync_refused'), 2, 'the manager hears about refused records, for each person');
update sync_rejections set resolved_at = now(), resolved_by = '{{M}}', resolution = 'Entered again' where id = '{{R1}}';
select is(pg_temp.open('sync_refused'), 1, 'until they are sorted');

-- Backups
delete from backup_runs;
select app.check_upkeep('{{F1}}', now());
select is(pg_temp.open('backup_late'), 0, 'a trial installation has no backups');
set local role service_role;
select lives_ok($$ select report_backup(now() - interval '3 days', true, 10, 10, 1) $$, 'the backup program reports');
reset role;
select app.check_upkeep('{{F1}}', now() + interval '3 days');
select is(pg_temp.open('backup_late'), 1, 'no backup for two days raises an alert');
select report_backup(now(), false, null, null, null, 'Disk full');
select app.check_upkeep('{{F1}}', now());
select is(pg_temp.open('backup_late'), 0, 'a new one ends it');
select pg_temp.act('{{M}}');
select is((select farm_upkeep('{{F1}}') #>> '{backup,last_error}'), 'Disk full', 'the manager sees that the last try failed');
select * from finish();
