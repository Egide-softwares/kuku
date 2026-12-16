-- Stage 2: daily records, egg collections, the egg store, tasks and photos.
-- Field records are insert-only events, like bird_movements. A correction is a new row.

create table public.daily_checks (
  id                uuid primary key,
  farm_id           uuid not null references public.farms,
  batch_id          uuid not null,
  house_id          uuid not null,
  check_date        date not null, -- the farm's date, set by the server from recorded_at
  -- True when somebody counted, even if the count was zero. The deaths themselves are bird movements.
  deaths_entered    boolean not null,
  feed_kg           numeric check (feed_kg >= 0), -- moves to feed_movements with the feed stock of stage 4
  water_l           numeric check (water_l >= 0),
  temp_c            numeric check (temp_c between -20 and 60),
  remarks           text check (length(remarks) <= 2000),
  review_flags      text[] not null default '{}',
  recorded_at       timestamptz not null,
  received_at       timestamptz not null default now(),
  corrects_id       uuid references public.daily_checks,
  correction_reason text,
  is_recent         boolean not null default true,
  created_by        uuid not null default auth.uid(),
  created_at        timestamptz not null default now(),
  foreign key (farm_id, batch_id) references public.batches (farm_id, id),
  foreign key (farm_id, house_id) references public.houses (farm_id, id),
  constraint correction_needs_reason check (corrects_id is null or coalesce(length(trim(correction_reason)), 0) > 0)
);
create unique index one_correction_per_check on public.daily_checks (corrects_id) where corrects_id is not null;
create index daily_checks_house on public.daily_checks (house_id, check_date);

-- Deaths and culls entered on the daily screen point back at it.
alter table public.bird_movements add column daily_check_id uuid references public.daily_checks;

create table public.egg_collections (
  id                uuid primary key,
  farm_id           uuid not null references public.farms,
  batch_id          uuid not null,
  house_id          uuid not null,
  collected_at      timestamptz not null, -- a correction keeps the time of the original
  good              integer not null check (good >= 0),
  broken            integer not null default 0 check (broken >= 0),
  dirty             integer not null default 0 check (dirty >= 0),
  size_grades       jsonb check (jsonb_typeof(size_grades) = 'object'), -- {"small": 10, "medium": 200, ...}
  sample_weight_g   numeric check (sample_weight_g > 0 and sample_weight_g < 200), -- average of one egg
  review_flags      text[] not null default '{}',
  recorded_at       timestamptz not null,
  received_at       timestamptz not null default now(),
  corrects_id       uuid references public.egg_collections,
  correction_reason text,
  is_recent         boolean not null default true,
  created_by        uuid not null default auth.uid(),
  created_at        timestamptz not null default now(),
  foreign key (farm_id, batch_id) references public.batches (farm_id, id),
  foreign key (farm_id, house_id) references public.houses (farm_id, id),
  constraint something_collected check (corrects_id is not null or good + broken + dirty > 0),
  constraint collected_before_recorded check (
    corrects_id is not null or collected_at between recorded_at - interval '1 day' and recorded_at + interval '10 minutes'),
  constraint correction_needs_reason check (corrects_id is null or coalesce(length(trim(correction_reason)), 0) > 0)
);
create unique index one_correction_per_collection on public.egg_collections (corrects_id) where corrects_id is not null;
create index egg_collections_house on public.egg_collections (house_id, collected_at);

-- The egg store. An 'in' row is made by the server for each collection and shares its id, so a device can
-- count a collection that has not reached the server yet without counting it twice.
create table public.egg_movements (
  id                uuid primary key,
  farm_id           uuid not null references public.farms,
  type              text not null check (type in ('in', 'out', 'broken', 'adjusted_up', 'adjusted_down')),
  quantity          integer not null check (quantity >= 0),
  batch_id          uuid, -- known for eggs coming in; eggs going out are usually mixed
  destination       text, -- eggs going out: sold, given, own
  hold_status       text not null default 'free' check (hold_status in ('free', 'on_hold')),
  reason            text,
  review_flags      text[] not null default '{}',
  recorded_at       timestamptz not null,
  received_at       timestamptz not null default now(),
  corrects_id       uuid references public.egg_movements,
  correction_reason text,
  created_by        uuid not null default auth.uid(),
  created_at        timestamptz not null default now(),
  foreign key (farm_id, batch_id) references public.batches (farm_id, id),
  constraint incoming_has_batch check (type <> 'in' or batch_id is not null),
  constraint outgoing_has_destination check (type <> 'out' or coalesce(length(trim(destination)), 0) > 0),
  constraint adjustment_needs_reason
    check (type not in ('adjusted_up', 'adjusted_down') or coalesce(length(trim(reason)), 0) > 0),
  constraint correction_needs_reason check (corrects_id is null or coalesce(length(trim(correction_reason)), 0) > 0)
);
create unique index one_correction_per_egg_movement on public.egg_movements (corrects_id) where corrects_id is not null;
create index egg_movements_farm on public.egg_movements (farm_id, recorded_at);

