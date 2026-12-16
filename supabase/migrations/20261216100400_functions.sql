-- Actions that need internet. Each checks its permission, makes the change and writes an audit row
-- naming itself, all in one transaction.

create function app.require(p_farm uuid, p_perm text) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.has_perm(p_farm, p_perm) then
    raise exception 'You do not have permission to do this' using errcode = '42501';
  end if;
end $$;

create function public.create_farm(p_name text, p_location text default null, p_time_zone text default 'Africa/Kigali')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_farm uuid;
begin
  if v_user is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if not exists (select 1 from pg_catalog.pg_timezone_names where name = p_time_zone) then
    raise exception 'Unknown time zone' using errcode = '22023';
  end if;
  insert into public.farms (name, location, time_zone, created_by)
  values (trim(p_name), nullif(trim(p_location), ''), p_time_zone, v_user) returning id into v_farm;
  insert into public.farm_members (farm_id, user_id, role_code, created_by) values (v_farm, v_user, 'owner', v_user);
  insert into public.breeds (id, farm_id, name, guide_version, created_by)
  values (gen_random_uuid(), v_farm, 'ISA Brown', 'Cage production guide', v_user);
  perform app.log(v_farm, 'create_farm', 'farms', v_farm, jsonb_build_object('name', p_name));
  return v_farm;
end $$;

