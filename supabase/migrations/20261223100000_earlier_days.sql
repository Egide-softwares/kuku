-- Records that are written down on a later day than they happened.
--
-- recorded_at stays the moment of writing, and decides who may write and correct. The day something happened is its
-- own field: check_date, event_at, collected_at, sample_date, move_date, cleaned_on, moved_on and done_on. It used
-- to follow recorded_at. Now the person may choose it, up to 7 days back, the same limit as app.plausible_time().

create function app.day_of(p_farm uuid, p_day date, p_recorded_at timestamptz, p_batch uuid default null, p_house uuid default null) returns date
language plpgsql stable security definer set search_path = '' as $$
declare v_entered date := app.farm_date(p_farm, p_recorded_at);
begin
  if p_day is null or p_day = v_entered then
    return v_entered;
  end if;
  if p_day > v_entered or p_day < v_entered - 7 then
    raise exception 'A record is for today or one of the 7 days before it' using errcode = 'PF027';
  end if;
  if p_batch is not null and not exists (
    select 1 from public.batch_placements where batch_id = p_batch and house_id = p_house and start_date <= p_day) then
    raise exception 'This batch was not in that house yet' using errcode = 'PF028';
  end if;
  return p_day;
end $$;

-- Eggs leaving the store, and litter, had no day of their own.
alter table public.egg_movements add column moved_on date;
alter table public.litter_records add column done_on date;
alter table public.egg_movements disable trigger user;
alter table public.litter_records disable trigger user;
update public.egg_movements m set moved_on = app.farm_date(m.farm_id, coalesce((select collected_at from public.egg_collections where id = m.id), m.recorded_at));
update public.litter_records set done_on = app.farm_date(farm_id, recorded_at);
alter table public.egg_movements enable trigger user;
alter table public.litter_records enable trigger user;
alter table public.egg_movements alter column moved_on set not null;
alter table public.litter_records alter column done_on set not null;

-- A collection has a time as well as a day.
alter table public.egg_collections drop constraint collected_before_recorded;
alter table public.egg_collections add constraint collected_before_recorded check (
  corrects_id is not null or collected_at between recorded_at - interval '8 days' and recorded_at + interval '10 minutes');

-- Without a day the record is of now, by the farm's clock. These defaults used the clock of the server.
alter table public.weight_samples alter column sample_date drop default;
alter table public.feed_movements alter column move_date drop default;

-- Before t20_check, which needs the right day.
create function app.egg_day() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'egg_collections' then
    if new.corrects_id is null and new.collected_at < new.recorded_at then
      perform app.day_of(new.farm_id, app.farm_date(new.farm_id, new.collected_at), new.recorded_at, new.batch_id, new.house_id);
    end if;
  elsif new.type = 'in' then
    new.moved_on := (select app.farm_date(farm_id, collected_at) from public.egg_collections where id = new.id);
    new.moved_on := coalesce(new.moved_on, app.farm_date(new.farm_id, new.recorded_at));
  elsif new.corrects_id is not null then
    new.moved_on := coalesce((select moved_on from public.egg_movements where id = new.corrects_id), app.farm_date(new.farm_id, new.recorded_at));
  else
    new.moved_on := app.day_of(new.farm_id, case when new.type in ('out', 'broken', 'discarded') then new.moved_on end, new.recorded_at);
  end if;
  return new;
end $$;
create trigger t15_day before insert on public.egg_collections for each row execute function app.egg_day();
create trigger t15_day before insert on public.egg_movements for each row execute function app.egg_day();

-- The checks below are as they were, apart from the day.

create or replace function app.check_movement() returns trigger language plpgsql security definer set search_path = '' as $$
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
  -- Losses may be written down on a later day. Placing, moving and counting birds happen when they are entered.
  if new.type in ('died', 'culled', 'removed') and new.corrects_id is null and new.event_at is not null then
    perform app.day_of(new.farm_id, app.farm_date(new.farm_id, new.event_at), new.recorded_at, new.batch_id, new.house_id);
    new.event_at := least(new.event_at, new.recorded_at);
  else
    new.event_at := new.recorded_at;
  end if;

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
                and app.farm_date(new.farm_id, v_old.recorded_at) = app.farm_date(new.farm_id, new.recorded_at)) then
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

create or replace function app.check_daily_check() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb;
  v_target numeric;
  v_given numeric;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.house_id::text, 0)); -- see app.check_movement()
  new.review_flags := '{}';
  if auth.uid() is not null then
    new.received_at := now();
    new.is_recent := true;
  end if;
  perform app.require_placement(new.batch_id, new.house_id);
  if new.corrects_id is not null then
    v_old := app.corrected('daily_checks', new.corrects_id, new.farm_id,
      jsonb_build_object('batch_id', new.batch_id, 'house_id', new.house_id), new.recorded_at);
    new.check_date := (v_old ->> 'check_date')::date;
  else
    new.check_date := app.day_of(new.farm_id, new.check_date, new.recorded_at, new.batch_id, new.house_id);
    if exists (select 1 from public.daily_checks_effective
               where house_id = new.house_id and check_date = new.check_date and created_by <> new.created_by) then
      new.review_flags := array_append(new.review_flags, 'possible_duplicate');
    end if;
  end if;

  -- Little feed eaten is an early sign of trouble. The day they arrive is not a full day.
  if new.feed_kg is not null then
    select app.target_at(b.breed_id, 'feed_g_min', new.check_date - b.hatch_date) into v_target
    from public.batches b where b.id = new.batch_id and b.arrival_date < new.check_date;
    select coalesce(sum(feed_kg), 0) + new.feed_kg into v_given from public.daily_checks_effective
    where house_id = new.house_id and batch_id = new.batch_id and check_date = new.check_date and id is distinct from new.corrects_id;
    if v_given * 1000 < app.house_live(new.house_id, new.batch_id) * v_target * (1 - app.setting(new.farm_id, 'low_feed_pct') / 100) then
      new.review_flags := array_append(new.review_flags, 'low_feed');
    end if;
  end if;
  return new;
