select no_plan();
create function pg_temp.act(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.day(p_batch uuid, p_house uuid, p_at timestamptz default now(), p_corrects uuid default null,
  p_why text default null, p_by uuid default auth.uid(), p_id uuid default gen_random_uuid(), p_feed numeric default 100, p_day date default null) returns uuid language plpgsql as $$
begin
  insert into public.daily_checks (id, farm_id, batch_id, house_id, check_date, deaths_entered, feed_kg, recorded_at, corrects_id, correction_reason, created_by)
  values (p_id, '{{F1}}', p_batch, p_house, p_day, true, p_feed, p_at, p_corrects, p_why, p_by);
  return p_id;
end $$;
create function pg_temp.eggs(p_batch uuid, p_house uuid, p_good int, p_broken int default 0, p_dirty int default 0, p_at timestamptz default now(),
  p_corrects uuid default null, p_why text default null, p_id uuid default gen_random_uuid()) returns uuid language plpgsql as $$
begin
  insert into public.egg_collections (id, farm_id, batch_id, house_id, collected_at, good, broken, dirty, recorded_at, corrects_id, correction_reason, created_by)
  values (p_id, '{{F1}}', p_batch, p_house, p_at, p_good, p_broken, p_dirty, p_at, p_corrects, p_why, auth.uid());
  return p_id;
end $$;
create function pg_temp.store(p_type text, p_qty int, p_to text default null, p_reason text default null, p_id uuid default gen_random_uuid()) returns uuid language plpgsql as $$
begin
  insert into public.egg_movements (id, farm_id, type, quantity, destination, reason, recorded_at, created_by)
  values (p_id, '{{F1}}', p_type, p_qty, p_to, p_reason, now(), auth.uid());
  return p_id;
end $$;
create function pg_temp.photo(p_house uuid, p_check uuid, p_path text default null, p_id uuid default gen_random_uuid()) returns uuid language plpgsql as $$
begin
  insert into public.attachments (id, farm_id, house_id, linked_table, linked_id, file_path, recorded_at, created_by)
  values (p_id, '{{F1}}', p_house, 'daily_checks', p_check, coalesce(p_path, '{{F1}}/' || p_house || '/' || p_id || '.jpg'), now(), auth.uid());
  return p_id;
end $$;
create function pg_temp.available() returns int language sql as $$ select available from public.egg_store where farm_id = '{{F1}}' $$;
grant execute on all functions in schema pg_temp to public;

-- Daily record
select pg_temp.act('{{W1}}');
select lives_ok($$select pg_temp.day('{{B1}}', '{{H1}}', p_id => '{{D1}}')$$, 'worker records the day');
select is((select check_date from daily_checks where id = '{{D1}}'), app.farm_date('{{F1}}'), 'without a day it is today, by the farm''s clock');
select is((select count(*)::int from daily_checks where house_id <> '{{H1}}'), 0, 'worker sees only their house');
select throws_ok($$select pg_temp.day('{{B2}}', '{{H2}}')$$, '42501', null, 'not in another house');
select throws_ok($$select pg_temp.day('{{B1}}', '{{H1}}', p_by => '{{M}}')$$, '42501', null, 'not in another name');
select throws_ok($$select pg_temp.day('{{B1}}', '{{H1}}', now() - interval '10 days')$$, '42501', null, 'not 10 days old');
select throws_ok($$select pg_temp.day('{{B2}}', '{{H1}}')$$, 'PF003', null, 'the batch must be in the house');
select throws_ok($$select pg_temp.day('{{B1}}', '{{H1}}', p_feed => -1)$$, '23514', null, 'no negative feed');
select throws_ok($$update daily_checks set feed_kg = 1$$, '42501', null, 'no rewriting');
select lives_ok($$select pg_temp.day('{{B1}}', '{{H1}}', p_corrects => '{{D1}}', p_why => 'Weighed again', p_feed => 105, p_id => '{{D2}}')$$, 'worker corrects their own record today');
select is((select review_flags from daily_checks where id = '{{D2}}'), '{}'::text[], 'a correction is no duplicate');
select throws_ok($$select pg_temp.day('{{B1}}', '{{H1}}', p_corrects => '{{D1}}', p_why => 'Once more')$$, '23505', null, 'a record is corrected once');
select throws_ok($$select pg_temp.day('{{B1}}', '{{H1}}', p_corrects => '{{C1}}', p_why => 'Late')$$, '42501', null, 'not a record of yesterday');
select pg_temp.act('{{M}}');
select lives_ok($$select pg_temp.day('{{B1}}', '{{H1}}', p_id => '{{D3}}')$$, 'manager records the same house');
select is((select review_flags from daily_checks where id = '{{D3}}'), array['possible_duplicate'], 'both are kept and the second is flagged');
select lives_ok($$select pg_temp.day('{{B1}}', '{{H1}}', p_corrects => '{{C1}}', p_why => 'Scale was off')$$, 'manager corrects yesterday');
select is((select check_date from daily_checks where corrects_id = '{{C1}}'), (select check_date from daily_checks where id = '{{C1}}'), 'the correction stays on its day');
select pg_temp.act('{{V}}');
select throws_ok($$select pg_temp.day('{{B1}}', '{{H1}}')$$, '42501', null, 'viewer records nothing');

-- Eggs and the store. The fixture holds 610 + 400 collected and 300 sold.
select is(pg_temp.available(), 710, 'good and dirty eggs are in the store, broken ones are not');
select pg_temp.act('{{W1}}');
select lives_ok($$select pg_temp.eggs('{{B1}}', '{{H1}}', 500, 4, 6, p_id => '{{E5}}')$$, 'worker records eggs');
select is((select review_flags from egg_collections where id = '{{E5}}'), '{}'::text[], 'a normal collection raises no flag');
select is((select count(*)::int from egg_movements), 0, 'worker sees no store');
select throws_ok($$select pg_temp.store('out', 10, 'sold')$$, '42501', null, 'and takes nothing out');
select throws_ok($$select pg_temp.eggs('{{B1}}', '{{H1}}', 0)$$, '23514', null, 'an empty collection is refused');
select throws_ok($$select pg_temp.eggs('{{B2}}', '{{H2}}', 10)$$, '42501', null, 'not in another house');
select lives_ok($$select pg_temp.eggs('{{B1}}', '{{H1}}', 600, p_id => '{{E6}}')$$, 'more eggs than birds are saved');
select is((select review_flags from egg_collections where id = '{{E6}}'), array['more_eggs_than_birds'], 'and flagged');
select lives_ok($$select pg_temp.eggs('{{B1}}', '{{H1}}', 60, p_corrects => '{{E6}}', p_why => 'One zero too many')$$, 'worker corrects the typing mistake');
select pg_temp.act('{{M}}');
select is(pg_temp.available(), 1276, 'the store follows the corrected collections');
select lives_ok($$select pg_temp.eggs('{{B1}}', '{{H1}}', 20, p_id => '{{E7}}')$$, 'manager records the same house within 30 minutes');
select is((select review_flags from egg_collections where id = '{{E7}}'), array['possible_duplicate'], 'and it is flagged');
select throws_ok($$select pg_temp.store('in', 10)$$, '42501', null, 'nobody adds eggs without a collection');
select throws_ok($$select pg_temp.store('out', 10)$$, '23514', null, 'eggs going out need a destination');
select throws_ok($$select pg_temp.store('adjusted_down', 10)$$, '23514', null, 'a count needs a reason');
select lives_ok($$select pg_temp.store('out', 296, 'sold')$$, 'manager sells eggs');
select is(pg_temp.available(), 1000, 'and the store goes down');
select lives_ok($$select pg_temp.store('adjusted_down', 10, p_reason => 'Counted', p_id => '{{S2}}')$$, 'a small difference');
select is((select review_flags from egg_movements where id = '{{S2}}'), '{}'::text[], 'is not flagged');
select lives_ok($$select pg_temp.store('adjusted_down', 100, p_reason => 'Counted', p_id => '{{S3}}')$$, 'a difference over 5 percent');
select is((select approval_status from egg_movements where id = '{{S3}}'), 'pending', 'waits for the owner');
select lives_ok($$select pg_temp.store('out', 5000, 'sold', p_id => '{{S4}}')$$, 'more than the store has');
select is((select review_flags from egg_movements where id = '{{S4}}'), array['exceeds_store'], 'is saved and flagged');
select pg_temp.act('{{V}}');
select throws_ok($$select pg_temp.store('out', 1, 'sold')$$, '42501', null, 'viewer takes nothing out');
select pg_temp.act('{{O2}}');
select is((select count(*)::int from egg_movements where farm_id = '{{F1}}'), 0, 'another farm sees no store');

-- Tasks
select pg_temp.act('{{W1}}');
select results_eq('select id from tasks where is_recent and status <> ''cancelled''', array['{{T1}}'::uuid], 'worker sees their own tasks');
select throws_ok($$insert into tasks (id, farm_id, title, due_date, assigned_to) values (gen_random_uuid(), '{{F1}}', 'x', current_date, '{{W1}}')$$, '42501', null, 'worker adds no tasks');
select throws_ok($$update tasks set status = 'skipped' where id = '{{T1}}'$$, '23514', null, 'skipping needs a reason');
select throws_ok($$update tasks set due_date = current_date + 5 where id = '{{T1}}'$$, '42501', null, 'worker moves no due date');
select throws_ok($$update tasks set status = 'cancelled' where id = '{{T1}}'$$, '42501', null, 'worker cancels nothing');
select lives_ok($$update tasks set status = 'done', done_at = now() where id = '{{T1}}'$$, 'worker finishes a task');
select is((select status from tasks where id = '{{T1}}'), 'done', 'and it is done');
select lives_ok($$update tasks set status = 'done', done_at = now() where id = '{{T2}}'$$, 'another person''s task');
select pg_temp.act('{{M}}');
select is((select status from tasks where id = '{{T2}}'), 'open', 'is not touched');
select lives_ok($$insert into tasks (id, farm_id, title, due_date, assigned_to) values (gen_random_uuid(), '{{F1}}', 'Buy feed', current_date, '{{W2}}')$$, 'manager adds a task');
select throws_ok($$insert into tasks (id, farm_id, title, due_date, assigned_to) values (gen_random_uuid(), '{{F1}}', 'x', current_date, '{{O2}}')$$, '23503', null, 'not for someone outside the farm');
select lives_ok($$update tasks set status = 'cancelled' where id = '{{T2}}'$$, 'manager cancels a task');

-- Photos
select pg_temp.act('{{W1}}');
select lives_ok($$select pg_temp.photo('{{H1}}', '{{D1}}', p_id => '{{AT5}}')$$, 'worker adds a photo to their record');
select throws_ok($$select pg_temp.photo('{{H2}}', '{{C2}}')$$, '42501', null, 'not in another house');
select throws_ok($$select pg_temp.photo('{{H1}}', '{{C2}}')$$, '23503', null, 'not to a record of another house');
select throws_ok($$select pg_temp.photo('{{H1}}', '{{D1}}', 'elsewhere.jpg')$$, '23514', null, 'the path is fixed');
select lives_ok($$update attachments set upload_status = 'uploaded' where id = '{{AT5}}'$$, 'the phone reports that it arrived');
select throws_ok($$update attachments set file_path = 'x' where id = '{{AT5}}'$$, '42501', null, 'nothing else changes');
select ok(app.may_add_photo('{{F1}}/{{H1}}/{{AT5}}.jpg'), 'worker may store their photo');
select ok(not app.may_add_photo('{{F1}}/{{H1}}/anything.jpg'), 'but no file without a record');
select pg_temp.act('{{W2}}');
select ok(not app.may_see_photo('{{F1}}/{{H1}}/{{AT5}}.jpg'), 'another worker cannot open it');
select ok(app.may_add_photo('{{F1}}/{{H3}}/{{AT3}}.jpg'), 'a waiting photo still arrives after the assignment ended');
select pg_temp.act('{{WX}}');
select is((select count(*)::int from daily_checks) + (select count(*)::int from egg_collections) + (select count(*)::int from tasks)
  + (select count(*)::int from attachments) + (select count(*)::int from egg_movements), 0, 'a removed worker reads nothing');

-- Written down later than it happened. The batches came in 4 days ago.
select pg_temp.act('{{W1}}');
create function pg_temp.ago(p int) returns date language sql as $$ select app.farm_date('{{F1}}') - p $$;
create function pg_temp.noon(p int) returns timestamptz language sql as $$ select (pg_temp.ago(p) + time '12:00') at time zone 'Africa/Kigali' $$;
create function pg_temp.late_eggs(p int, p_id uuid default gen_random_uuid()) returns void language sql as $$
  insert into egg_collections (id, farm_id, batch_id, house_id, collected_at, good, recorded_at) values (p_id, '{{F1}}', '{{B1}}', '{{H1}}', pg_temp.noon(p), 50, now()) $$;
create function pg_temp.late_birds(p int, p_type text, p_id uuid default gen_random_uuid()) returns void language sql as $$
  insert into bird_movements (id, farm_id, batch_id, house_id, type, quantity, reason, recorded_at, event_at) values (p_id, '{{F1}}', '{{B1}}', '{{H1}}', p_type, 1, 'x', now(), pg_temp.noon(p)) $$;
select lives_ok($$select pg_temp.day('{{B1}}', '{{H1}}', p_day => pg_temp.ago(3), p_id => '{{L1}}')$$, 'a worker writes down a day they missed');
select is((select check_date from daily_checks where id = '{{L1}}'), pg_temp.ago(3), 'it stays on that day');
select is((select review_flags from daily_checks where id = '{{L1}}') && array['possible_duplicate'], false, 'and is no duplicate of another day');
select lives_ok($$select pg_temp.day('{{B1}}', '{{H1}}', p_corrects => '{{L1}}', p_why => 'Wrong', p_id => '{{L2}}')$$, 'the worker corrects it on the day it was written');
select is((select check_date from daily_checks where id = '{{L2}}'), pg_temp.ago(3), 'the correction keeps the day');
select throws_ok($$select pg_temp.day('{{B1}}', '{{H1}}', p_day => pg_temp.ago(-1))$$, 'PF027', null, 'no day that is still to come');
select throws_ok($$select pg_temp.day('{{B1}}', '{{H1}}', p_day => pg_temp.ago(8))$$, 'PF027', null, 'not more than 7 days back');
select throws_ok($$select pg_temp.day('{{B1}}', '{{H1}}', p_day => pg_temp.ago(6))$$, 'PF028', null, 'not before the birds came in');
select lives_ok($$select pg_temp.late_eggs(3, '{{L3}}')$$, 'eggs of an earlier day');
select throws_ok($$select pg_temp.late_eggs(6)$$, 'PF028', null, 'but not before the hens came in');
select throws_ok($$select pg_temp.late_eggs(9)$$, 'PF027', null, 'or longer ago than a week');
select lives_ok($$select pg_temp.late_birds(3, 'died', '{{L4}}')$$, 'deaths of an earlier day');
select is((select event_at from bird_movements where id = '{{L4}}'), pg_temp.noon(3), 'count on that day');
select lives_ok($$insert into bird_movements (id, farm_id, batch_id, house_id, type, quantity, recorded_at, event_at, corrects_id, correction_reason)
  values ('{{L10}}', '{{F1}}', '{{B1}}', '{{H1}}', 'died', 2, now(), now(), '{{L4}}', 'Wrong')$$, 'the worker corrects deaths written down today');
select is((select event_at from bird_movements where id = '{{L10}}'), pg_temp.noon(3), 'and they stay on their day');
select throws_ok($$select pg_temp.late_birds(8, 'died')$$, 'PF027', null, 'not from more than a week ago');
select pg_temp.act('{{M}}');
select is((select moved_on from egg_movements where id = '{{L3}}'), pg_temp.ago(3), 'the eggs reach the store on the day they were collected');
select lives_ok($$select pg_temp.late_birds(3, 'adjusted_up', '{{L5}}')$$, 'a count of the birds');
select is((select app.farm_date(farm_id, event_at) from bird_movements where id = '{{L5}}'), pg_temp.ago(0), 'is always of now');
insert into egg_movements (id, farm_id, type, quantity, destination, moved_on, recorded_at) values ('{{L6}}', '{{F1}}', 'out', 30, 'sold', pg_temp.ago(2), now());
select is((select moved_on from egg_movements where id = '{{L6}}'), pg_temp.ago(2), 'eggs sold two days ago');
insert into egg_movements (id, farm_id, type, quantity, destination, moved_on, recorded_at, corrects_id, correction_reason) values ('{{L7}}', '{{F1}}', 'out', 20, 'sold', pg_temp.ago(0), now(), '{{L6}}', 'Wrong');
select is((select moved_on from egg_movements where id = '{{L7}}'), pg_temp.ago(2), 'a correction stays on that day');
select throws_ok($$insert into egg_movements (id, farm_id, type, quantity, destination, moved_on, recorded_at) values (gen_random_uuid(), '{{F1}}', 'out', 1, 'sold', pg_temp.ago(8), now())$$, 'PF027', null, 'within a week as well');
insert into weight_samples (id, farm_id, batch_id, house_id, birds_weighed, average_g, sample_date, recorded_at) values ('{{L8}}', '{{F1}}', '{{B1}}', '{{H1}}', 20, 1700, pg_temp.ago(2), now());
select is((select sample_date from weight_samples where id = '{{L8}}'), pg_temp.ago(2), 'birds weighed two days ago');
insert into litter_records (id, farm_id, house_id, action, condition, done_on, recorded_at) values ('{{L9}}', '{{F1}}', '{{H1}}', 'checked', 'dry', pg_temp.ago(2), now());
select is((select done_on from litter_records where id = '{{L9}}'), pg_temp.ago(2), 'litter checked two days ago');

set local role service_role;
select throws_ok($$delete from egg_collections$$, '42501', null, 'the service role deletes nothing');
select throws_ok($$update daily_checks set feed_kg = 1$$, 'PF001', null, 'or rewrites a record');
reset role;
select * from finish();
