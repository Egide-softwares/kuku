-- Helper functions. They are SECURITY DEFINER so policies do not recurse into each other's RLS.

create function app.has_perm(p_farm uuid, p_perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.farm_members m
    join public.role_permissions rp on rp.role_code = m.role_code
    where m.farm_id = p_farm and m.user_id = (select auth.uid())
      and m.status = 'active' and rp.permission_code = p_perm)
$$;

create function app.is_member(p_farm uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.farm_members
                 where farm_id = p_farm and user_id = (select auth.uid()) and status = 'active')
$$;

create function app.farm_date(p_farm uuid, p_at timestamptz default now()) returns date
language sql stable security definer set search_path = '' as $$
  select (p_at at time zone f.time_zone)::date from public.farms f where f.id = p_farm
$$;

-- What the user may see now. Reads is_active, the same field the sync streams read.
create function app.assigned_now(p_farm uuid, p_house uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_member(p_farm) and exists (
    select 1 from public.house_assignments a
    where a.farm_id = p_farm and a.house_id = p_house
      and a.user_id = (select auth.uid()) and a.is_active)
$$;

-- What the user may record. Uses the record's own date, so offline entries still upload after an
-- assignment has ended.
create function app.assigned_on(p_farm uuid, p_house uuid, p_on date) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_member(p_farm) and exists (
    select 1 from public.house_assignments a
    where a.farm_id = p_farm and a.house_id = p_house and a.user_id = (select auth.uid())
      and a.start_date <= p_on and (a.end_date is null or a.end_date >= p_on))
$$;

create function app.can_see_house(p_farm uuid, p_house uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_perm(p_farm, 'house.all') or app.assigned_now(p_farm, p_house)
$$;

create function app.can_see_batch(p_farm uuid, p_batch uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_perm(p_farm, 'house.all') or exists (
    select 1 from public.batch_placements p
    where p.farm_id = p_farm and p.batch_id = p_batch and p.end_date is null
      and app.assigned_now(p_farm, p.house_id))
$$;

-- Device time is trusted within a window: not in the future, at most 7 days old. Guess: 7 days.
create function app.plausible_time(p_at timestamptz) returns boolean
language sql stable set search_path = '' as $$
  select p_at <= now() + interval '10 minutes' and p_at >= now() - interval '7 days'
$$;

-- Farm thresholds with their defaults. Every default is a guess to tune after the first batch.
-- src/domain/settings.ts holds the same defaults for the device.
create function app.setting(p_farm uuid, p_key text) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select (f.settings ->> p_key)::numeric from public.farms f where f.id = p_farm),
    case p_key
      when 'high_death_pct' then 0.5
      when 'high_death_multiplier' then 2
      when 'high_death_min' then 3
      when 'history_days' then 14
    end)
$$;

create function app.log(p_farm uuid, p_action text, p_table text, p_record uuid, p_new jsonb) returns void
language sql security definer set search_path = '' as $$
  insert into public.audit_log (farm_id, user_id, action, table_name, record_id, new_value)
  values (p_farm, auth.uid(), p_action, p_table, p_record, p_new)
$$;

-- What one movement adds to a house. src/domain/live-count.ts is the same rule on the device.
create function app.movement_delta(p_type text, p_quantity integer, p_is_destination boolean) returns integer
language sql immutable set search_path = '' as $$
  select case
    when p_is_destination then p_quantity
    when p_type in ('placed', 'adjusted_up') then p_quantity
    else -p_quantity end
$$;

create function app.house_live(p_house uuid, p_batch uuid default null) returns integer
language sql stable security definer set search_path = '' as $$
  -- Without a batch: every batch still running in the house. Birds left in a closed batch do not count.
  select coalesce(sum(c.live_birds), 0)::int
  from public.house_live_counts c join public.batches b on b.id = c.batch_id
  where c.house_id = p_house and case when p_batch is null then b.status <> 'closed' else c.batch_id = p_batch end
$$;

-- Triggers every table gets. Names carry numbers because Postgres fires them in name order. --------

create function app.stamp() returns trigger language plpgsql set search_path = '' as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is not null then
    if new.created_by is distinct from v_user then
      raise exception 'created_by must be the signed-in user' using errcode = '42501';
    end if;
    new.created_at := now();
  end if;
  return new;
end $$;

create function app.block_delete() returns trigger language plpgsql set search_path = '' as $$
begin
  raise exception 'Records cannot be deleted. Add a correction instead.' using errcode = 'PF001';
end $$;

create function app.audit() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_new jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  v_upkeep text[] := array['is_recent', 'is_active', 'sees_all_houses', 'manages_houses'];
begin
  -- Fields the server keeps up to date by itself are not worth an audit row.
  if tg_op = 'UPDATE' and v_new - v_upkeep = v_old - v_upkeep then
    return null;
  end if;
  insert into public.audit_log (farm_id, user_id, action, table_name, record_id, old_value, new_value)
  values (
    case when tg_table_name = 'farms' then (v_new ->> 'id')::uuid else (v_new ->> 'farm_id')::uuid end,
    auth.uid(), lower(tg_op), tg_table_name, (v_new ->> 'id')::uuid, v_old, v_new);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['farms', 'farm_members', 'farm_invites', 'houses', 'house_assignments', 'breeds',
                           'batches', 'batch_placements', 'bird_movements'] loop
    execute format('create trigger t10_stamp before insert on public.%I for each row execute function app.stamp()', t);
  end loop;
  foreach t in array array['farms', 'profiles', 'farm_members', 'farm_invites', 'houses', 'house_assignments',
                           'breeds', 'batches', 'batch_placements', 'bird_movements', 'approvals',
                           'sync_rejections'] loop
    execute format('create trigger t90_audit after insert or update on public.%I for each row execute function app.audit()', t);
    execute format('create trigger t00_no_delete before delete on public.%I for each row execute function app.block_delete()', t);
  end loop;
end $$;

-- The audit log and bird movements are never rewritten, not even by the service role.
create function app.block_update() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_table_name = 'bird_movements' and to_jsonb(new) - 'is_recent' = to_jsonb(old) - 'is_recent' then
    return new;
  end if;
  raise exception 'This record cannot be changed. Add a correction instead.' using errcode = 'PF001';
end $$;
create trigger t00_no_update before update on public.bird_movements for each row execute function app.block_update();
create trigger t00_no_update before update or delete on public.audit_log for each row execute function app.block_update();

-- Bird movements ----------------------------------------------------------------------------------

create function app.check_movement() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_old public.bird_movements;
  v_target uuid;
  v_capacity integer;
  v_after integer;
begin
  -- Two phones often upload for the same house at the same moment. Taking turns lets each record see the
  -- one before it, or neither would be flagged. Locked in a fixed order, so transfers cannot deadlock.
  perform pg_advisory_xact_lock(hashtextextended(h::text, 0))
  from (select unnest(array[new.house_id, new.to_house_id]) as h order by 1) x where h is not null;

  -- Server-owned fields: whatever the device sent is replaced.
  new.review_flags := '{}';
  if v_user is not null then
    new.received_at := now();
    new.is_recent := true;
  end if;
  new.event_at := new.recorded_at;

  if new.corrects_id is not null then
    select * into v_old from public.bird_movements where id = new.corrects_id;
    if v_old.id is null or (v_old.farm_id, v_old.batch_id, v_old.house_id, v_old.type)
         is distinct from (new.farm_id, new.batch_id, new.house_id, new.type)
       or v_old.to_house_id is distinct from new.to_house_id then
      raise exception 'A correction must keep the batch, house and type of the original record' using errcode = 'PF002';
    end if;
    new.event_at := v_old.event_at;
    if v_user is not null and not app.has_perm(new.farm_id, 'record.correct.any')
       and not (app.has_perm(new.farm_id, 'record.correct.own_same_day')
                and v_old.created_by = v_user
                and app.farm_date(new.farm_id, v_old.event_at) = app.farm_date(new.farm_id, new.recorded_at)) then
      raise exception 'You can correct only your own records, on the same day' using errcode = '42501';
    end if;
  end if;

  -- The batch must have been placed in each house it moves through. Dates are not checked, because a
  -- phone may still hold records from before the batch moved on.
  if not exists (select 1 from public.batch_placements p where p.batch_id = new.batch_id and p.house_id = new.house_id)
     or (new.to_house_id is not null and not exists (
       select 1 from public.batch_placements p where p.batch_id = new.batch_id and p.house_id = new.to_house_id)) then
    raise exception 'This batch is not placed in that house' using errcode = 'PF003';
  end if;

  -- Capacity: birds coming in must fit, unless a manager gives a reason.
  if new.type in ('placed', 'adjusted_up') or (new.type = 'transfer' and new.to_house_id is not null) then
    v_target := coalesce(new.to_house_id, new.house_id);
    select capacity into v_capacity from public.houses where id = v_target;
    v_after := app.house_live(v_target) + new.quantity - coalesce(v_old.quantity, 0);
    if v_after > v_capacity and new.quantity > coalesce(v_old.quantity, 0) then
      if coalesce(length(trim(new.reason)), 0) = 0 then
        raise exception 'This would put % birds in a house for %. Give a reason to go over capacity.', v_after, v_capacity
          using errcode = 'PF004';
      end if;
      new.review_flags := array_append(new.review_flags, 'over_capacity');
    end if;
  end if;
  return new;
end $$;

-- Flags never block a record. They ask the manager to look at it.
create function app.flag_movement() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_day date := app.farm_date(new.farm_id, new.event_at);
  v_zone text := (select time_zone from public.farms where id = new.farm_id);
  v_start timestamptz := v_day::timestamp at time zone v_zone;
  v_end timestamptz := (v_day + 1)::timestamp at time zone v_zone;
  v_replaced integer := coalesce((select quantity from public.bird_movements where id = new.corrects_id), 0);
  v_live integer;
  v_today integer;
  v_average numeric;
begin
  if new.type in ('transfer', 'died', 'culled', 'removed', 'adjusted_down') then
    v_live := app.house_live(new.house_id, new.batch_id) + v_replaced;
    if new.quantity > v_live then
      new.review_flags := array_append(new.review_flags, 'exceeds_live_count');
    end if;
  end if;

  if new.type = 'died' then
    select coalesce(sum(quantity), 0) - v_replaced + new.quantity into v_today
    from public.bird_movements_effective
    where house_id = new.house_id and batch_id = new.batch_id and type = 'died'
      and event_at >= v_start and event_at < v_end;
    select coalesce(sum(quantity), 0) / 7.0 into v_average
    from public.bird_movements_effective
    where house_id = new.house_id and batch_id = new.batch_id and type = 'died'
      and event_at >= v_start - interval '7 days' and event_at < v_start;
    -- v_live + deaths already recorded today = birds alive at the start of the day.
    if new.quantity > 0 and v_today >= app.setting(new.farm_id, 'high_death_min') and (
         v_today > (v_live + v_today - new.quantity) * app.setting(new.farm_id, 'high_death_pct') / 100
         or (v_average > 0 and v_today > v_average * app.setting(new.farm_id, 'high_death_multiplier'))) then
      new.review_flags := array_append(new.review_flags, 'high_deaths');
    end if;
  end if;

  if new.corrects_id is null and new.type in ('died', 'culled') and exists (
    select 1 from public.bird_movements_effective
    where house_id = new.house_id and batch_id = new.batch_id and type = new.type and quantity > 0
      and created_by <> new.created_by and event_at >= v_start and event_at < v_end) then
    new.review_flags := array_append(new.review_flags, 'possible_duplicate');
  end if;

  if exists (select 1 from public.batches where id = new.batch_id and status = 'closed') then
    new.review_flags := array_append(new.review_flags, 'batch_closed');
  end if;
  return new;
end $$;

create trigger t20_check before insert on public.bird_movements for each row execute function app.check_movement();
create trigger t30_flag before insert on public.bird_movements for each row execute function app.flag_movement();

-- Placements keep the house status in step --------------------------------------------------------

create function app.check_placement() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.batches where id = new.batch_id and status = 'closed') then
    raise exception 'This batch is closed' using errcode = 'PF005';
  end if;
  if exists (select 1 from public.houses where id = new.house_id and status = 'out_of_use') then
    raise exception 'This house is out of use' using errcode = 'PF006';
  end if;
  return new;