end $$;

create or replace function app.check_weight() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  new.review_flags := '{}';
  if auth.uid() is not null then
    new.received_at := now();
    new.is_recent := true;
  end if;
  perform app.require_placement(new.batch_id, new.house_id);
  if new.corrects_id is not null then
    v_old := app.corrected('weight_samples', new.corrects_id, new.farm_id,
      jsonb_build_object('batch_id', new.batch_id, 'house_id', new.house_id), new.recorded_at);
    new.sample_date := (v_old ->> 'sample_date')::date;
  else
    new.sample_date := app.day_of(new.farm_id, new.sample_date, new.recorded_at, new.batch_id, new.house_id);
  end if;
  return new;
end $$;

create or replace function app.check_feed_movement() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb;
  v_was numeric := 0;
  v_have numeric;
begin
  perform pg_advisory_xact_lock(hashtextextended('feed:' || new.feed_type_id, 0));
  new.review_flags := '{}';
  new.approval_status := 'none';
  if auth.uid() is not null then
    new.received_at := now();
  end if;
  if new.type = 'used' then
    return new; -- made by app.book_feed(), which follows a record that was already checked
  end if;
  if new.corrects_id is not null then
    v_old := app.corrected('feed_movements', new.corrects_id, new.farm_id,
      jsonb_build_object('type', new.type, 'feed_type_id', new.feed_type_id), new.recorded_at);
    v_was := app.counted(v_old, 'kg');
    new.move_date := (v_old ->> 'move_date')::date;
  else
    -- What was counted is in the store at that moment.
    new.move_date := app.day_of(new.farm_id, case when new.type in ('received', 'wasted') then new.move_date end, new.recorded_at);
  end if;
  v_have := coalesce((select available_kg from public.feed_stock where feed_type_id = new.feed_type_id), 0)
    + case when new.type in ('received', 'adjusted_up') then -1 else 1 end * v_was;
  if new.type in ('wasted', 'adjusted_down') and new.kg > v_have then
    new.review_flags := array_append(new.review_flags, 'exceeds_store');
  end if;
  if new.type in ('adjusted_up', 'adjusted_down')
     and app.needs_approval(new.farm_id, abs(new.kg - v_was), v_have, app.setting(new.farm_id, 'stock_adjust_feed_kg')) then
    new.approval_status := 'pending';
  end if;
  return new;
end $$;

create or replace function app.check_care_record() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb;
  v_day date := app.farm_date(new.farm_id, new.recorded_at);
begin
  new.review_flags := '{}';
  if auth.uid() is not null then
    new.received_at := now();
    new.is_recent := true;
  end if;
  if new.corrects_id is not null then
    v_old := app.corrected(tg_table_name, new.corrects_id, new.farm_id,
      case when tg_table_name = 'visitors' then '{}'::jsonb else jsonb_build_object('house_id', to_jsonb(new) -> 'house_id') end, new.recorded_at);
    v_day := app.farm_date(new.farm_id, (v_old ->> 'recorded_at')::timestamptz);
  end if;

  if tg_table_name = 'cleaning_records' then
    perform pg_advisory_xact_lock(hashtextextended(new.house_id::text, 0));
    new.cleaned_on := coalesce((v_old ->> 'cleaned_on')::date, app.day_of(new.farm_id, new.cleaned_on, new.recorded_at));

  elsif tg_table_name = 'manure_records' then
    perform pg_advisory_xact_lock(hashtextextended(new.house_id::text, 0));
    if new.removed_on > app.farm_date(new.farm_id, new.recorded_at) or new.removed_on < v_day - 7 then
      raise exception 'Manure is recorded within a week' using errcode = '23514';
    end if;
    -- After a batch has left, its manure is still its own.
    new.batch_id := (select batch_id from public.batch_placements where house_id = new.house_id and start_date <= new.removed_on
                     order by start_date desc, created_at desc limit 1);
    if not new.cancelled and exists (
      select 1 from public.manure_records m where m.house_id = new.house_id and m.removed_on = new.removed_on and m.created_by <> new.created_by
        and m.id is distinct from new.corrects_id and not m.cancelled
        and not exists (select 1 from public.manure_records c where c.corrects_id = m.id)) then
      new.review_flags := array_append(new.review_flags, 'possible_duplicate');
    end if;

  elsif tg_table_name = 'litter_records' then
    new.done_on := coalesce((v_old ->> 'done_on')::date, app.day_of(new.farm_id, new.done_on, new.recorded_at));
    new.batch_id := (select batch_id from public.batch_placements where house_id = new.house_id and start_date <= new.done_on and (end_date is null or end_date > new.done_on)
                     order by start_date desc, created_at desc limit 1);
    if new.condition = 'wet' and not new.cancelled then
      new.review_flags := array_append(new.review_flags, 'wet_litter');
    end if;

  else
    if v_old is null and new.entered_at not between new.recorded_at - interval '7 days' and new.recorded_at + interval '10 minutes' then
      raise exception 'A visit is recorded within a week' using errcode = '23514';
    end if;
    if exists (select 1 from unnest(new.house_ids) h where not exists (select 1 from public.houses x where x.id = h and x.farm_id = new.farm_id)) then
      raise exception 'This house is not on the farm' using errcode = '23503';
    end if;
    if new.recent_poultry_contact and not new.cancelled then
      new.review_flags := array_append(new.review_flags, 'poultry_contact');
    end if;
  end if;
  return new;
end $$;
