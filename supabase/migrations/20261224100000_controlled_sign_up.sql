-- Who may create an account and start a farm. An account needs an invitation, an address on the list of farm
-- owners, or an installation that is open to everybody. `docker compose up migrate` writes the settings from .env.

create table app.sign_up (
  only_row        boolean primary key default true check (only_row),
  allow_new_farms boolean not null default false,
  farm_owners     text[] not null default '{}'
);
insert into app.sign_up default values;
-- The table stays private: the app reads it through the functions below.
revoke all on app.sign_up from public, anon, authenticated;

-- Takes the values as they stand in .env: true or false, and addresses with commas between them.
create function app.set_sign_up(p_allow_new_farms text, p_farm_owners text) returns void
language sql set search_path = '' as $$
  update app.sign_up set
    allow_new_farms = lower(trim(coalesce(p_allow_new_farms, ''))) in ('true', 'yes', 'on', '1'),
    farm_owners = array(select distinct lower(trim(x)) from unnest(string_to_array(coalesce(p_farm_owners, ''), ',')) x where trim(x) <> '')
$$;
revoke execute on function app.set_sign_up(text, text) from public;

alter table public.farm_invites add column expires_at timestamptz not null default now() + interval '14 days';

create function app.may_start(p_email text) returns boolean language sql stable security definer set search_path = '' as $$
  select allow_new_farms or lower(trim(p_email)) = any (farm_owners) from app.sign_up
$$;
revoke execute on function app.may_start(text) from public;

-- Auth asks this before it creates an account. See GOTRUE_HOOK_BEFORE_USER_CREATED in docker-compose.yml.
create function app.before_user_created(event jsonb) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_email text := lower(trim(event -> 'user' ->> 'email'));
begin
  if app.may_start(v_email) or exists (
    select 1 from public.farm_invites where email = v_email and status = 'pending' and expires_at > now()) then
    return '{}';
  end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'PF030: An account needs an invitation'));
end $$;
revoke execute on function app.before_user_created(jsonb) from public;
grant usage on schema app to supabase_auth_admin;
grant execute on function app.before_user_created(jsonb) to supabase_auth_admin;

-- For the sign-in page, before anybody is known.
create function public.sign_up_open() returns boolean language sql stable security definer set search_path = '' as $$
  select allow_new_farms from app.sign_up
$$;

-- An owner may add farms also when new ones are closed. A worker or manager may not.
create function public.may_create_farm() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null and app.may_start(u.email))
      or exists (select 1 from public.farm_members m
                 where m.user_id = auth.uid() and m.role_code = 'owner' and app.has_perm(m.farm_id, 'users.manage'))
$$;

create or replace function public.create_farm(p_name text, p_location text default null, p_time_zone text default 'Africa/Kigali')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_farm uuid;
  v_breed uuid := gen_random_uuid();
begin
  if v_user is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if not public.may_create_farm() then
    raise exception 'New farms are closed here' using errcode = 'PF029';
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_time_zone) then
    raise exception 'Unknown time zone' using errcode = '22023';
  end if;
  insert into public.farms (name, location, time_zone, created_by)
  values (trim(p_name), nullif(trim(p_location), ''), p_time_zone, v_user) returning id into v_farm;
  insert into public.farm_members (farm_id, user_id, role_code, created_by) values (v_farm, v_user, 'owner', v_user);
  insert into public.breeds (id, farm_id, name, guide_version, created_by)
  values (v_breed, v_farm, 'ISA Brown', 'Cage production guide', v_user);
  perform app.seed_isa_brown(v_farm, v_breed, v_user);
  perform app.log(v_farm, 'create_farm', 'farms', v_farm, jsonb_build_object('name', p_name));
  return v_farm;
end $$;

-- Invitations --------------------------------------------------------------------------------------

create or replace function public.my_invites() returns table (id uuid, farm_name text, role_code text)
language sql stable security definer set search_path = '' as $$
  select i.id, f.name, i.role_code
  from public.farm_invites i
  join public.farms f on f.id = i.farm_id
  join auth.users u on u.id = auth.uid() and lower(u.email) = i.email and u.email_confirmed_at is not null
  where i.status = 'pending' and i.expires_at > now()