create view public.daily_checks_effective with (security_invoker = true) as
select d.* from public.daily_checks d
where not exists (select 1 from public.daily_checks c where c.corrects_id = d.id);

create view public.egg_collections_effective with (security_invoker = true) as
select e.* from public.egg_collections e
where not exists (select 1 from public.egg_collections c where c.corrects_id = e.id);

-- src/domain/eggs.ts holds the same rule for the device.
create view public.egg_store with (security_invoker = true) as
select farm_id,
       sum(case when type in ('in', 'adjusted_up') then quantity else -quantity end)
         filter (where hold_status = 'free')::int as available,
       coalesce(sum(quantity) filter (where type = 'in' and hold_status = 'on_hold'), 0)::int as on_hold
from public.egg_movements m
where not exists (select 1 from public.egg_movements c where c.corrects_id = m.id)
group by farm_id;

create table public.tasks (
  id             uuid primary key,
  farm_id        uuid not null references public.farms,
  batch_id       uuid,
  house_id       uuid,
  source_rule_id uuid, -- the plan rule that made it, from stage 3
  type           text not null default 'manual',
  title          text not null check (length(trim(title)) between 1 and 200),
  due_date       date not null,
  assigned_to    uuid,
  status         text not null default 'open' check (status in ('open', 'done', 'skipped', 'cancelled')),
  done_at        timestamptz,
  skip_reason    text,
  is_recent      boolean not null default true,
  created_by     uuid not null default auth.uid(),
  created_at     timestamptz not null default now(),
  foreign key (farm_id, batch_id) references public.batches (farm_id, id),
  foreign key (farm_id, house_id) references public.houses (farm_id, id),
  foreign key (farm_id, assigned_to) references public.farm_members (farm_id, user_id),
  constraint skipping_needs_reason check (status <> 'skipped' or coalesce(length(trim(skip_reason)), 0) > 0),
  constraint done_has_time check ((status = 'done') = (done_at is not null))
);
create index tasks_farm on public.tasks (farm_id, due_date);
create index tasks_person on public.tasks (assigned_to, status);

-- The row arrives with the other records. The picture follows when there is a good connection.
create table public.attachments (
  id            uuid primary key,
  farm_id       uuid not null references public.farms,
  house_id      uuid not null,
  linked_table  text not null check (linked_table in ('daily_checks', 'bird_movements', 'egg_collections')),
  linked_id     uuid not null,
  file_path     text not null unique,
  mime_type     text not null default 'image/jpeg' check (mime_type = 'image/jpeg'),
  upload_status text not null default 'waiting' check (upload_status in ('waiting', 'uploaded')),
  recorded_at   timestamptz not null,
  received_at   timestamptz not null default now(),
  is_recent     boolean not null default true,
  created_by    uuid not null default auth.uid(),
  created_at    timestamptz not null default now(),
  foreign key (farm_id, house_id) references public.houses (farm_id, id),
  constraint path_follows_the_record check (file_path = farm_id || '/' || house_id || '/' || id || '.jpg')
);
create index attachments_linked on public.attachments (linked_id);

-- Standard triggers -------------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['daily_checks', 'egg_collections', 'egg_movements', 'tasks', 'attachments'] loop
    execute format('create trigger t10_stamp before insert on public.%I for each row execute function app.stamp()', t);
    execute format('create trigger t90_audit after insert or update on public.%I for each row execute function app.audit()', t);
    execute format('create trigger t00_no_delete before delete on public.%I for each row execute function app.block_delete()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke delete, truncate on public.%I from service_role', t);
  end loop;
  foreach t in array array['daily_checks', 'egg_collections', 'egg_movements', 'attachments'] loop
    execute format('create trigger t00_no_update before update on public.%I for each row execute function app.block_update()', t);
  end loop;