end $$;
create trigger t20_check before insert on public.batch_placements for each row execute function app.check_placement();

create function app.sync_house_status() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.batch_placements where house_id = new.house_id and end_date is null) then
    update public.houses set status = 'occupied' where id = new.house_id and status <> 'occupied';
  else
    update public.houses set status = 'cleaning' where id = new.house_id and status = 'occupied';
  end if;
  return null;
end $$;
create trigger t80_house_status after insert or update on public.batch_placements
  for each row execute function app.sync_house_status();

-- A batch keeps one breed, arrival type and hatch date; only correct_batch_dates may change them.
create function app.fix_batch_identity() returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.farm_id, new.breed_id, new.arrival_type, new.hatch_date, new.hatch_date_estimated, new.opening_count)
       is distinct from (old.farm_id, old.breed_id, old.arrival_type, old.hatch_date, old.hatch_date_estimated, old.opening_count)
     and coalesce(current_setting('app.batch_dates', true), '') <> 'on' then
    raise exception 'Breed, arrival type, hatch date and opening count are fixed when a batch opens' using errcode = 'PF007';
  end if;
  return new;
end $$;
create trigger t20_identity before update on public.batches for each row execute function app.fix_batch_identity();

-- Members and assignments -------------------------------------------------------------------------

create function app.sync_member_flags() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.sees_all_houses := exists (select 1 from public.role_permissions
    where role_code = new.role_code and permission_code = 'house.all');
  new.manages_houses := exists (select 1 from public.role_permissions
    where role_code = new.role_code and permission_code = 'house.manage');
  return new;
