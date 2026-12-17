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
-- One movement as the current user.
create function pg_temp.move(p_batch uuid, p_house uuid, p_type text, p_qty int, p_at timestamptz default now(),
  p_to uuid default null, p_reason text default null, p_corrects uuid default null, p_why text default null,
  p_by uuid default auth.uid(), p_id uuid default gen_random_uuid()) returns uuid language plpgsql as $$
begin
  insert into public.bird_movements (id, farm_id, batch_id, house_id, to_house_id, type, quantity, reason, recorded_at,
    event_at, corrects_id, correction_reason, created_by)
  values (p_id, '{{F1}}', p_batch, p_house, p_to, p_type, p_qty, p_reason, p_at, p_at, p_corrects, p_why, p_by);
  return p_id;
end $$;
grant execute on all functions in schema pg_temp to public;

-- Owner -------------------------------------------------------------------------------------------
select pg_temp.act('{{O}}');
select is((select count(*)::int from houses), 4, 'owner sees every house of their farm and none of the other');
select is((select count(*)::int from batches), 5, 'owner sees every batch');
select is((select live_birds from house_live_counts where batch_id = '{{B2}}'), 796, 'live count uses the correction, not the original');
select throws_ok($$select change_member('{{F1}}', '{{O}}', 'manager', 'active')$$, 'PF008', null, 'O-4 last owner cannot be downgraded');
select throws_ok($$select change_member('{{F1}}', '{{O}}', 'owner', 'removed')$$, 'PF008', null, 'last owner cannot be removed');
select throws_ok($$select change_member('{{F2}}', '{{O2}}', 'worker', 'active')$$, '42501', null, 'owner has no power over another farm');
select throws_ok($$insert into audit_log (action, table_name) values ('x', 'y')$$, '42501', null, 'O-7 audit log takes no inserts');
select throws_ok($$update audit_log set action = 'x'$$, '42501', null, 'O-7 audit log takes no updates');
select throws_ok($$delete from bird_movements$$, '42501', null, 'O-6 app roles cannot delete');
select throws_ok($$update bird_movements set quantity = 1$$, '42501', null, 'app roles cannot rewrite a movement');
select lives_ok($$update farms set name = 'Renamed' where id = '{{F1}}'$$, 'owner edits the farm');

-- Manager -----------------------------------------------------------------------------------------
select pg_temp.act('{{M}}');
select is((select count(*)::int from houses), 4, 'manager sees every house');
select lives_ok($$insert into houses (id, farm_id, name, type, capacity) values ('{{H5}}', '{{F1}}', 'House 5', 'laying', 100)$$, 'M-2 manager adds a house');
select lives_ok($$insert into batches (id, farm_id, code, breed_id, source, arrival_type, hatch_date, arrival_date, opening_count)
  values ('{{B5}}', '{{F1}}', 'B5', '{{BREED1}}', 'Hatchery', 'day_old', current_date, current_date, 120)$$, 'M-2 manager opens a batch');
select throws_ok($$select pg_temp.move('{{B5}}', '{{H5}}', 'placed', 50)$$, 'PF003', null, 'birds need a placement first');
select lives_ok($$insert into batch_placements (id, farm_id, batch_id, house_id, start_date) values ('{{P5}}', '{{F1}}', '{{B5}}', '{{H5}}', current_date)$$, 'M-2 manager places the batch');
select throws_ok($$insert into batch_placements (id, farm_id, batch_id, house_id, start_date) values (gen_random_uuid(), '{{F1}}', '{{B5}}', '{{H1}}', current_date)$$, '23505', null, 'a house holds one batch at a time');
select throws_ok($$select pg_temp.move('{{B5}}', '{{H5}}', 'placed', 120)$$, 'PF004', null, 'M-3 over capacity without a reason');
select lives_ok($$select pg_temp.move('{{B5}}', '{{H5}}', 'placed', 120, p_reason => 'Two days only', p_id => '{{MOVER}}')$$, 'M-3 over capacity with a reason');
select is((select review_flags from bird_movements where id = '{{MOVER}}'), array['over_capacity'], 'M-3 and it is flagged');
select is((select status from houses where id = '{{H5}}'), 'occupied', 'the house becomes occupied');
select throws_ok($$select pg_temp.move('{{B5}}', '{{H5}}', 'transfer', 10)$$, '23514', null, 'half a transfer is refused');
select throws_ok($$select pg_temp.move('{{B5}}', '{{H5}}', 'died', -1)$$, '23514', null, 'negative quantities are refused');
select throws_ok($$select pg_temp.move('{{B5}}', '{{H5}}', 'adjusted_down', 1)$$, '23514', null, 'an adjustment needs a reason');
select throws_ok($$insert into batches (id, farm_id, code, breed_id, source, arrival_type, hatch_date, arrival_date, opening_count)
  values (gen_random_uuid(), '{{F1}}', 'B6', '{{BREED2}}', 'x', 'day_old', current_date, current_date, 1)$$, '23503', null, 'a batch cannot use a breed of another farm');