create function public.invite_member(p_farm uuid, p_email text, p_role text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_email text := lower(trim(p_email));
  v_id uuid;
begin
  perform app.require(p_farm, 'users.manage');
  if exists (select 1 from public.farm_members m join auth.users u on u.id = m.user_id
             where m.farm_id = p_farm and m.status = 'active' and lower(u.email) = v_email) then
    raise exception 'This person is already in the farm' using errcode = 'PF009';
  end if;
  update public.farm_invites set status = 'cancelled', decided_at = now()
  where farm_id = p_farm and email = v_email and status = 'pending';
  insert into public.farm_invites (farm_id, email, role_code, created_by)
  values (p_farm, v_email, p_role, auth.uid()) returning id into v_id;
  perform app.log(p_farm, 'invite_member', 'farm_invites', v_id, jsonb_build_object('role', p_role));
  return v_id;
end $$;

create function public.cancel_invite(p_invite uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_farm uuid := (select farm_id from public.farm_invites where id = p_invite);
begin
  perform app.require(v_farm, 'users.manage');
  update public.farm_invites set status = 'cancelled', decided_at = now() where id = p_invite and status = 'pending';
end $$;

-- Invitations for the signed-in person, matched by their confirmed email.
create function public.my_invites() returns table (id uuid, farm_name text, role_code text)
language sql stable security definer set search_path = '' as $$
  select i.id, f.name, i.role_code
  from public.farm_invites i
  join public.farms f on f.id = i.farm_id
  join auth.users u on u.id = auth.uid() and lower(u.email) = i.email and u.email_confirmed_at is not null
  where i.status = 'pending'
$$;

create function public.accept_invite(p_invite uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v public.farm_invites;
begin
  select i.* into v from public.farm_invites i
  join auth.users u on u.id = auth.uid() and lower(u.email) = i.email and u.email_confirmed_at is not null
  where i.id = p_invite and i.status = 'pending' for update of i;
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

-- Changes a role, or removes a member. Their sessions are left alone on purpose: the phone must be able
-- to connect once more to learn that it should wipe itself. Every stream and policy already refuses them.
create function public.change_member(p_farm uuid, p_user uuid, p_role text, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.require(p_farm, 'users.manage');
  update public.farm_members set role_code = p_role, status = p_status where farm_id = p_farm and user_id = p_user;
  if not found then
    raise exception 'This person is not in the farm' using errcode = 'PF011';
  end if;
  if p_status = 'removed' then
    update public.house_assignments set end_date = greatest(start_date, app.farm_date(p_farm))
    where farm_id = p_farm and user_id = p_user and (end_date is null or end_date > app.farm_date(p_farm));
  end if;
  perform app.log(p_farm, 'change_member', 'farm_members', p_user, jsonb_build_object('role', p_role, 'status', p_status));
end $$;

create function public.member_contacts(p_farm uuid) returns table (user_id uuid, email text, phone text)
language sql stable security definer set search_path = '' as $$
  select m.user_id, u.email::text, p.phone
  from public.farm_members m
  join public.profiles p on p.id = m.user_id
  join auth.users u on u.id = m.user_id
  where m.farm_id = p_farm and m.status = 'active'
    and (app.has_perm(p_farm, 'house.manage') or m.user_id = auth.uid() and app.is_member(p_farm))
$$;

create function public.request_batch_close(p_batch uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v public.batches;
  v_id uuid := gen_random_uuid();
begin
  select * into v from public.batches where id = p_batch for update;
  perform app.require(v.farm_id, 'batch.close.request');
  if v.status <> 'open' then
    raise exception 'This batch is not open' using errcode = 'PF005';
  end if;
  if coalesce(length(trim(p_reason)), 0) = 0 then
    raise exception 'Give a reason' using errcode = '22023';
  end if;
  update public.batches set status = 'close_requested' where id = p_batch;
  insert into public.approvals (id, farm_id, action_type, target_table, target_id, reason, requested_by)
  values (v_id, v.farm_id, 'batch.close', 'batches', p_batch, trim(p_reason), auth.uid());
  perform app.log(v.farm_id, 'request_batch_close', 'batches', p_batch, jsonb_build_object('reason', p_reason));
  return v_id;
end $$;

create function public.decide_approval(p_approval uuid, p_approve boolean, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v public.approvals;
  v_today date;
begin
  select * into v from public.approvals where id = p_approval for update;
  perform app.require(v.farm_id, 'approval.decide');
  if v.status <> 'pending' then
    raise exception 'This request was already decided' using errcode = 'PF012';
  end if;
  if v.action_type <> 'batch.close' then
    raise exception 'This kind of approval arrives in a later stage' using errcode = 'PF013';
  end if;
  v_today := app.farm_date(v.farm_id);
  if p_approve then
    update public.batch_placements set end_date = greatest(start_date, v_today)
    where batch_id = v.target_id and end_date is null;
    update public.batches set status = 'closed', closed_date = v_today where id = v.target_id;
  else
    update public.batches set status = 'open' where id = v.target_id;
  end if;
  update public.approvals
  set status = case when p_approve then 'approved' else 'rejected' end,
      decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(p_note), '')
  where id = p_approval;
  perform app.log(v.farm_id, 'decide_approval', 'approvals', p_approval, jsonb_build_object('approve', p_approve));
end $$;

create function public.correct_batch_dates(p_batch uuid, p_hatch_date date, p_estimated boolean, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_farm uuid := (select farm_id from public.batches where id = p_batch);
begin
  perform app.require(v_farm, 'house.manage');
  if coalesce(length(trim(p_reason)), 0) = 0 then
    raise exception 'Give a reason' using errcode = '22023';
  end if;
  perform set_config('app.batch_dates', 'on', true);
  update public.batches set hatch_date = p_hatch_date, hatch_date_estimated = p_estimated where id = p_batch;
  perform set_config('app.batch_dates', '', true);
  perform app.log(v_farm, 'correct_batch_dates', 'batches', p_batch,
    jsonb_build_object('hatch_date', p_hatch_date, 'estimated', p_estimated, 'reason', p_reason));
end $$;

-- Keeps a record the server refused. A removed member may still report, so that what was waiting on
-- their phone reaches the manager before the phone wipes itself.
create function public.report_rejection(p_farm uuid, p_table text, p_record uuid, p_payload jsonb, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.farm_members where farm_id = p_farm and user_id = auth.uid()) then
    raise exception 'You are not in this farm' using errcode = '42501';
  end if;
  if length(p_payload::text) > 20000 then
    raise exception 'The record is too large' using errcode = '22001';
  end if;
  insert into public.sync_rejections (farm_id, user_id, table_name, record_id, payload, error)
  values (p_farm, auth.uid(), left(p_table, 60), p_record, p_payload, left(p_error, 500))
  on conflict do nothing;
end $$;

revoke execute on all functions in schema public from public, anon;
revoke execute on function app.require(uuid, text) from public;
grant execute on function
  public.create_farm(text, text, text), public.invite_member(uuid, text, text), public.cancel_invite(uuid),
  public.my_invites(), public.accept_invite(uuid), public.change_member(uuid, uuid, text, text),
  public.member_contacts(uuid), public.request_batch_close(uuid, text),
  public.decide_approval(uuid, boolean, text), public.correct_batch_dates(uuid, date, boolean, text),
  public.report_rejection(uuid, text, uuid, jsonb, text)
  to authenticated;