end $$;
create trigger t30_flags before insert or update on public.farm_members
  for each row execute function app.sync_member_flags();

create function app.refresh_member_flags() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.farm_members set role_code = role_code;
  return null;
end $$;
create trigger t80_refresh_members after insert or update or delete on public.role_permissions
  for each statement execute function app.refresh_member_flags();

create function app.protect_last_owner() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.role_code = 'owner' and old.status = 'active' and (new.role_code <> 'owner' or new.status <> 'active') then
    -- Lock the farm so two owners cannot remove each other at the same moment.
    perform 1 from public.farms where id = old.farm_id for update;
    if not exists (select 1 from public.farm_members
                   where farm_id = old.farm_id and id <> old.id and role_code = 'owner' and status = 'active') then
      raise exception 'A farm needs at least one owner' using errcode = 'PF008';
    end if;
  end if;
  return new;
end $$;
create trigger t20_last_owner before update on public.farm_members
  for each row execute function app.protect_last_owner();

create function app.assignment_active(a public.house_assignments) returns boolean
language sql stable security definer set search_path = '' as $$
  select a.start_date <= app.farm_date(a.farm_id)
     and (a.end_date is null or a.end_date > app.farm_date(a.farm_id))
     and exists (select 1 from public.farm_members m
                 where m.farm_id = a.farm_id and m.user_id = a.user_id and m.status = 'active')
$$;

create function app.sync_assignment_active() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.is_active := app.assignment_active(new);
  return new;
end $$;
create trigger t30_active before insert or update on public.house_assignments
  for each row execute function app.sync_assignment_active();

-- Runs every hour, because farms may sit in different time zones. Doing it again changes nothing.
-- Movements of an open batch always stay recent: the device needs all of them for a right live count.
create function app.refresh_windows() returns void language sql security definer set search_path = '' as $$
  update public.house_assignments a set is_active = app.assignment_active(a)
  where a.is_active is distinct from app.assignment_active(a);

  update public.bird_movements m set is_recent = false
  from public.batches b
  where b.id = m.batch_id and m.is_recent and b.closed_date is not null
    and b.closed_date < app.farm_date(b.farm_id) - app.setting(b.farm_id, 'history_days')::int;
$$;

create extension if not exists pg_cron;
select cron.schedule('refresh-windows', '5 * * * *', 'select app.refresh_windows()');

-- Every account gets a profile.
create function app.create_profile() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''), split_part(new.email, '@', 1), 'New user'))
  on conflict (id) do nothing;
  return new;
end $$;
create trigger create_profile after insert on auth.users for each row execute function app.create_profile();