select throws_ok($$update batches set status = 'closed', closed_date = current_date where id = '{{B1}}'$$, '42501', null, 'M-4 closing is not a plain write');
select throws_ok($$update batches set hatch_date = current_date where id = '{{B1}}'$$, '42501', null, 'hatch date is not a plain write');
select lives_ok($$select correct_batch_dates('{{B1}}', current_date - 61, true, 'Supplier called')$$, 'hatch date changes with a reason');
select throws_ok($$select correct_batch_dates('{{B1}}', current_date - 61, true, ' ')$$, '22023', null, 'and not without one');
select lives_ok($$select request_batch_close('{{B1}}', 'End of lay')$$, 'M-5 manager asks to close');
select is((select status from batches where id = '{{B1}}'), 'close_requested', 'M-5 status changes');
select throws_ok($$select decide_approval((select id from approvals where target_id = '{{B1}}'), true)$$, '42501', null, 'M-6 manager cannot approve');
select throws_ok($$select change_member('{{F1}}', '{{W1}}', 'worker', 'removed')$$, '42501', null, 'M-6 manager cannot change members');
select throws_ok($$select invite_member('{{F1}}', 'x@example.test', 'worker')$$, '42501', null, 'manager cannot invite');
select throws_ok($$select pg_temp.move('{{B2}}', '{{H2}}', 'died', 3, p_corrects => '{{MW2}}', p_why => 'Again')$$, '23505', null, 'a record is corrected once');
select lives_ok($$select pg_temp.move('{{B2}}', '{{H2}}', 'died', 3, p_corrects => '{{MFIX}}', p_why => 'Recount')$$, 'M-7 manager corrects an old record');
select is((select live_birds from house_live_counts where batch_id = '{{B2}}'), 797, 'M-7 the live count follows');
select throws_ok($$select pg_temp.move('{{B1}}', '{{H1}}', 'died', 3, p_corrects => '{{MFIX}}', p_why => 'x')$$, 'PF002', null, 'a correction stays in its house');
select ok((select count(*) from audit_log) > 0, 'M-9 manager reads the audit log');
select is((select count(*)::int from audit_log where farm_id <> '{{F1}}'), 0, 'M-9 of this farm only');
select ok((select count(*) from member_contacts('{{F1}}')) = 5, 'manager reads contacts');

select pg_temp.act('{{O}}');
select lives_ok($$select decide_approval((select id from approvals where target_id = '{{B1}}' and status = 'pending'), false, 'Not yet')$$, 'owner rejects');
select is((select status from batches where id = '{{B1}}'), 'open', 'a rejected request reopens the batch');