end $$;

-- Only upkeep fields may change on a field record: its age, and whether a photo has arrived.
create or replace function app.block_update() returns trigger language plpgsql set search_path = '' as $$
declare
  v_upkeep text[] := case tg_table_name
    when 'audit_log' then array[]::text[]
    when 'attachments' then array['is_recent', 'upload_status']
    else array['is_recent'] end;
begin
  if tg_op = 'UPDATE' and v_upkeep <> array[]::text[] and to_jsonb(new) - v_upkeep = to_jsonb(old) - v_upkeep then
    if tg_table_name = 'attachments' and to_jsonb(old) ->> 'upload_status' = 'uploaded' then
      new := jsonb_populate_record(new, '{"upload_status": "uploaded"}');
    end if;
    return new;
  end if;
  raise exception 'This record cannot be changed. Add a correction instead.' using errcode = 'PF001';
end $$;

-- Checks ------------------------------------------------------------------------------------------

-- The record being corrected, or an error when this correction is not allowed.
create function app.corrected(p_table text, p_id uuid, p_farm uuid, p_keep jsonb, p_recorded_at timestamptz) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_old jsonb;
  v_user uuid := auth.uid();
begin
  execute format('select to_jsonb(x) from public.%I x where id = $1 and farm_id = $2', p_table) into v_old using p_id, p_farm;
  if v_old is null or not v_old @> p_keep then
    raise exception 'A correction must keep the batch, house and type of the original record' using errcode = 'PF002';
  end if;
  if v_user is not null and not app.has_perm(p_farm, 'record.correct.any')
     and not (app.has_perm(p_farm, 'record.correct.own_same_day')
              and (v_old ->> 'created_by')::uuid = v_user
              and app.farm_date(p_farm, (v_old ->> 'recorded_at')::timestamptz) = app.farm_date(p_farm, p_recorded_at)) then
    raise exception 'You can correct only your own records, on the same day' using errcode = '42501';
  end if;
  return v_old;
end $$;

create function app.require_placement(p_batch uuid, p_house uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.batch_placements where batch_id = p_batch and house_id = p_house) then
    raise exception 'This batch is not placed in that house' using errcode = 'PF003';
  end if;
end $$;

create function app.check_daily_check() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.house_id::text, 0)); -- see app.check_movement()
  new.review_flags := '{}';
  if auth.uid() is not null then
    new.received_at := now();
    new.is_recent := true;
  end if;
  new.check_date := app.farm_date(new.farm_id, new.recorded_at);
  perform app.require_placement(new.batch_id, new.house_id);
  if new.corrects_id is not null then
    v_old := app.corrected('daily_checks', new.corrects_id, new.farm_id,
      jsonb_build_object('batch_id', new.batch_id, 'house_id', new.house_id), new.recorded_at);
    new.check_date := (v_old ->> 'check_date')::date;
  elsif exists (select 1 from public.daily_checks_effective
                where house_id = new.house_id and check_date = new.check_date and created_by <> new.created_by) then
    new.review_flags := array_append(new.review_flags, 'possible_duplicate');
  end if;
  return new;
end $$;
create trigger t20_check before insert on public.daily_checks for each row execute function app.check_daily_check();

create function app.check_egg_collection() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb;
  v_day date;
  v_today integer;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.house_id::text, 0));
  new.review_flags := '{}';
  if auth.uid() is not null then
    new.received_at := now();
    new.is_recent := true;
  end if;
  perform app.require_placement(new.batch_id, new.house_id);
  if new.corrects_id is not null then
    v_old := app.corrected('egg_collections', new.corrects_id, new.farm_id,
      jsonb_build_object('batch_id', new.batch_id, 'house_id', new.house_id), new.recorded_at);
    new.collected_at := (v_old ->> 'collected_at')::timestamptz;
  elsif exists (select 1 from public.egg_collections_effective
                where house_id = new.house_id and created_by <> new.created_by and good + broken + dirty > 0
                  and collected_at between new.collected_at - interval '30 minutes' and new.collected_at + interval '30 minutes') then
    new.review_flags := array_append(new.review_flags, 'possible_duplicate'); -- Guess: 30 minutes
  end if;

  -- A hen lays at most about one egg a day, so more eggs than birds is usually a typing mistake.
  v_day := app.farm_date(new.farm_id, new.collected_at);
  select coalesce(sum(good + broken + dirty), 0) into v_today from public.egg_collections_effective
  where house_id = new.house_id and batch_id = new.batch_id and id is distinct from new.corrects_id
    and collected_at > new.collected_at - interval '2 days' and app.farm_date(farm_id, collected_at) = v_day;
  if new.good + new.broken + new.dirty > 0
     and v_today + new.good + new.broken + new.dirty > app.house_live(new.house_id, new.batch_id) then
    new.review_flags := array_append(new.review_flags, 'more_eggs_than_birds');
  end if;
  return new;