$$;

-- What the link shows before sign-in. Only somebody the owner gave the link to knows the id.
create function public.invite_details(p_invite uuid) returns table (farm_name text, role_code text, email text, has_account boolean)
language sql stable security definer set search_path = '' as $$
  select f.name, i.role_code, i.email, exists (select 1 from auth.users u where lower(u.email) = i.email and u.email_confirmed_at is not null)
  from public.farm_invites i join public.farms f on f.id = i.farm_id
  where i.id = p_invite and i.status = 'pending' and i.expires_at > now()
$$;

create or replace function public.accept_invite(p_invite uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v public.farm_invites;
begin
  select i.* into v from public.farm_invites i
  join auth.users u on u.id = auth.uid() and lower(u.email) = i.email and u.email_confirmed_at is not null
  where i.id = p_invite and i.status = 'pending' and i.expires_at > now() for update of i;
  if v.id is null then
    raise exception 'This invitation is no longer open' using errcode = 'PF010';
  end if;
  insert into public.farm_members (farm_id, user_id, role_code, created_by)
  values (v.farm_id, auth.uid(), v.role_code, auth.uid())
  on conflict (farm_id, user_id) do update set role_code = excluded.role_code, status = 'active';
  update public.farm_invites set status = 'accepted', decided_at = now() where id = v.id;
  perform app.log(v.farm_id, 'accept_invite', 'farm_invites', v.id, jsonb_build_object('role', v.role_code));
  return v.farm_id;
end $$;

-- Somebody who signed up from the link already said yes to this farm. They join once their address is confirmed.
create function app.join_invited() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_claims text := current_setting('request.jwt.claims', true);
begin
  begin
    perform set_config('request.jwt.claims', jsonb_build_object('sub', new.id, 'role', 'authenticated')::text, true);
    perform public.accept_invite((new.raw_user_meta_data ->> 'invite')::uuid);
  exception when others then
    null; -- cancelled meanwhile, or not for this address: the account is still theirs
  end;
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  return new;
end $$;
create trigger join_invited after update of email_confirmed_at on auth.users for each row
  when (old.email_confirmed_at is null and new.email_confirmed_at is not null and new.raw_user_meta_data ? 'invite')
  execute function app.join_invited();

revoke execute on function public.sign_up_open(), public.may_create_farm(), public.invite_details(uuid), app.join_invited() from public, anon, authenticated;
grant execute on function public.sign_up_open(), public.invite_details(uuid) to anon, authenticated;
grant execute on function public.may_create_farm() to authenticated;

-- Messages of somebody with several farms say which one, and open it.
create or replace function public.claim_pushes() returns table (id uuid, endpoint text, p256dh text, auth text, payload jsonb)
language sql security definer set search_path = '' as $$
  with due as (
    select n.id from public.notifications n
    where n.sent_at is null and n.closed_at is null and n.read_at is null and n.tries < 4
      and n.send_after <= now() and n.send_after > now() - interval '6 hours'
      and exists (select 1 from public.push_subscriptions s where s.user_id = n.user_id)
      and exists (select 1 from public.farm_members m where m.farm_id = n.farm_id and m.user_id = n.user_id and m.status = 'active')
    order by n.send_after limit 100 for update skip locked),
  taken as (
    update public.notifications n set tries = n.tries + 1, send_after = now() + interval '1 minute' from due where n.id = due.id returning n.*)
  select t.id, s.endpoint, s.p256dh, s.auth,
         jsonb_build_object('id', t.id, 'kind', t.kind, 'metric', t.metric, 'params', t.params, 'language', p.language, 'farm_id', t.farm_id,
           'farm', case when (select count(*) from public.farm_members m where m.user_id = t.user_id and m.status = 'active') > 1 then f.name end)
  from taken t join public.push_subscriptions s on s.user_id = t.user_id join public.profiles p on p.id = t.user_id join public.farms f on f.id = t.farm_id
$$;