-- Worker ------------------------------------------------------------------------------------------
select pg_temp.act('{{W1}}');
select results_eq('select id from houses', array['{{H1}}'::uuid], 'worker sees only the assigned house');
select results_eq('select id from batches', array['{{B1}}'::uuid], 'worker sees only the batch in it');
select is((select count(*)::int from bird_movements where house_id <> '{{H1}}' and to_house_id is distinct from '{{H1}}'), 0, 'worker sees no other movements');
select is((select count(*)::int from approvals), 0, 'worker sees no approvals');
select is((select count(*)::int from audit_log), 0, 'worker sees no audit log');
select is((select count(*)::int from house_assignments where user_id <> '{{W1}}'), 0, 'worker sees no other assignments');
select throws_ok($$select phone from profiles$$, '42501', null, 'phone numbers are not readable');
select is((select count(*)::int from member_contacts('{{F1}}') where user_id <> '{{W1}}'), 0, 'worker gets no contacts but their own');
select lives_ok($$select pg_temp.move('{{B1}}', '{{H1}}', 'died', 2, p_id => '{{MOWN}}')$$, 'W-2 worker records deaths');
select is((select review_flags from bird_movements where id = '{{MOWN}}'), '{}'::text[], 'a normal count raises no flag');
select throws_ok($$select pg_temp.move('{{B2}}', '{{H2}}', 'died', 2)$$, '42501', null, 'W-3 not in another house');
select throws_ok($$select pg_temp.move('{{B3}}', '{{H3}}', 'died', 2)$$, '42501', null, 'acceptance 2: not in an H3 batch');
select throws_ok($$select pg_temp.move('{{B1}}', '{{H1}}', 'adjusted_up', 2, p_reason => 'x')$$, '42501', null, 'W-4 no adjustments');
select throws_ok($$select pg_temp.move('{{B1}}', '{{H1}}', 'placed', 2)$$, '42501', null, 'W-4 no placing');
select throws_ok($$select pg_temp.move('{{B1}}', '{{H1}}', 'died', 2, p_by => '{{M}}')$$, '42501', null, 'W-6 not in another name');
select throws_ok($$select pg_temp.move('{{B1}}', '{{H1}}', 'died', 2, now() - interval '10 days')$$, '42501', null, 'W-7 not 10 days old');
select throws_ok($$select pg_temp.move('{{B1}}', '{{H1}}', 'died', 2, now() + interval '1 hour')$$, '42501', null, 'W-7 not in the future');
select lives_ok($$select pg_temp.move('{{B1}}', '{{H1}}', 'died', 1, p_corrects => '{{MOWN}}', p_why => 'Miscounted', p_id => '{{MOWN2}}')$$, 'W-5 worker corrects own record today');
select lives_ok($$select pg_temp.move('{{B1}}', '{{H1}}', 'died', 40, p_id => '{{MHIGH}}')$$, 'W-8 many deaths are saved');
select is((select review_flags from bird_movements where id = '{{MHIGH}}'), array['high_deaths'], 'W-8 and flagged');
select lives_ok($$select pg_temp.move('{{B1}}', '{{H1}}', 'culled', 5000, p_id => '{{MMANY}}')$$, 'more than the live count is saved');
select is((select review_flags from bird_movements where id = '{{MMANY}}'), array['exceeds_live_count'], 'and flagged');
select throws_ok($$insert into houses (id, farm_id, name, type, capacity) values (gen_random_uuid(), '{{F1}}', 'X', 'laying', 1)$$, '42501', null, 'worker adds no house');
select lives_ok($$update batches set code = 'HACK'$$, 'a refused update touches nothing');
select is((select code from batches where id = '{{B1}}'), 'B1', 'and the batch is unchanged');

select pg_temp.act('{{W2}}');
select throws_ok($$select pg_temp.move('{{B2}}', '{{H2}}', 'died', 1, p_corrects => '{{MW2}}', p_why => 'x')$$, '42501', null, 'W-5 not own record of an earlier day');
select lives_ok($$select pg_temp.move('{{B3}}', '{{H3}}', 'died', 1, now() - interval '1 day')$$, 'W-9 a record from before the assignment ended');
select throws_ok($$select pg_temp.move('{{B3}}', '{{H3}}', 'died', 1)$$, '42501', null, 'but not from after it');

select pg_temp.act('{{M}}');
select lives_ok($$select pg_temp.move('{{B1}}', '{{H1}}', 'died', 1, p_id => '{{MDUP}}')$$, 'manager records in the same house');
select ok((select 'possible_duplicate' = any (review_flags) from bird_movements where id = '{{MDUP}}'), 'S-1 and the pair is flagged');
select throws_ok($$select pg_temp.move('{{B1}}', '{{H1}}', 'died', 1, p_corrects => '{{MDUP}}')$$, '23514', null, 'M-8 a correction needs a reason');
select pg_temp.act('{{W1}}');
select throws_ok($$select pg_temp.move('{{B1}}', '{{H1}}', 'died', 0, p_corrects => '{{MDUP}}', p_why => 'x')$$, '42501', null, 'W-5 worker cannot correct the manager');

-- Viewer ------------------------------------------------------------------------------------------
select pg_temp.act('{{V}}');
select ok((select count(*) from houses) >= 4, 'viewer sees every house');
select is((select count(*)::int from house_assignments) + (select count(*)::int from approvals)
  + (select count(*)::int from audit_log) + (select count(*)::int from sync_rejections), 0, 'V-1, V-3 viewer sees no management data');