end $$;
create trigger t20_check before insert on public.egg_collections for each row execute function app.check_egg_collection();

-- Good and dirty eggs go into the store. Broken ones never do. Guess: dirty eggs are kept.
create function app.store_collection() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.egg_movements (id, farm_id, type, quantity, batch_id, recorded_at, corrects_id, correction_reason, created_by)
  values (new.id, new.farm_id, 'in', new.good + new.dirty, new.batch_id, new.recorded_at, new.corrects_id, new.correction_reason, new.created_by);
  return null;
end $$;
create trigger t50_store after insert on public.egg_collections for each row execute function app.store_collection();

create function app.check_egg_movement() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb;
  v_available integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('eggs:' || new.farm_id, 0));
  new.review_flags := '{}';
  new.hold_status := 'free'; -- withdrawal periods arrive with treatments in stage 3
  if auth.uid() is not null then
    new.received_at := now();
  end if;
  if new.type = 'in' then
    return new; -- made by app.store_collection(), which follows a record that was already checked
  end if;
  if new.corrects_id is not null then
    v_old := app.corrected('egg_movements', new.corrects_id, new.farm_id, jsonb_build_object('type', new.type), new.recorded_at);
  end if;
  v_available := coalesce((select available from public.egg_store where farm_id = new.farm_id), 0)
    + case when new.type = 'adjusted_up' then -1 else 1 end * coalesce((v_old ->> 'quantity')::int, 0);
  if new.type <> 'adjusted_up' and new.quantity > v_available then
    new.review_flags := array_append(new.review_flags, 'exceeds_store');
  end if;
  -- Approval of large changes arrives with the other stock in stage 4. Until then the owner sees a flag.
  if new.type in ('adjusted_up', 'adjusted_down') and new.quantity > greatest(v_available, 0) * 0.05 then
    new.review_flags := array_append(new.review_flags, 'large_adjustment');
  end if;
  return new;
end $$;
create trigger t20_check before insert on public.egg_movements for each row execute function app.check_egg_movement();

create function app.check_task() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.is_recent := true;
    return new;
  end if;
  -- The person doing a task decides only how it ended. What it is, and for whom, is the manager's.
  if auth.uid() is not null and not app.has_perm(new.farm_id, 'house.manage') and (
       new.status = 'cancelled' or old.status = 'cancelled'
       or to_jsonb(new) - array['status', 'done_at', 'skip_reason'] <> to_jsonb(old) - array['status', 'done_at', 'skip_reason']) then
    raise exception 'You can only mark this task as done or skipped' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger t20_check before insert or update on public.tasks for each row execute function app.check_task();

create function app.check_attachment() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_found boolean;
begin
  if auth.uid() is not null then
    new.received_at := now();
    new.is_recent := true;
    new.upload_status := 'waiting';
  end if;
  execute format('select exists (select 1 from public.%I where id = $1 and farm_id = $2 and house_id = $3)', new.linked_table)
    into v_found using new.linked_id, new.farm_id, new.house_id;
  if not v_found then
    raise exception 'The record this photo belongs to does not exist' using errcode = '23503';
  end if;
  return new;
end $$;
create trigger t20_check before insert on public.attachments for each row execute function app.check_attachment();

-- Keeps the history on workers' phones short.
create or replace function app.refresh_windows() returns void language sql security definer set search_path = '' as $$
  update public.house_assignments a set is_active = app.assignment_active(a)
  where a.is_active is distinct from app.assignment_active(a);

  update public.bird_movements m set is_recent = false
  from public.batches b
  where b.id = m.batch_id and m.is_recent and b.closed_date is not null
    and b.closed_date < app.farm_date(b.farm_id) - app.setting(b.farm_id, 'history_days')::int;

  update public.daily_checks set is_recent = false
  where is_recent and check_date < app.farm_date(farm_id) - app.setting(farm_id, 'history_days')::int;
  update public.egg_collections set is_recent = false
  where is_recent and app.farm_date(farm_id, collected_at) < app.farm_date(farm_id) - app.setting(farm_id, 'history_days')::int;
  update public.attachments set is_recent = false
  where is_recent and app.farm_date(farm_id, recorded_at) < app.farm_date(farm_id) - app.setting(farm_id, 'history_days')::int;
  update public.tasks set is_recent = false
  where is_recent and status <> 'open' and due_date < app.farm_date(farm_id) - app.setting(farm_id, 'history_days')::int;
