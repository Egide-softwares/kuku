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
-- What Auth is told when somebody signs up.
create function pg_temp.sign_up(p_email text) returns text language sql as $$
  select coalesce(app.before_user_created(jsonb_build_object('user', jsonb_build_object('email', p_email))) #>> '{error,message}', 'ok')
$$;
grant execute on all functions in schema pg_temp to public;

-- Closed ------------------------------------------------------------------------------------------
select app.set_sign_up('false', ' Boss-{{RUN}}@Example.test ,, two-{{RUN}}@example.test');
select is(public.sign_up_open(), false, 'sign-up is closed');
select alike(pg_temp.sign_up('stranger-{{RUN}}@example.test'), 'PF030%', 'a stranger gets no account');
select is(pg_temp.sign_up('BOSS-{{RUN}}@example.test'), 'ok', 'an address on the list does');
select alike(pg_temp.sign_up(null), 'PF030%', 'nor does an account without an address');

select pg_temp.act('{{O}}');
select is(may_create_farm(), true, 'an owner may add a farm');
select lives_ok($$select create_farm('Second farm {{RUN}}')$$, 'and does');
select is((select count(*)::int from farms), 2, 'and then has two');
select is((select count(*)::int from houses h join farms f on f.id = h.farm_id where f.name = 'Second farm {{RUN}}'), 0, 'the new one is empty');
select pg_temp.act('{{M}}');
select is(may_create_farm(), false, 'a manager may not');
select throws_ok($$select create_farm('x')$$, 'PF029', null, 'and is refused');
select is((select count(*)::int from farms), 1, 'and does not see the second farm of the owner');
select pg_temp.act('{{W1}}');
select throws_ok($$select create_farm('x')$$, 'PF029', null, 'so is a worker');
select throws_ok($$select app.set_sign_up('true', '')$$, '42501', null, 'nobody opens sign-up from the app');
select throws_ok($$select * from app.sign_up$$, '42501', null, 'or reads the list');
select throws_ok($$select app.before_user_created('{}')$$, '42501', null, 'or asks in the place of Auth');

-- An owner with two-step login must have used it.
select pg_temp.admin();
insert into auth.mfa_factors (id, user_id, friendly_name, factor_type, status, created_at, updated_at, secret) values ('{{FAC}}', '{{O}}', 'Phone', 'totp', 'verified', now(), now(), 'X');
select is((select two_step from farm_members where user_id = '{{O}}' and farm_id = '{{F1}}'), true, 'two-step login is on');
select pg_temp.act('{{O}}');
select is(may_create_farm(), false, 'an owner who skipped the second step may not');
select pg_temp.admin();
delete from auth.mfa_factors where id = '{{FAC}}';

-- Invitations -------------------------------------------------------------------------------------
select pg_temp.act('{{O}}');
select invite_member('{{F1}}', 'nina-{{RUN}}@example.test', 'worker');
select invite_member('{{F1}}', 'late-{{RUN}}@example.test', 'worker');
select pg_temp.admin();
update farm_invites set expires_at = now() where email = 'late-{{RUN}}@example.test';
select is(pg_temp.sign_up('Nina-{{RUN}}@example.test'), 'ok', 'an invited person gets an account');
select alike(pg_temp.sign_up('late-{{RUN}}@example.test'), 'PF030%', 'not when the invitation is too old');
create temp table link as select id, email from farm_invites where farm_id = '{{F1}}' and status = 'pending';
grant select on link to public;
set local role anon;
select is((select farm_name || role_code || email || has_account from invite_details((select id from link where email like 'nina%'))), 'Test farm {{RUN}}workernina-{{RUN}}@example.testfalse', 'the link shows the farm before sign-in');
select is((select count(*)::int from invite_details((select id from link where email like 'late%'))), 0, 'an old link shows nothing');
select throws_ok($$select may_create_farm()$$, '42501', null, 'signed-out visitors ask nothing else');
select pg_temp.admin();

insert into auth.users (id, email, raw_user_meta_data)
select x.id, x.email, jsonb_build_object('invite', (select id from link where link.email like 'nina%'))
from (values ('00000000-0000-4000-8000-0000000000b1'::uuid, 'nina-{{RUN}}@example.test'), ('00000000-0000-4000-8000-0000000000b2', 'thief-{{RUN}}@example.test')) x (id, email);
select is((select count(*)::int from farm_members where user_id::text like '00000000-0000-4000-8000-0000000000b%'), 0, 'nobody is in before the address is confirmed');
update auth.users set email_confirmed_at = now() where id = '00000000-0000-4000-8000-0000000000b2';
select is((select count(*)::int from farm_members where user_id = '00000000-0000-4000-8000-0000000000b2'), 0, 'the link of another person does not let anybody in');
update auth.users set email_confirmed_at = now() where id = '00000000-0000-4000-8000-0000000000b1';
select is((select role_code || status from farm_members where user_id = '00000000-0000-4000-8000-0000000000b1'), 'workeractive', 'with a confirmed address they are in');
select is((select status from farm_invites where id = (select id from link where email like 'nina%')), 'accepted', 'and the link is used up');
select is((select user_id from audit_log where action = 'accept_invite' and farm_id = '{{F1}}' order by at desc limit 1), '00000000-0000-4000-8000-0000000000b1', 'and the change log names them');
select pg_temp.act('{{W2}}');
select is((select count(*)::int from my_invites()), 0, 'others see no invitation');

-- Somebody who has a farm joins another one.
select pg_temp.act('{{O}}');
select invite_member('{{F1}}', 'o2-{{RUN}}@example.test', 'viewer');
select pg_temp.act('{{O2}}');
select lives_ok($$select accept_invite((select id from my_invites()))$$, 'the owner of another farm joins this one');
select is((select count(*)::int from farms), 2, 'and sees both');
select is(app.has_perm('{{F1}}', 'users.manage'), false, 'but is only a viewer here');

-- Open --------------------------------------------------------------------------------------------
select pg_temp.admin();
select app.set_sign_up('True', '');
select is(public.sign_up_open(), true, 'sign-up is open');
select is(pg_temp.sign_up('stranger-{{RUN}}@example.test'), 'ok', 'a stranger gets an account');
select pg_temp.act('00000000-0000-4000-8000-0000000000b2');
select lives_ok($$select create_farm('Own farm')$$, 'and starts a farm');
select pg_temp.admin();
select app.set_sign_up('', null);
select is(public.sign_up_open(), false, 'an empty setting means closed');
select * from finish();
