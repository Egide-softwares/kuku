select no_plan();
create function pg_temp.act(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
end $$;
create function pg_temp.advice(p_id uuid, p_egg int, p_channel text default 'visit', p_batch uuid default '{{B2}}', p_medicine uuid default '{{ANT}}') returns void language sql as $$
  insert into public.vet_consultations (id, farm_id, vet_id, batch_id, consulted_on, channel, advice, medicine_id, dose, duration_days, egg_withdrawal_days, meat_withdrawal_days, recorded_at)
  values (p_id, '{{F1}}', '{{VET}}', p_batch, current_date, p_channel, 'Advice', p_medicine, '1 g per litre', 3, p_egg, 10, now()) $$;
create function pg_temp.treat(p_id uuid, p_medicine uuid, p_advice uuid, p_batch uuid default '{{B2}}') returns void language sql as $$
  insert into public.treatments (id, farm_id, batch_id, medicine_id, consultation_id, reason, dose, route, start_date, end_date, recorded_at)
  values (p_id, '{{F1}}', p_batch, p_medicine, p_advice, 'Coughing', '1 g per litre', 'water', app.farm_date('{{F1}}'), app.farm_date('{{F1}}') + 2, now()) $$;
create function pg_temp.dose(p_id uuid, p_task uuid, p_birds int, p_lot uuid default null, p_qty numeric default null, p_at timestamptz default now(), p_corrects uuid default null) returns void language sql as $$
  insert into public.treatment_doses (id, farm_id, task_id, batch_id, medicine_id, lot_id, birds_treated, quantity, given_by, given_at, recorded_at, corrects_id, correction_reason)
  values (p_id, '{{F1}}', p_task, '{{B1}}', '{{VAC}}', p_lot, p_birds, p_qty, auth.uid(), p_at, now(), p_corrects, case when p_corrects is not null then 'Wrong' end) $$;
create function pg_temp.rule(p_id uuid, p_plan uuid, p_action text, p_title text, p_trigger text, p_value numeric, p_medicine uuid default null, p_gap int default null) returns void language sql as $$
  insert into public.plan_rules (id, farm_id, template_id, action, title, trigger, value, window_days, medicine_id, min_gap_days)
  values (p_id, '{{F1}}', p_plan, p_action, p_title, p_trigger, p_value, 2, p_medicine, p_gap) $$;
create function pg_temp.item(p_batch uuid, p_title text) returns public.batch_plan_rules language sql as $$
  select * from public.batch_plan_rules where batch_id = p_batch and copied_rule ->> 'title' = p_title $$;
create function pg_temp.task(p_batch uuid, p_title text, p_due date default null) returns public.tasks language sql as $$
  select * from public.tasks where batch_id = p_batch and title = p_title and status <> 'cancelled' and (p_due is null or due_date = p_due) order by due_date limit 1 $$;
create function pg_temp.store() returns int[] language sql as $$ select array[available, on_hold] from public.egg_store where farm_id = '{{F1}}' $$;
grant execute on all functions in schema pg_temp to public;
select set_config('test.today', app.farm_date('{{F1}}')::text, true);
create function pg_temp.today() returns date language sql as $$ select current_setting('test.today')::date $$;
grant execute on function pg_temp.today() to public;

-- Drafting and activating a plan
select pg_temp.act('{{M}}');
select lives_ok($$insert into plan_templates (id, farm_id, breed_id, type, name, version, status) values ('{{P5}}', '{{F1}}', '{{BREED1}}', 'medication', 'New', 0, 'active')$$, 'manager drafts a plan');
select results_eq($$select version, status from plan_templates where id = '{{P5}}'$$, $$values (2, 'draft')$$, 'the server counts versions, and nobody activates by writing it');
select lives_ok($$select pg_temp.rule('{{R1}}', '{{P5}}', 'vaccination', 'Hatchery', 'age_day', 0, '{{VAC}}'), pg_temp.rule('{{R2}}', '{{P5}}', 'vaccination', 'First', 'age_day', 10, '{{VAC}}', 5),
  pg_temp.rule('{{R3}}', '{{P5}}', 'vaccination', 'Second', 'age_day', 40, '{{VAC}}', 20), pg_temp.rule('{{R4}}', '{{P5}}', 'weighing', 'Weigh', 'age_day', 7)$$, 'and adds rules');
select throws_ok($$select pg_temp.rule(gen_random_uuid(), '{{P5}}', 'vaccination', 'x', 'age_day', 7)$$, '23514', null, 'a vaccination names its vaccine');
select throws_ok($$select activate_plan('{{P5}}', '{{CV}}')$$, '42501', null, 'manager does not activate a medication plan');
select pg_temp.advice('{{CPH}}', 7, 'phone');
select pg_temp.act('{{W1}}');
select throws_ok($$select pg_temp.rule(gen_random_uuid(), '{{P5}}', 'other', 'x', 'age_day', 7)$$, '42501', null, 'worker writes no plans');
select is((select count(*)::int from plan_templates), 0, 'or reads them');
select pg_temp.act('{{O}}');
select throws_ok($$select activate_plan('{{P5}}')$$, 'PF020', null, 'no activation without vet advice');
select throws_ok($$select activate_plan('{{P5}}', '{{CPH}}')$$, 'PF020', null, 'or with a phone call that has no document');
select lives_ok($$select activate_plan('{{P5}}', '{{CV}}')$$, 'owner activates with advice on file');
select throws_ok($$select pg_temp.rule(gen_random_uuid(), '{{P5}}', 'other', 'x', 'age_day', 7)$$, 'PF017', null, 'a plan in use is frozen');
select throws_ok($$update plan_rules set value = 11 where id = '{{R2}}'$$, 'PF017', null, 'for every rule');
select pg_temp.act('{{M}}');
insert into plan_templates (id, farm_id, breed_id, type, name) values ('{{P6}}', '{{F1}}', '{{BREED1}}', 'feeding', 'Feed');
select throws_ok($$select activate_plan('{{P6}}')$$, 'PF021', null, 'an empty plan is not activated');
select pg_temp.rule(gen_random_uuid(), '{{P6}}', 'feed_change', 'Grower', 'weight_g', 268), pg_temp.rule(gen_random_uuid(), '{{P6}}', 'feed_change', 'Pullet', 'weight_g', 876),
  pg_temp.rule(gen_random_uuid(), '{{P6}}', 'feed_change', 'Layer', 'laying_pct', 2);
select lives_ok($$select activate_plan('{{P6}}')$$, 'manager activates a feeding plan');

-- A day-old batch gets its dates from the hatch date
insert into house_assignments (id, farm_id, user_id, house_id, start_date) values (gen_random_uuid(), '{{F1}}', '{{W1}}', '{{H4}}', pg_temp.today());
insert into batches (id, farm_id, code, breed_id, source, arrival_type, hatch_date, arrival_date, opening_count)
  values ('{{N1}}', '{{F1}}', 'N1', '{{BREED1}}', 'H', 'day_old', pg_temp.today(), pg_temp.today(), 90);
select is((select count(*)::int from batch_plans where batch_id = '{{N1}}'), 2, 'a new batch copies both active plans');
select is((pg_temp.item('{{N1}}', 'First')).due_date, pg_temp.today() + 10, 'dated from its hatch date');
select is((pg_temp.item('{{N1}}', 'Hatchery')).status, 'supplier_to_confirm', 'the hatchery dose needs the supplier''s word');
select is((pg_temp.item('{{N1}}', 'Grower')).due_date, null, 'a weight rule waits for a weighing');
select is((select count(*)::int from tasks where batch_id = '{{N1}}'), 0, 'no tasks before the birds have a house');
insert into batch_placements (id, farm_id, batch_id, house_id, start_date) values ('{{NP1}}', '{{F1}}', '{{N1}}', '{{H4}}', pg_temp.today());
insert into bird_movements (id, farm_id, batch_id, house_id, type, quantity, recorded_at, event_at) values (gen_random_uuid(), '{{F1}}', '{{N1}}', '{{H4}}', 'placed', 90, now(), now());
select results_eq($$select title, due_date - pg_temp.today(), assigned_to from tasks where batch_id = '{{N1}}' order by due_date$$,
  $$values ('Weigh', 7, '{{W1}}'::uuid), ('First', 10, '{{W1}}'::uuid)$$, 'then the next 14 days go to the house''s worker');
select lives_ok($$select correct_batch_dates('{{N1}}', pg_temp.today() - 2, true, 'Card found')$$, 'the hatch date is corrected');
select is((pg_temp.task('{{N1}}', 'First')).due_date, pg_temp.today() + 8, 'and the tasks move along');
select is((pg_temp.item('{{N1}}', 'Second')).due_date, pg_temp.today() + 38, 'like the later items');

-- A month-old batch has nothing overdue
insert into batches (id, farm_id, code, breed_id, source, arrival_type, hatch_date, arrival_date, opening_count, health_warning)
  values ('{{N2}}', '{{F1}}', 'N2', '{{BREED1}}', 'H', 'month_old', pg_temp.today() - 30, pg_temp.today(), 90, 'No record');
select is((select count(*)::int from batch_plan_rules where batch_id = '{{N2}}' and status = 'scheduled' and due_date < pg_temp.today()), 0, 'month-old batch: nothing overdue from before it came');
select is((pg_temp.item('{{N2}}', 'First')).status, 'supplier_to_confirm', 'earlier doses wait for the supplier');
select is((pg_temp.item('{{N2}}', 'Weigh')).status, 'skipped', 'earlier weighings are left out');
select is((pg_temp.item('{{N2}}', 'Second')).due_date, pg_temp.today() + 10, 'later doses keep their date');
select throws_ok($$update batches set health_warning = null where id = '{{N2}}'$$, 'PF024', null, 'the warning stays while doses are unconfirmed');
insert into prior_vaccinations (id, farm_id, batch_id, medicine_id, batch_plan_rule_id, given_on, recorded_at)
  select gen_random_uuid(), '{{F1}}', '{{N2}}', '{{VAC}}', id, pg_temp.today() - 5, now() from batch_plan_rules where batch_id = '{{N2}}' and copied_rule ->> 'title' = 'First';
select is((pg_temp.item('{{N2}}', 'First')).status, 'done', 'a confirmed dose is done');
select is((pg_temp.item('{{N2}}', 'Second')).due_date, pg_temp.today() + 15, 'and the next one keeps 20 days after it');
select throws_ok($$update batch_plan_rules set status = 'skipped' where id = (pg_temp.item('{{N2}}', 'Hatchery')).id$$, '23514', null, 'skipping needs a reason');
select lives_ok($$update batch_plan_rules set status = 'skipped', change_reason = 'Vet: not needed' where id = (pg_temp.item('{{N2}}', 'Hatchery')).id$$, 'with one it is accepted');
select lives_ok($$update batches set health_warning = null where id = '{{N2}}'$$, 'then the warning can go');

-- Giving a planned dose
select pg_temp.act('{{W1}}');
select throws_ok($$update tasks set status = 'done', done_at = now() where id = (pg_temp.task('{{N1}}', 'First')).id$$, 'PF015', null, 'a dose is not ticked off without its record');
select throws_ok($$select pg_temp.dose(gen_random_uuid(), (pg_temp.task('{{N1}}', 'First')).id, 90, '{{LVX}}')$$, 'PF019', null, 'an expired lot is refused');
select throws_ok($$select pg_temp.dose(gen_random_uuid(), (pg_temp.task('{{N1}}', 'First')).id, 90, '{{LA}}')$$, '23503', null, 'so is a lot of another medicine');
select lives_ok($$select pg_temp.dose('{{DD1}}', (pg_temp.task('{{N1}}', 'First')).id, 90, '{{LV}}', 90)$$, 'worker gives the dose of their task');
select results_eq($$select batch_id, house_id, review_flags from treatment_doses where id = '{{DD1}}'$$, $$values ('{{N1}}'::uuid, '{{H4}}'::uuid, '{}'::text[])$$, 'batch and house follow the task');
select is((pg_temp.task('{{N1}}', 'First')).status, 'done', 'the task is done');
select lives_ok($$update tasks set status = 'done', done_at = now() where id = (pg_temp.task('{{N1}}', 'First')).id$$, 'the phone says so too');
select is((select count(*)::int from medicine_movements), 0, 'worker sees no stock');
select pg_temp.act('{{W2}}');
select throws_ok($$select pg_temp.dose(gen_random_uuid(), (select id from tasks limit 1), 1)$$, '23503', null, 'a task without medicine takes no dose');
select pg_temp.act('{{M}}');
select is((pg_temp.item('{{N1}}', 'First')).status, 'done', 'so is the plan item');
select is((select available from medicine_stock where lot_id = '{{LV}}'), 4910::numeric, 'the stock went down');
select throws_ok($$update tasks set status = 'open', done_at = null where id = (pg_temp.task('{{N1}}', 'First')).id$$, 'PF015', null, 'reopening means correcting the dose');
select lives_ok($$select pg_temp.dose('{{DD2}}', null, 0, p_corrects => '{{DD1}}')$$, 'which cancels it');
select is((pg_temp.task('{{N1}}', 'First')).status, 'open', 'the task is back');
select is((select available from medicine_stock where lot_id = '{{LV}}'), 5000::numeric, 'and the stock');
select throws_ok($$update tasks set status = 'cancelled' where id = (pg_temp.task('{{N1}}', 'First')).id$$, 'PF014', null, 'plan work is not cancelled');
select lives_ok($$update tasks set status = 'skipped', skip_reason = 'Vet said wait' where id = (pg_temp.task('{{N1}}', 'First')).id$$, 'but skipped with a reason');
select is((pg_temp.item('{{N1}}', 'First')).change_reason, 'Vet said wait', 'which the plan keeps');
select lives_ok($$update batch_plan_rules set status = 'scheduled', due_date = pg_temp.today() + 3, change_reason = 'New date' where id = (pg_temp.item('{{N1}}', 'First')).id$$, 'manager plans it again');
select is((pg_temp.task('{{N1}}', 'First')).due_date, pg_temp.today() + 3, 'and the task returns');

-- Weighing makes feed changes due, and only the latest one
select pg_temp.act('{{W1}}');
select lives_ok($$insert into weight_samples (id, farm_id, batch_id, house_id, birds_weighed, average_g, recorded_at) values (gen_random_uuid(), '{{F1}}', '{{N1}}', '{{H4}}', 10, 300, now())$$, 'worker records weights');
select is((pg_temp.task('{{N1}}', 'Grower')).due_date, pg_temp.today(), 'the feed change is due');
select throws_ok($$insert into weight_samples (id, farm_id, batch_id, house_id, birds_weighed, average_g, recorded_at) values (gen_random_uuid(), '{{F1}}', '{{B2}}', '{{H2}}', 10, 300, now())$$, '42501', null, 'not in another house');
select pg_temp.act('{{M}}');
insert into weight_samples (id, farm_id, batch_id, house_id, birds_weighed, average_g, recorded_at) values (gen_random_uuid(), '{{F1}}', '{{N1}}', '{{H4}}', 10, 900, now());
select is((pg_temp.item('{{N1}}', 'Grower')).status, 'skipped', 'heavier birds skip the feed they outgrew');
select is((pg_temp.item('{{N1}}', 'Pullet')).due_date, pg_temp.today(), 'and get the next one');
insert into egg_collections (id, farm_id, batch_id, house_id, collected_at, good, recorded_at) values (gen_random_uuid(), '{{F1}}', '{{N1}}', '{{H4}}', now(), 2, now());
select is((pg_temp.item('{{N1}}', 'Layer')).due_date, pg_temp.today(), '2 percent laying calls for layer feed');

-- Antibiotics, withdrawal and held eggs. The store holds 712 free eggs, 400 of them from B2 yesterday.
select is(pg_temp.store(), array[712, 0], 'the store before');
select throws_ok($$select pg_temp.treat(gen_random_uuid(), '{{ANT}}', null)$$, 'PF018', null, 'no antibiotic without vet advice');
select throws_ok($$select pg_temp.treat(gen_random_uuid(), '{{ANT}}', '{{CV}}')$$, 'PF018', null, 'advice must name the medicine, dose and withdrawal');
insert into egg_collections (id, farm_id, batch_id, house_id, collected_at, good, recorded_at) values ('{{EG1}}', '{{F1}}', '{{B2}}', '{{H2}}', now() - interval '1 minute', 100, now());
select lives_ok($$select pg_temp.treat('{{TT}}', '{{ANT}}', '{{CPH}}')$$, 'phone advice starts an urgent treatment');
select is((select document_status from vet_consultations where id = '{{CPH}}'), 'awaiting_document', 'which still waits for its document');
select is((select egg_withdrawal_end from treatments where id = '{{TT}}'), pg_temp.today() + 9, 'withdrawal counts from the last treatment day');
select is(pg_temp.store(), array[712, 100], 'eggs already collected today go on hold');
select is((select count(*)::int from tasks where treatment_id = '{{TT}}' and assigned_to = '{{W2}}'), 3, 'one task a day for the worker');
select pg_temp.act('{{W2}}');
select is((select egg_withdrawal_end from treatments where id = '{{TT}}'), pg_temp.today() + 9, 'worker can see that eggs are held');
insert into egg_collections (id, farm_id, batch_id, house_id, collected_at, good, recorded_at) values ('{{EG2}}', '{{F1}}', '{{B2}}', '{{H2}}', now(), 50, now());
select lives_ok($$select pg_temp.dose('{{DD3}}', (select id from tasks where treatment_id = '{{TT}}' and due_date = pg_temp.today()), 800, '{{LA}}', 80)$$, 'worker gives today''s dose');
select pg_temp.act('{{M}}');
select is(pg_temp.store(), array[712, 150], 'new eggs are held as they arrive');
select throws_ok($$update treatments set status = 'cancelled', change_reason = 'Mistake' where id = '{{TT}}'$$, 'PF016', null, 'a treatment that was given is not cancelled');
select throws_ok($$update treatments set end_date = pg_temp.today() - 1, change_reason = 'x' where id = '{{TT}}'$$, '23514', null, 'or ended before today');
select lives_ok($$update treatments set status = 'stopped', end_date = pg_temp.today(), change_reason = 'Better' where id = '{{TT}}'$$, 'it can stop today');
select is((select egg_withdrawal_end from treatments where id = '{{TT}}'), pg_temp.today() + 7, 'and the withdrawal counts from today');
select is((select count(*)::int from tasks where treatment_id = '{{TT}}' and status = 'open'), 0, 'the remaining days are off the list');
select lives_ok($$insert into egg_movements (id, farm_id, type, quantity, recorded_at) values ('{{DISC}}', '{{F1}}', 'discarded', 150, now())$$, 'held eggs are thrown away');
select is(pg_temp.store(), array[712, 0], 'which leaves the free ones alone');
select throws_ok($$select shorten_withdrawal('{{TT}}', '{{CPH}}')$$, '42501', null, 'manager shortens no withdrawal');
select pg_temp.advice('{{CSH}}', 4);
select pg_temp.advice('{{CLO}}', 9);
select pg_temp.advice('{{CPP}}', 3, 'phone');
select pg_temp.act('{{O}}');
select throws_ok($$select shorten_withdrawal('{{TT}}', '{{CPH}}')$$, 'PF020', null, 'old advice does not shorten it');
select throws_ok($$select shorten_withdrawal('{{TT}}', '{{CPP}}')$$, 'PF020', null, 'nor a call without a document');
select throws_ok($$select shorten_withdrawal('{{TT}}', '{{CSH}}')$$, 'PF020', null, 'in one transaction nothing is newer');
reset role;
alter table treatments disable trigger user;
update treatments set received_at = now() - interval '1 hour' where id = '{{TT}}';
alter table treatments enable trigger user;
select pg_temp.act('{{O}}');
select throws_ok($$select shorten_withdrawal('{{TT}}', '{{CLO}}')$$, 'PF023', null, 'advice for a longer period neither');
select lives_ok($$select shorten_withdrawal('{{TT}}', '{{CSH}}')$$, 'new advice on file does');
select is((select egg_withdrawal_end from treatments where id = '{{TT}}'), pg_temp.today() + 4, 'to the period the vet gave');
select is((select count(*)::int from audit_log where action = 'shorten_withdrawal' and record_id = '{{TT}}'), 1, 'and it is in the audit log');

-- The photo of the vet's paper
select pg_temp.act('{{M}}');
select lives_ok($$insert into attachments (id, farm_id, linked_table, linked_id, file_path, recorded_at) values ('{{AD}}', '{{F1}}', 'vet_consultations', '{{CPP}}', '{{F1}}/farm/{{AD}}.jpg', now())$$, 'manager adds a document');
select is((select document_status from vet_consultations where id = '{{CPP}}'), 'awaiting_document', 'it counts once the picture arrived');
update attachments set upload_status = 'uploaded' where id = '{{AD}}';
select is((select document_status from vet_consultations where id = '{{CPP}}'), 'on_file', 'then the advice is on file');
select throws_ok($$update vet_consultations set advice = 'other'$$, '42501', null, 'advice is never rewritten');

-- Who sees what
select pg_temp.act('{{W1}}');
select is((select count(*)::int from vet_contacts) + (select count(*)::int from vet_consultations) + (select count(*)::int from batch_plan_rules), 0, 'worker sees no vet or plan data');
select is((select count(*)::int from treatments where batch_id = '{{B2}}'), 0, 'and no treatment of another batch');
select throws_ok($$select pg_temp.treat(gen_random_uuid(), '{{VIT}}', null, '{{B1}}')$$, '42501', null, 'worker starts no treatment');
select pg_temp.act('{{V}}');
select is((select count(*)::int from vet_contacts), 0, 'viewer sees no phone numbers');
select throws_ok($$select pg_temp.advice(gen_random_uuid(), 1)$$, '42501', null, 'viewer records no advice');
select pg_temp.act('{{O2}}');
select is((select count(*)::int from treatments where farm_id = '{{F1}}') + (select count(*)::int from medicines where farm_id = '{{F1}}')
  + (select count(*)::int from plan_templates where farm_id = '{{F1}}'), 0, 'another farm sees nothing');

-- Closing a batch clears its list. A farm starts with targets and a draft.
select pg_temp.act('{{M}}');
select request_batch_close('{{N1}}', 'Test');
select pg_temp.act('{{O}}');
select decide_approval((select id from approvals where target_id = '{{N1}}'), true);
select is((select count(*)::int from tasks where batch_id = '{{N1}}' and status = 'open'), 0, 'a closed batch leaves no tasks');
select create_farm('New farm');
select is((select count(*)::int from breed_targets where farm_id = (select id from farms where name = 'New farm' and created_by = auth.uid())), 10, 'a new farm has the breed targets');
select is((select string_agg(type || ':' || status, ',') from plan_templates where farm_id = (select id from farms where name = 'New farm' and created_by = auth.uid())), 'feeding:draft', 'and a draft feeding plan');
reset role;
select * from finish();