$$;

-- Access ------------------------------------------------------------------------------------------

-- The pattern for every record made in a house: own name, believable time, and either every house or
-- assigned to this one on the day it was recorded.
create function app.can_record(p_farm uuid, p_house uuid, p_by uuid, p_at timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_by = (select auth.uid()) and app.plausible_time(p_at) and app.has_perm(p_farm, 'record.enter')
    and (app.has_perm(p_farm, 'house.all') or app.assigned_on(p_farm, p_house, app.farm_date(p_farm, p_at)))
$$;
grant execute on function app.can_record(uuid, uuid, uuid, timestamptz) to authenticated, service_role;

grant select, insert on public.daily_checks, public.egg_collections, public.egg_movements, public.tasks, public.attachments to authenticated;
grant select on public.daily_checks_effective, public.egg_collections_effective, public.egg_store to authenticated;
grant update (status, done_at, skip_reason, title, due_date, assigned_to) on public.tasks to authenticated;
grant update (upload_status) on public.attachments to authenticated;

create policy read on public.daily_checks for select to authenticated using (app.can_see_house(farm_id, house_id));
create policy add on public.daily_checks for insert to authenticated
  with check (app.can_record(farm_id, house_id, created_by, recorded_at));

create policy read on public.egg_collections for select to authenticated using (app.can_see_house(farm_id, house_id));
create policy add on public.egg_collections for insert to authenticated
  with check (app.can_record(farm_id, house_id, created_by, recorded_at));

create policy read on public.egg_movements for select to authenticated using (app.has_perm(farm_id, 'house.all'));
create policy add on public.egg_movements for insert to authenticated with check (
  type <> 'in' and created_by = (select auth.uid()) and app.plausible_time(recorded_at) and app.has_perm(farm_id, 'stock.adjust'));

create policy read on public.tasks for select to authenticated using (
  app.has_perm(farm_id, 'house.all') or (assigned_to = (select auth.uid()) and app.is_member(farm_id)));
create policy add on public.tasks for insert to authenticated
  with check (status = 'open' and app.has_perm(farm_id, 'house.manage'));
create policy edit on public.tasks for update to authenticated
  using (app.has_perm(farm_id, 'house.manage') or (assigned_to = (select auth.uid()) and app.has_perm(farm_id, 'record.enter')))
  with check (app.has_perm(farm_id, 'house.manage') or (assigned_to = (select auth.uid()) and app.has_perm(farm_id, 'record.enter')));

-- Their own photos stay readable, so a picture still waiting on a phone can be sent after the assignment ends.
create policy read on public.attachments for select to authenticated using (
  app.can_see_house(farm_id, house_id) or (created_by = (select auth.uid()) and app.is_member(farm_id)));
create policy add on public.attachments for insert to authenticated
  with check (app.can_record(farm_id, house_id, created_by, recorded_at));
create policy arrived on public.attachments for update to authenticated
  using (created_by = (select auth.uid()) and app.is_member(farm_id)) with check (created_by = (select auth.uid()));

-- Photos ------------------------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('photos', 'photos', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;

-- The row was already checked, so whoever made it may add its picture, once, even after their
-- assignment to the house has ended.
create function app.may_add_photo(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.attachments a
                 where a.file_path = p_path and a.created_by = (select auth.uid()) and app.is_member(a.farm_id))
$$;
create function app.may_see_photo(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.attachments a
                 where a.file_path = p_path and app.can_see_house(a.farm_id, a.house_id))
$$;
grant execute on function app.may_add_photo(text), app.may_see_photo(text) to authenticated, service_role;

create policy farm_photos_add on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and app.may_add_photo(name));
create policy farm_photos_read on storage.objects for select to authenticated
  using (bucket_id = 'photos' and app.may_see_photo(name));

alter publication powersync add table
  public.daily_checks, public.egg_collections, public.egg_movements, public.tasks, public.attachments;