select throws_ok($$select pg_temp.move('{{B1}}', '{{H1}}', 'died', 1)$$, '42501', null, 'V-2 viewer records nothing');
select throws_ok($$insert into batches (id, farm_id, code, breed_id, source, arrival_type, hatch_date, arrival_date, opening_count)
  values (gen_random_uuid(), '{{F1}}', 'V', '{{BREED1}}', 'x', 'day_old', current_date, current_date, 1)$$, '42501', null, 'V-2 viewer opens nothing');

-- Removed and unrelated people ---------------------------------------------------------------------
select pg_temp.act('{{WX}}');
select is((select count(*)::int from houses) + (select count(*)::int from farms) + (select count(*)::int from bird_movements)
  + (select count(*)::int from farm_members) + (select count(*)::int from house_assignments)
  + (select count(*)::int from sync_rejections), 0, 'W-10 removed worker reads nothing');
select throws_ok($$select pg_temp.move('{{B1}}', '{{H1}}', 'died', 1, now() - interval '1 day')$$, '42501', null, 'W-10 removed worker writes nothing');
select lives_ok($$select report_rejection('{{F1}}', 'bird_movements', gen_random_uuid(), '{}', 'late')$$, 'but their waiting record reaches the manager');
select pg_temp.act('{{O2}}');
select throws_ok($$select report_rejection('{{F1}}', 'bird_movements', gen_random_uuid(), '{}', 'x')$$, '42501', null, 'a stranger cannot report into a farm');
select is((select count(*)::int from bird_movements where farm_id = '{{F1}}'), 0, 'another owner reads nothing');

-- Removing a member, invitations and the service role -----------------------------------------------
select pg_temp.act('{{O}}');
select lives_ok($$select change_member('{{F1}}', '{{W1}}', 'worker', 'removed')$$, 'O-5 owner removes a worker');
select is((select count(*)::int from house_assignments where user_id = '{{W1}}' and is_active), 0, 'O-5 their assignments stop at once');
select lives_ok($$select invite_member('{{F1}}', ' W1-{{RUN}}@example.test ', 'viewer')$$, 'owner invites by email');
select throws_ok($$select invite_member('{{F1}}', 'm-{{RUN}}@example.test', 'viewer')$$, 'PF009', null, 'not someone already in the farm');
select pg_temp.act('{{W2}}');
select is((select count(*)::int from my_invites()), 0, 'an invitation is shown to nobody else');
select throws_ok($$select accept_invite(id) from (select '{{F1}}'::uuid as id) x$$, 'PF010', null, 'an unknown invitation is refused');
select pg_temp.act('{{W1}}');
select is((select role_code from my_invites()), 'viewer', 'the invited person sees it');
select lives_ok($$select accept_invite((select id from my_invites()))$$, 'and accepts');
select is((select count(*)::int from farms where id = '{{F1}}'), 1, 'and is back in the farm');
select is((select count(*)::int from house_assignments where is_active), 0, 'without the old assignments');

select pg_temp.admin();
set local role service_role;
select throws_ok($$delete from bird_movements$$, '42501', null, 'O-6 not even the service role deletes');
select throws_ok($$update bird_movements set quantity = 1$$, 'PF001', null, 'or rewrites a movement');
select pg_temp.admin();
select throws_ok($$delete from houses$$, 'PF001', null, 'the delete block also stops the table owner');
set local role anon;
select throws_ok($$select * from farms$$, '42501', null, 'signed-out visitors read nothing');
select throws_ok($$select create_farm('x')$$, '42501', null, 'or create a farm');
reset role;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a1', 'rw-{{RUN}}@example.test', '{"full_name":"Rw","language":"rw"}'),
  ('00000000-0000-4000-8000-0000000000a2', 'xx-{{RUN}}@example.test', '{"full_name":"Xx","language":"xx"}'),
  ('00000000-0000-4000-8000-0000000000a3', 'no-{{RUN}}@example.test', '{"full_name":"No"}');
select results_eq($$select language from profiles where id::text like '00000000-0000-4000-8000-0000000000a%' order by id$$, $$values ('rw'), ('en'), ('en')$$,
  'a new person starts in the language of the sign-up page, or in English');
select * from finish();
