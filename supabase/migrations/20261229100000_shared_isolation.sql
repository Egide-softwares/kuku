-- One isolation house for sick birds from several batches. Each batch keeps its own placement there, its own
-- count and its own daily record, so the birds can go back to their own house when they are well.

drop index public.one_open_placement_per_house;
create unique index one_open_placement_per_house_batch on public.batch_placements (house_id, batch_id) where end_date is null;

-- Any other house holds one batch at a time.
create function app.check_shared_house() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.house_id::text, 0)); -- see app.check_movement()
  if new.end_date is null
     and (select type from public.houses where id = new.house_id) is distinct from 'isolation'
     and exists (select 1 from public.batch_placements where house_id = new.house_id and end_date is null and batch_id <> new.batch_id) then
    raise exception 'This house already has a batch. Only an isolation house can hold birds of several batches.'
      using errcode = '23505', constraint = 'one_open_placement_per_house';
  end if;
  return new;
end $$;
create trigger t25_shared before insert on public.batch_placements for each row execute function app.check_shared_house();

-- A house with several batches stays an isolation house until all but one have left.
create function app.check_house_type() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.type is distinct from old.type and old.type = 'isolation'
     and (select count(distinct batch_id) from public.batch_placements where house_id = new.id and end_date is null) > 1 then
    raise exception 'Birds of several batches are in this house. Move them out before it changes type.' using errcode = 'PF031';
  end if;
  return new;
end $$;
create trigger t25_type before update on public.houses for each row execute function app.check_house_type();

-- Two batches in one house each have their own daily record: only the same batch twice is a duplicate.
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
               where house_id = new.house_id and batch_id = new.batch_id and check_date = new.check_date and created_by <> new.created_by) then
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
