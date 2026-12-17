-- Stage 4: feed stock, approval of large stock changes, alerts and push messages. No SMS.

insert into public.permissions (code, description) values ('alerts.manage', 'Decide which alerts are sent, and to whom');
insert into public.role_permissions (role_code, permission_code) values ('owner', 'alerts.manage');

create or replace function app.setting(p_farm uuid, p_key text) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select (f.settings ->> p_key)::numeric from public.farms f where f.id = p_farm),
    case p_key
      when 'high_death_pct' then 0.5
      when 'high_death_multiplier' then 2
      when 'high_death_min' then 3
      when 'history_days' then 14
      when 'low_feed_pct' then 10
      when 'stock_adjust_pct' then 5
      when 'stock_adjust_feed_kg' then 50
      when 'stock_adjust_eggs' then 60
      when 'morning_hour' then 6
      when 'evening_hour' then 18
      when 'quiet_hour' then 21
    end)
$$;

-- Feed --------------------------------------------------------------------------------------------

create table public.feed_types (
  id            uuid primary key,
  farm_id       uuid not null references public.farms,
  name          text not null check (length(trim(name)) between 1 and 120),
  stage         text not null check (stage in ('starter', 'grower', 'pullet', 'pre_lay', 'layer')),
  bag_weight_kg numeric not null check (bag_weight_kg > 0 and bag_weight_kg <= 1000),
  created_by    uuid not null default auth.uid(),
  created_at    timestamptz not null default now(),
  unique (farm_id, id)
);

-- Which feed the birds got. The kilograms were there already.
alter table public.daily_checks
  add column feed_type_id uuid,
  add constraint daily_checks_feed_type foreign key (farm_id, feed_type_id) references public.feed_types (farm_id, id);

-- A 'used' row is made by the server for each daily record and shares its id, like eggs coming into the store.
create table public.feed_movements (
  id                uuid primary key,
  farm_id           uuid not null references public.farms,
  feed_type_id      uuid not null,
  type              text not null check (type in ('received', 'used', 'wasted', 'adjusted_up', 'adjusted_down')),
  kg                numeric not null check (kg >= 0),
  bags              numeric check (bags > 0), -- as counted on delivery
  expiry_date       date,
  batch_id          uuid,
  house_id          uuid,
  move_date         date not null default current_date, -- the farm's date, set by the server
  reason            text,
  approval_status   text not null default 'none' check (approval_status in ('none', 'pending', 'approved', 'rejected')),
  review_flags      text[] not null default '{}',
  recorded_at       timestamptz not null,
  received_at       timestamptz not null default now(),
  corrects_id       uuid references public.feed_movements,
  correction_reason text,
  created_by        uuid not null default auth.uid(),
  created_at        timestamptz not null default now(),
  foreign key (farm_id, feed_type_id) references public.feed_types (farm_id, id),
  foreign key (farm_id, batch_id) references public.batches (farm_id, id),
  foreign key (farm_id, house_id) references public.houses (farm_id, id),
  constraint adjustment_needs_reason
    check (type not in ('adjusted_up', 'adjusted_down', 'wasted') or coalesce(length(trim(reason)), 0) > 0),
  constraint correction_needs_reason check (corrects_id is null or coalesce(length(trim(correction_reason)), 0) > 0)
);
create index feed_movements_type on public.feed_movements (feed_type_id, move_date);

alter table public.medicines add column min_stock numeric check (min_stock >= 0); -- warn below this. Empty: warn when planned work finds none

-- Large changes wait for the owner ------------------------------------------------------------------
-- A change that waits, or was refused, does not count in the stock. The server sets the status.

alter table public.egg_movements add column approval_status text not null default 'none'
  check (approval_status in ('none', 'pending', 'approved', 'rejected'));
alter table public.medicine_movements add column approval_status text not null default 'none'
  check (approval_status in ('none', 'pending', 'approved', 'rejected'));

-- A refused correction must not stand in the way of a better one.
drop index public.one_correction_per_egg_movement;
drop index public.one_correction_per_medicine_movement;
create unique index one_correction_per_egg_movement on public.egg_movements (corrects_id) where corrects_id is not null and approval_status <> 'rejected';
create unique index one_correction_per_medicine_movement on public.medicine_movements (corrects_id) where corrects_id is not null and approval_status <> 'rejected';
create unique index one_correction_per_feed_movement on public.feed_movements (corrects_id) where corrects_id is not null and approval_status <> 'rejected';

create or replace view public.egg_store with (security_invoker = true) as
select farm_id,
       coalesce(sum(case when type in ('in', 'adjusted_up') then quantity else -quantity end)
         filter (where hold_status = 'free'), 0)::int as available,
       coalesce(sum(case when type = 'in' then quantity else -quantity end) filter (where hold_status = 'on_hold'), 0)::int as on_hold
from public.egg_movements m
where approval_status in ('none', 'approved')
  and not exists (select 1 from public.egg_movements c where c.corrects_id = m.id and c.approval_status in ('none', 'approved'))
group by farm_id;

create or replace view public.medicine_stock with (security_invoker = true) as
select farm_id, lot_id, sum(case when type in ('received', 'adjusted_up') then quantity else -quantity end) as available
from public.medicine_movements m
where approval_status in ('none', 'approved')
  and not exists (select 1 from public.medicine_movements c where c.corrects_id = m.id and c.approval_status in ('none', 'approved'))
group by farm_id, lot_id;

create view public.feed_movements_effective with (security_invoker = true) as
select m.* from public.feed_movements m
where approval_status in ('none', 'approved')
  and not exists (select 1 from public.feed_movements c where c.corrects_id = m.id and c.approval_status in ('none', 'approved'));

-- src/domain/feed.ts holds the same rule for the device.
create view public.feed_stock with (security_invoker = true) as
select farm_id, feed_type_id, sum(case when type in ('received', 'adjusted_up') then kg else -kg end) as available_kg
from public.feed_movements_effective group by farm_id, feed_type_id;

-- src/domain/stock.ts holds the same rule, so the person sees at once that a change will wait.
create function app.needs_approval(p_farm uuid, p_change numeric, p_have numeric, p_fixed numeric, p_always boolean default false) returns boolean
language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and not app.has_perm(p_farm, 'approval.decide') and p_change > 0
    and (p_always or p_change > least(greatest(p_have, 0) * app.setting(p_farm, 'stock_adjust_pct') / 100, p_fixed))
$$;

-- How much of the corrected record was counted in the stock until now.
create function app.counted(p_old jsonb, p_field text) returns numeric language sql immutable set search_path = '' as $$
  select case when p_old ->> 'approval_status' in ('none', 'approved') then (p_old ->> p_field)::numeric else 0 end
$$;

create or replace function app.check_egg_movement() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb;
  v_was numeric := 0;
  v_have numeric;
begin
  perform pg_advisory_xact_lock(hashtextextended('eggs:' || new.farm_id, 0));
  new.review_flags := '{}';
  new.approval_status := 'none';
  new.hold_status := case when new.type = 'discarded' then 'on_hold' else 'free' end;
  if auth.uid() is not null then
    new.received_at := now();
  end if;
  if new.type = 'in' then
    -- Made by app.store_collection(), which follows a record that was already checked.
    if app.egg_held(new.batch_id, (select app.farm_date(farm_id, collected_at) from public.egg_collections where id = new.id)) then
      new.hold_status := 'on_hold';
    end if;
    return new;
  end if;
  if new.corrects_id is not null then
    v_old := app.corrected('egg_movements', new.corrects_id, new.farm_id, jsonb_build_object('type', new.type), new.recorded_at);
    v_was := app.counted(v_old, 'quantity');
  end if;
  v_have := coalesce((select case when new.type = 'discarded' then on_hold else available end
                      from public.egg_store where farm_id = new.farm_id), 0)
    + case when new.type = 'adjusted_up' then -1 else 1 end * v_was;
  if new.type <> 'adjusted_up' and new.quantity > v_have then
    new.review_flags := array_append(new.review_flags, 'exceeds_store');
  end if;
  if new.type in ('adjusted_up', 'adjusted_down')
     and app.needs_approval(new.farm_id, abs(new.quantity - v_was), v_have, app.setting(new.farm_id, 'stock_adjust_eggs')) then
    new.approval_status := 'pending';
  end if;
  return new;
end $$;

create or replace function app.check_medicine_movement() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb;
  v_was numeric := 0;
  v_have numeric;
begin
  perform pg_advisory_xact_lock(hashtextextended('lot:' || new.lot_id, 0));
  new.review_flags := '{}';
  new.approval_status := 'none';
  if auth.uid() is not null then
    new.received_at := now();
  end if;
  if new.corrects_id is not null and new.type <> 'used' then
    v_old := app.corrected('medicine_movements', new.corrects_id, new.farm_id,
      jsonb_build_object('type', new.type, 'lot_id', new.lot_id), new.recorded_at);
    v_was := app.counted(v_old, 'quantity');
  end if;
  v_have := coalesce((select available from public.medicine_stock where lot_id = new.lot_id), 0)
    + case when new.type in ('received', 'adjusted_up') then -1 else 1 end * v_was;
  if new.type in ('used', 'wasted', 'adjusted_down') and new.quantity > v_have then
    new.review_flags := array_append(new.review_flags, 'exceeds_store');
  end if;
  -- Antibiotics always ask, because they tie in with withdrawal periods.
  if new.type in ('adjusted_up', 'adjusted_down') and app.needs_approval(new.farm_id, abs(new.quantity - v_was), v_have, null, exists (
       select 1 from public.medicine_lots l join public.medicines m on m.id = l.medicine_id
       where l.id = new.lot_id and m.category = 'antibiotic')) then
    new.approval_status := 'pending';
  end if;
  return new;
end $$;

create function app.check_feed_movement() returns trigger language plpgsql security definer set search_path = '' as $$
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
  new.move_date := app.farm_date(new.farm_id, new.recorded_at);
  if new.corrects_id is not null then
    v_old := app.corrected('feed_movements', new.corrects_id, new.farm_id,
      jsonb_build_object('type', new.type, 'feed_type_id', new.feed_type_id), new.recorded_at);
    v_was := app.counted(v_old, 'kg');
    new.move_date := (v_old ->> 'move_date')::date;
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

-- Asks the owner. A correction of a change that still waits takes its place.
create function app.ask_approval() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_new jsonb := to_jsonb(new);
  v_item jsonb;
begin
  if v_new ->> 'corrects_id' is not null then
    update public.approvals set status = 'cancelled', decided_at = now()
    where target_id = (v_new ->> 'corrects_id')::uuid and action_type = 'stock.adjust' and status = 'pending';
    if found then
      execute format('update public.%I set approval_status = ''rejected'' where id = $1', tg_table_name) using (v_new ->> 'corrects_id')::uuid;
    end if;
  end if;
  if v_new ->> 'approval_status' <> 'pending' then
    return null;
  end if;
  v_item := case tg_table_name
    when 'feed_movements' then (select jsonb_build_object('item', name, 'unit', 'kg') from public.feed_types where id = (v_new ->> 'feed_type_id')::uuid)
    when 'medicine_movements' then (select jsonb_build_object('item', m.name || ' ' || l.lot_number, 'unit', m.unit) from public.medicine_lots l
                                    join public.medicines m on m.id = l.medicine_id where l.id = (v_new ->> 'lot_id')::uuid)
    else '{"item": null, "unit": "eggs"}' end;
  insert into public.approvals (id, farm_id, action_type, target_table, target_id, payload, reason, requested_by)
  values (gen_random_uuid(), new.farm_id, 'stock.adjust', tg_table_name, new.id,
          v_item || jsonb_build_object('type', v_new ->> 'type', 'quantity', coalesce(v_new -> 'kg', v_new -> 'quantity'), 'corrects', v_new ->> 'corrects_id'),
          coalesce(v_new ->> 'correction_reason', v_new ->> 'reason'), new.created_by);
  return null;
end $$;
create trigger t40_approval after insert on public.egg_movements for each row when (new.type <> 'in') execute function app.ask_approval();
create trigger t40_approval after insert on public.medicine_movements for each row when (new.type <> 'used') execute function app.ask_approval();
create trigger t40_approval after insert on public.feed_movements for each row when (new.type <> 'used') execute function app.ask_approval();

create or replace function public.decide_approval(p_approval uuid, p_approve boolean, p_note text default null) returns void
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
  v_today := app.farm_date(v.farm_id);
  if v.action_type = 'stock.adjust' then
    execute format('update public.%I set approval_status = $1 where id = $2', v.target_table)
      using case when p_approve then 'approved' else 'rejected' end, v.target_id;
  elsif p_approve then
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

create or replace function app.block_update() returns trigger language plpgsql set search_path = '' as $$
declare
  v_upkeep text[] := case tg_table_name
    when 'audit_log' then array[]::text[]
    when 'attachments' then array['is_recent', 'upload_status']
    when 'egg_movements' then array['hold_status', 'approval_status']
    when 'medicine_movements' then array['approval_status']
    when 'feed_movements' then array['approval_status']
    when 'vet_consultations' then array['document_status']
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

-- Feeding targets ---------------------------------------------------------------------------------

-- The breed's value at an age: a straight line between two weeks of the guide, nothing outside them.
-- targetAt() in src/domain/health.ts is the same rule for the device.
create function app.target_at(p_breed uuid, p_measure text, p_days numeric) returns numeric
language sql stable security definer set search_path = '' as $$
  with known as (
    select age_week as w, (to_jsonb(t) ->> p_measure)::numeric as v from public.breed_targets t
    where breed_id = p_breed and to_jsonb(t) ->> p_measure is not null)
  select case when a.w = b.w then a.v else a.v + (b.v - a.v) * (p_days / 7.0 - a.w) / (b.w - a.w) end
  from (select * from known where w <= p_days / 7.0 order by w desc limit 1) a,
       (select * from known where w >= p_days / 7.0 order by w limit 1) b
$$;

-- The age in days at which the guide reaches a value, or nothing when it never does.
create function app.target_day(p_breed uuid, p_measure text, p_value numeric) returns integer
language sql stable security definer set search_path = '' as $$
  with known as (
    select age_week as w, (to_jsonb(t) ->> p_measure)::numeric as v from public.breed_targets t
    where breed_id = p_breed and to_jsonb(t) ->> p_measure is not null),
  pairs as (select w, v, lag(w) over (order by w) as w0, lag(v) over (order by w) as v0 from known)
  select round(7 * case when w0 is null or v0 >= p_value then w else w0 + (w - w0) * (p_value - v0) / (v - v0) end)::int
  from pairs where v >= p_value order by w limit 1
$$;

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

-- The feed stock follows the daily record. A correction books the feed again, perhaps of another type.
create function app.book_feed() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_old public.feed_movements;
begin
  select * into v_old from public.feed_movements where id = new.corrects_id;
  if v_old.id is null and (new.feed_type_id is null or coalesce(new.feed_kg, 0) = 0) then
    return null;
  end if;
  insert into public.feed_movements (id, farm_id, feed_type_id, type, kg, batch_id, house_id, move_date, recorded_at, corrects_id, correction_reason, created_by)
  values (new.id, new.farm_id, coalesce(new.feed_type_id, v_old.feed_type_id), 'used',
          case when new.feed_type_id is null then 0 else coalesce(new.feed_kg, 0) end,
          new.batch_id, new.house_id, new.check_date, new.recorded_at, v_old.id, case when v_old.id is not null then new.correction_reason end, new.created_by);
  return null;
end $$;
create trigger t50_feed after insert on public.daily_checks for each row execute function app.book_feed();

-- Alerts ------------------------------------------------------------------------------------------

create table public.alert_rules (
  id         uuid primary key default gen_random_uuid(),
  farm_id    uuid not null references public.farms,
  metric     text not null,
  is_on      boolean not null default true,
  threshold  numeric check (threshold > 0 and threshold <= 100), -- days, percent or points: see the metric
  recipients text[] not null check (cardinality(recipients) > 0 and recipients <@ array['owner', 'manager', 'worker']),
  escalate   boolean not null default false, -- to the owner the next morning, when nobody has acted
  created_at timestamptz not null default now(),
  unique (farm_id, metric)
);

-- The specification's starting values. Escalation beyond late medicine is a guess.
create function app.seed_alert_rules(p_farm uuid) returns void language sql security definer set search_path = '' as $$
  insert into public.alert_rules (farm_id, metric, threshold, recipients, escalate)
  select p_farm, m, t, r, e from (values
    ('vaccination_soon', 7, array['manager'], false), ('vaccination_prep', 1, array['manager', 'worker'], false),
    ('task_due', null::numeric, array['worker'], false), ('window_closing', null, array['manager', 'worker'], false),
    ('medicine_late', null, array['manager'], true), ('record_missing', null, array['manager', 'worker'], false),
    ('high_deaths', null, array['manager', 'owner'], false), ('deaths_doubled', 2, array['manager'], true),
    ('laying_drop', 5, array['manager'], true), ('water_drop', 15, array['manager'], true), ('low_weight', 10, array['manager'], false),
    ('feed_change_soon', 7, array['manager'], false), ('feed_low', 7, array['manager'], true), ('medicine_low', null, array['manager'], false),
    ('medicine_expiring', 30, array['manager'], false), ('withdrawal_ended', null, array['manager'], false),
    ('approval_needed', null, array['owner'], false)) x (m, t, r, e)
  on conflict (farm_id, metric) do nothing
$$;
create function app.farm_created() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.seed_alert_rules(new.id);
  return null;
end $$;
create trigger t50_alert_rules after insert on public.farms for each row execute function app.farm_created();
select app.seed_alert_rules(id) from public.farms;

-- One row per event. params hold everything the text needs, so a message can be written without looking anything up.
create table public.alerts (
  id           uuid primary key default gen_random_uuid(),
  farm_id      uuid not null references public.farms,
  metric       text not null,
  event_key    text not null,
  params       jsonb not null default '{}',
  batch_id     uuid,
  house_id     uuid,
  subject_id   uuid, -- the task, feed type, lot, plan item or request it is about
  raised_at    timestamptz not null default now(),
  escalated_at timestamptz,
  acted_at     timestamptz, -- somebody took it on
  acted_by     uuid,
  resolved_at  timestamptz, -- the reason is gone
  is_recent    boolean not null default true,
  unique (farm_id, event_key)
);
create index alerts_open on public.alerts (farm_id, metric) where resolved_at is null;

-- What each person was told, and the push message that goes with it.
create table public.notifications (
  id         uuid primary key default gen_random_uuid(),
  farm_id    uuid not null references public.farms,
  user_id    uuid not null references public.profiles,
  alert_id   uuid references public.alerts, -- empty for a test message
  kind       text not null default 'alert' check (kind in ('alert', 'escalation', 'test')),
  metric     text not null, -- copied, because a worker's phone does not hold the alerts table
  params     jsonb not null default '{}',
  house_id   uuid,
  created_at timestamptz not null default now(),
  send_after timestamptz not null default now(),
  tries      integer not null default 0,
  sent_at    timestamptz,
  read_at    timestamptz,
  closed_at  timestamptz, -- acted on, or no longer true
  is_recent  boolean not null default true,
  unique (alert_id, user_id, kind)
);
create index notifications_user on public.notifications (user_id);
create index notifications_waiting on public.notifications (send_after) where sent_at is null and closed_at is null;

create table public.push_subscriptions (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null default auth.uid() references public.profiles on delete cascade,
  endpoint     text not null check (endpoint ~ '^https?://' and length(endpoint) <= 1000),
  p256dh       text not null check (length(p256dh) <= 200),
  auth         text not null check (length(auth) <= 100),
  device_label text check (length(device_label) <= 100),
  created_at   timestamptz not null default now(),
  unique (user_id, endpoint) -- two people who share a phone share its address
);

create function app.farm_time(p_farm uuid, p_at timestamptz) returns timestamp language sql stable security definer set search_path = '' as $$
  select p_at at time zone time_zone from public.farms where id = p_farm
$$;

-- Less urgent messages wait for the morning. Many dead birds do not.
create function app.send_time(p_farm uuid, p_metric text, p_now timestamptz) returns timestamptz
language plpgsql stable security definer set search_path = '' as $$
declare
  v_local timestamp := app.farm_time(p_farm, p_now);
  v_hour int := extract(hour from v_local);
  v_morning int := app.setting(p_farm, 'morning_hour');
begin
  if p_metric in ('high_deaths', 'deaths_doubled') or (v_hour >= v_morning and v_hour < app.setting(p_farm, 'quiet_hour')) then
    return p_now;
  end if;
  return (v_local::date + case when v_hour < v_morning then 0 else 1 end + make_interval(hours => v_morning))
    at time zone (select time_zone from public.farms where id = p_farm);
end $$;

-- 'worker' is the person the alert is about, or everyone who works in the house. A farm without a manager tells its owner.
create function app.notify(p_alert public.alerts, p_roles text[], p_kind text, p_person uuid, p_now timestamptz) returns void
language sql security definer set search_path = '' as $$
  insert into public.notifications (farm_id, user_id, alert_id, kind, metric, params, house_id, send_after)
  select p_alert.farm_id, m.user_id, p_alert.id, p_kind, p_alert.metric, p_alert.params, p_alert.house_id, app.send_time(p_alert.farm_id, p_alert.metric, p_now)
  from public.farm_members m
  where m.farm_id = p_alert.farm_id and m.status = 'active' and (
    (m.role_code in ('owner', 'manager') and m.role_code = any (p_roles))
    or (m.role_code = 'owner' and 'manager' = any (p_roles) and not exists (
      select 1 from public.farm_members x where x.farm_id = m.farm_id and x.role_code = 'manager' and x.status = 'active'))
    or ('worker' = any (p_roles) and (m.user_id = p_person or (p_person is null and exists (
      select 1 from public.house_assignments a where a.house_id = p_alert.house_id and a.user_id = m.user_id and a.is_active)))))
  on conflict do nothing
$$;

create function app.raise_alert(p_farm uuid, p_metric text, p_key text, p_params jsonb, p_batch uuid default null, p_house uuid default null,
  p_subject uuid default null, p_person uuid default null, p_now timestamptz default now()) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_rule public.alert_rules;
  v_alert public.alerts;
begin
  select * into v_rule from public.alert_rules where farm_id = p_farm and metric = p_metric and is_on;
  if v_rule.id is null then
    return;
  end if;
  insert into public.alerts (farm_id, metric, event_key, params, batch_id, house_id, subject_id, raised_at)
  values (p_farm, p_metric, p_metric || ':' || p_key,
          p_params || jsonb_strip_nulls(jsonb_build_object('house', (select name from public.houses where id = p_house), 'batch', (select code from public.batches where id = p_batch))),
          p_batch, p_house, p_subject, p_now)
  on conflict (farm_id, event_key) do nothing returning * into v_alert;
  if v_alert.id is not null then
    perform app.notify(v_alert, v_rule.recipients, 'alert', p_person, p_now);
  end if;
end $$;

-- Alerts that cannot wait for the next round: they follow the record itself.
create function app.movement_alert() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_day date := app.farm_date(new.farm_id, new.event_at);
  v_today integer;
  v_before integer;
begin
  select coalesce(sum(quantity) filter (where app.farm_date(farm_id, event_at) = v_day), 0),
         coalesce(sum(quantity) filter (where app.farm_date(farm_id, event_at) = v_day - 2), 0) into v_today, v_before
  from public.bird_movements_effective
  where house_id = new.house_id and batch_id = new.batch_id and type = 'died' and event_at > new.event_at - interval '4 days';
  if 'high_deaths' = any (new.review_flags) then
    perform app.raise_alert(new.farm_id, 'high_deaths', new.house_id || ':' || v_day, jsonb_build_object('count', v_today, 'date', v_day), new.batch_id, new.house_id);
  elsif v_before > 0 and v_today >= app.setting(new.farm_id, 'high_death_min')
     and v_today >= v_before * (select threshold from public.alert_rules where farm_id = new.farm_id and metric = 'deaths_doubled')
     and not exists (select 1 from public.alerts where farm_id = new.farm_id and event_key = 'high_deaths:' || new.house_id || ':' || v_day) then
    perform app.raise_alert(new.farm_id, 'deaths_doubled', new.house_id || ':' || v_day, jsonb_build_object('count', v_today, 'before', v_before, 'date', v_day), new.batch_id, new.house_id);
  end if;
  return null;
end $$;
create trigger t60_alert after insert on public.bird_movements for each row when (new.type = 'died' and new.quantity > 0) execute function app.movement_alert();

create function app.water_alert() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_before numeric := (select max(water_l) from public.daily_checks_effective
                       where house_id = new.house_id and batch_id = new.batch_id and check_date = new.check_date - 1);
  v_drop numeric := round((1 - new.water_l / nullif(v_before, 0)) * 100);
begin
  if v_drop >= (select threshold from public.alert_rules where farm_id = new.farm_id and metric = 'water_drop') then
    perform app.raise_alert(new.farm_id, 'water_drop', new.house_id || ':' || new.check_date,
      jsonb_build_object('percent', v_drop, 'now', new.water_l, 'before', v_before, 'date', new.check_date), new.batch_id, new.house_id);
  end if;
  return null;
end $$;
create trigger t60_alert after insert on public.daily_checks for each row when (new.water_l is not null) execute function app.water_alert();

create function app.weight_alert() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_least numeric := (select app.target_at(b.breed_id, 'weight_g_min', new.sample_date - b.hatch_date) from public.batches b where b.id = new.batch_id);
  v_below numeric := floor((1 - new.average_g / v_least) * 100);
begin
  if v_below >= (select threshold from public.alert_rules where farm_id = new.farm_id and metric = 'low_weight') then
    perform app.raise_alert(new.farm_id, 'low_weight', new.batch_id || ':' || new.sample_date,
      jsonb_build_object('percent', v_below, 'grams', new.average_g, 'date', new.sample_date), new.batch_id, new.house_id);
  end if;
  return null;
end $$;
create trigger t60_alert after insert on public.weight_samples for each row when (new.birds_weighed > 0) execute function app.weight_alert();

create function app.approval_alert() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform app.raise_alert(new.farm_id, 'approval_needed', new.id::text,
      jsonb_build_object('action', new.action_type, 'reason', new.reason, 'person', (select full_name from public.profiles where id = new.requested_by)) || new.payload,
      case when new.target_table = 'batches' then new.target_id end, null, new.id);
  else
    update public.alerts set resolved_at = now() where farm_id = new.farm_id and event_key = 'approval_needed:' || new.id and resolved_at is null;
  end if;
  return null;
end $$;
create trigger t60_alert after insert on public.approvals for each row when (new.status = 'pending') execute function app.approval_alert();
create trigger t61_alert after update on public.approvals for each row when (old.status = 'pending' and new.status <> 'pending') execute function app.approval_alert();

-- Everything that depends on the date and the hour. Doing it again changes nothing.
create function app.check_farm(p_farm uuid, p_now timestamptz) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_day date := app.farm_date(p_farm, p_now);
  v_hour int := extract(hour from app.farm_time(p_farm, p_now));
  v_morning boolean := v_hour >= app.setting(p_farm, 'morning_hour');
  v_evening boolean := v_hour >= app.setting(p_farm, 'evening_hour');
  v_limit jsonb := (select jsonb_object_agg(metric, threshold) from public.alert_rules where farm_id = p_farm);
  v_alert public.alerts;
begin
  -- First what is no longer true.
  update public.alerts a set resolved_at = p_now
  where a.farm_id = p_farm and a.resolved_at is null and case
    when a.metric in ('vaccination_soon', 'vaccination_prep', 'window_closing', 'medicine_late') then
      not exists (select 1 from public.tasks t where t.id = a.subject_id and t.status = 'open')
    when a.metric = 'task_due' then (a.params ->> 'date')::date < v_day or not exists (
      select 1 from public.tasks t where t.farm_id = p_farm and t.assigned_to = a.subject_id and t.status = 'open' and t.due_date = (a.params ->> 'date')::date)
    when a.metric = 'record_missing' then exists (
      select 1 from public.daily_checks c where c.house_id = a.house_id and c.check_date = (a.params ->> 'date')::date)
    when a.metric = 'feed_change_soon' then not exists (select 1 from public.batch_plan_rules r where r.id = a.subject_id and r.status = 'scheduled')
    when a.metric = 'medicine_expiring' then coalesce((select available from public.medicine_stock s where s.lot_id = a.subject_id), 0) <= 0
    when a.metric = 'feed_low' then not exists (select 1 from app.low_feed(p_farm, v_day, (v_limit ->> 'feed_low')::numeric) l where l.feed_type_id = a.subject_id)
    when a.metric = 'medicine_low' then not exists (select 1 from app.low_medicine(p_farm, v_day) l where l.medicine_id = a.subject_id)
    when a.metric = 'approval_needed' then false
    else a.raised_at < p_now - interval '7 days' end; -- an event that has passed

  -- Work from plans and treatments
  perform app.raise_alert(p_farm, 'vaccination_soon', t.source_rule_id::text, jsonb_build_object('title', t.title, 'date', t.due_date), t.batch_id, t.house_id, t.id, null, p_now)
  from public.tasks t where t.farm_id = p_farm and t.status = 'open' and t.type = 'vaccination' and t.source_rule_id is not null
    and t.due_date > v_day + 1 and t.due_date <= v_day + (v_limit ->> 'vaccination_soon')::int;
  perform app.raise_alert(p_farm, 'vaccination_prep', t.id::text, jsonb_build_object('title', t.title, 'date', t.due_date), t.batch_id, t.house_id, t.id, t.assigned_to, p_now)
  from public.tasks t where t.farm_id = p_farm and t.status = 'open' and t.type = 'vaccination'
    and t.due_date > v_day and t.due_date <= v_day + (v_limit ->> 'vaccination_prep')::int;
  if v_morning then
    perform app.raise_alert(p_farm, 'task_due', x.assigned_to || ':' || v_day, jsonb_build_object('count', x.n, 'title', x.title, 'date', v_day), null, null, x.assigned_to, x.assigned_to, p_now)
    from (select assigned_to, count(*) as n, min(title) as title from public.tasks
          where farm_id = p_farm and status = 'open' and due_date = v_day and assigned_to is not null group by assigned_to) x;
    perform app.raise_alert(p_farm, 'window_closing', t.id::text, jsonb_build_object('title', t.title, 'date', t.window_end), t.batch_id, t.house_id, t.id, t.assigned_to, p_now)
    from public.tasks t where t.farm_id = p_farm and t.status = 'open' and t.type = 'vaccination' and t.window_end = v_day and t.due_date < v_day;
  end if;
  if v_evening then
    perform app.raise_alert(p_farm, 'medicine_late', t.id::text, jsonb_build_object('title', t.title, 'date', t.due_date), t.batch_id, t.house_id, t.id, t.assigned_to, p_now)
    from public.tasks t where t.farm_id = p_farm and t.status = 'open' and t.medicine_id is not null and coalesce(t.window_end, t.due_date) <= v_day;
    perform app.raise_alert(p_farm, 'record_missing', p.house_id || ':' || v_day, jsonb_build_object('date', v_day), p.batch_id, p.house_id, null, null, p_now)
    from public.batch_placements p join public.batches b on b.id = p.batch_id and b.status <> 'closed'
    where p.farm_id = p_farm and p.end_date is null and p.start_date <= v_day
      and not exists (select 1 from public.daily_checks c where c.house_id = p.house_id and c.check_date = v_day);
  end if;

  -- Laying: the last full day against three days before it, by batch, so moving hens between houses does not count.
  perform app.raise_alert(p_farm, 'laying_drop', x.batch_id || ':' || (v_day - 1),
    jsonb_build_object('points', round(x.drop, 1), 'now', round(x.eggs * 100.0 / x.live), 'before', round(x.eggs_before * 100.0 / x.live), 'date', v_day - 1), x.batch_id, null, null, null, p_now)
  from (
    select e.batch_id, l.live, e.eggs, e.eggs_before, (e.eggs_before - e.eggs) * 100.0 / l.live as drop
    from (select batch_id, coalesce(sum(good + broken + dirty) filter (where app.farm_date(farm_id, collected_at) = v_day - 1), 0) as eggs,
                 coalesce(sum(good + broken + dirty) filter (where app.farm_date(farm_id, collected_at) = v_day - 4), 0) as eggs_before
          from public.egg_collections_effective where farm_id = p_farm and collected_at > p_now - interval '6 days' group by batch_id) e
    join public.batches b on b.id = e.batch_id and b.status <> 'closed'
    join (select batch_id, sum(live_birds) as live from public.house_live_counts where farm_id = p_farm group by batch_id) l on l.batch_id = e.batch_id and l.live > 0
    where e.eggs > 0 -- no eggs at all means nobody recorded them yet
  ) x
  where x.drop >= (v_limit ->> 'laying_drop')::numeric
    and not exists (select 1 from public.alerts a where a.farm_id = p_farm and a.metric = 'laying_drop' and a.batch_id = x.batch_id and a.raised_at > p_now - interval '3 days');

  -- Feed: an age rule has its date. A weight or laying rule is likely when the breed guide gets there.
  perform app.raise_alert(p_farm, 'feed_change_soon', x.id::text, jsonb_build_object('title', x.title, 'date', x.likely), x.batch_id, null, x.id, null, p_now)
  from (
    select r.id, r.batch_id, r.copied_rule ->> 'title' as title, coalesce(r.due_date, b.hatch_date + app.target_day(b.breed_id,
             case r.copied_rule ->> 'trigger' when 'weight_g' then 'weight_g_min' else 'laying_pct' end, (r.copied_rule ->> 'value')::numeric)) as likely
    from public.batch_plan_rules r join public.batches b on b.id = r.batch_id and b.status <> 'closed'
    where r.farm_id = p_farm and r.status = 'scheduled' and r.copied_rule ->> 'action' = 'feed_change'
  ) x where x.likely <= v_day + (v_limit ->> 'feed_change_soon')::int;

  -- Stock: once, until something new is received.
  perform app.raise_alert(p_farm, 'feed_low', l.feed_type_id || ':' || coalesce(l.last_received::text, 'never'),
    jsonb_build_object('title', l.name, 'left', round(l.available), 'days', l.days), null, null, l.feed_type_id, null, p_now)
  from app.low_feed(p_farm, v_day, (v_limit ->> 'feed_low')::numeric) l;
  perform app.raise_alert(p_farm, 'medicine_low', l.medicine_id || ':' || coalesce(l.last_received::text, 'never'),
    jsonb_build_object('title', l.name, 'left', l.usable, 'unit', l.unit), null, null, l.medicine_id, null, p_now)
  from app.low_medicine(p_farm, v_day) l;
  perform app.raise_alert(p_farm, 'medicine_expiring', l.id::text, jsonb_build_object('title', m.name, 'lot', l.lot_number, 'date', l.expiry_date), null, null, l.id, null, p_now)
  from public.medicine_lots l join public.medicines m on m.id = l.medicine_id join public.medicine_stock s on s.lot_id = l.id and s.available > 0
  where l.farm_id = p_farm and l.expiry_date <= v_day + (v_limit ->> 'medicine_expiring')::int;

  if v_morning then
    perform app.raise_alert(p_farm, 'withdrawal_ended', t.id || ':' || w.what, jsonb_build_object('title', m.name, 'what', w.what), t.batch_id, null, t.id, null, p_now)
    from public.treatments t join public.medicines m on m.id = t.medicine_id join public.batches b on b.id = t.batch_id and b.status <> 'closed'
    cross join lateral (values ('eggs', t.egg_withdrawal_days, t.egg_withdrawal_end), ('meat', t.meat_withdrawal_days, t.meat_withdrawal_end)) w (what, days, last_day)
    where t.farm_id = p_farm and t.status <> 'cancelled' and w.days > 0 and w.last_day between v_day - 3 and v_day - 1;

    -- One step up: whatever was raised before today and nobody took on goes to the owner.
    for v_alert in
      update public.alerts a set escalated_at = p_now from public.alert_rules r
      where a.farm_id = p_farm and r.farm_id = p_farm and r.metric = a.metric and r.is_on and r.escalate
        and a.acted_at is null and a.resolved_at is null and a.escalated_at is null and app.farm_date(p_farm, a.raised_at) < v_day
      returning a.*
    loop
      perform app.notify(v_alert, array['owner'], 'escalation', null, p_now);
    end loop;
  end if;
end $$;

-- Stock ÷ average daily use over the last 7 full days, or over fewer when the feed is newer than that.
create function app.low_feed(p_farm uuid, p_day date, p_days numeric)
returns table (feed_type_id uuid, name text, available numeric, days integer, last_received uuid)
language sql stable security definer set search_path = '' as $$
  select f.id, f.name, coalesce(s.available_kg, 0), greatest(0, floor(coalesce(s.available_kg, 0) / u.per_day))::int,
         (select m.id from public.feed_movements m where m.feed_type_id = f.id and m.type = 'received' order by m.received_at desc, m.id limit 1)
  from public.feed_types f
  join (select m.feed_type_id, sum(m.kg) / greatest(1, p_day - min(m.move_date)) as per_day from public.feed_movements_effective m
        where m.farm_id = p_farm and m.type = 'used' and m.kg > 0 and m.move_date between p_day - 7 and p_day - 1 group by m.feed_type_id) u on u.feed_type_id = f.id
  left join public.feed_stock s on s.feed_type_id = f.id
  where f.farm_id = p_farm and coalesce(s.available_kg, 0) < u.per_day * p_days
$$;

-- Below the farm's own limit, or nothing left for work that is already planned.
create function app.low_medicine(p_farm uuid, p_day date)
returns table (medicine_id uuid, name text, unit text, usable numeric, last_received uuid)
language sql stable security definer set search_path = '' as $$
  select m.id, m.name, m.unit, x.usable,
         (select v.id from public.medicine_movements v join public.medicine_lots l on l.id = v.lot_id
          where l.medicine_id = m.id and v.type = 'received' order by v.received_at desc, v.id limit 1)
  from public.medicines m
  cross join lateral (select greatest(0, coalesce(sum(s.available), 0)) as usable from public.medicine_lots l join public.medicine_stock s on s.lot_id = l.id
                      where l.medicine_id = m.id and l.expiry_date >= p_day) x
  where m.farm_id = p_farm and (x.usable < m.min_stock or (x.usable = 0 and exists (
    select 1 from public.tasks t where t.medicine_id = m.id and t.status = 'open' and t.due_date >= p_day)))
$$;

-- Runs every minute. A farm where nobody recorded anything for two weeks is left alone.
create function app.check_alerts() returns void language plpgsql security definer set search_path = '' as $$
declare v_farm uuid;
begin
  for v_farm in select f.id from public.farms f where exists (
    select 1 from public.daily_checks c where c.farm_id = f.id and c.received_at > now() - interval '14 days')
  loop
    begin
      perform app.check_farm(v_farm, now());
    exception when others then
      raise warning 'Alerts of farm % failed: %', v_farm, sqlerrm; -- the other farms still get theirs
    end;
  end loop;
end $$;

create function app.tidy_alerts() returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.alerts set is_recent = false where is_recent and raised_at < now() - interval '30 days' and (resolved_at is not null or acted_at is not null);
  update public.notifications set is_recent = false where is_recent and created_at < now() - interval '30 days';
  delete from cron.job_run_details where end_time < now() - interval '3 days';
end $$;
create index daily_checks_received on public.daily_checks (farm_id, received_at);
select cron.schedule('check-alerts', '* * * * *', 'select app.check_alerts()');
select cron.schedule('tidy-alerts', '20 1 * * *', 'select app.tidy_alerts()');

-- The first person to take an alert on is the one it names.
create function app.check_acted() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    new.acted_at := case when old.acted_at is null and new.acted_at is not null then least(new.acted_at, now()) else old.acted_at end;
    new.acted_by := case when old.acted_at is null and new.acted_at is not null then auth.uid() else old.acted_by end;
  end if;
  return new;
end $$;
create trigger t20_check before update on public.alerts for each row execute function app.check_acted();

create function app.close_notifications() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.notifications set closed_at = now() where alert_id = new.id and closed_at is null;
  return null;
end $$;
create trigger t50_close after update on public.alerts for each row
  when ((new.acted_at is not null and old.acted_at is null) or (new.resolved_at is not null and old.resolved_at is null)) execute function app.close_notifications();

-- Push messages -----------------------------------------------------------------------------------

create function public.save_push(p_endpoint text, p_p256dh text, p_auth text, p_label text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, device_label)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, left(p_label, 100))
  on conflict (user_id, endpoint) do update set p256dh = excluded.p256dh, auth = excluded.auth, device_label = excluded.device_label;
end $$;

create function public.drop_push(p_endpoint text) returns void language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where user_id = auth.uid() and endpoint = p_endpoint
$$;

create function public.test_push(p_farm uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_member(p_farm) then
    raise exception 'You are not in this farm' using errcode = '42501';
  end if;
  if exists (select 1 from public.notifications where user_id = auth.uid() and kind = 'test' and created_at > now() - interval '10 seconds') then
    return;
  end if;
  insert into public.notifications (farm_id, user_id, kind, metric) values (p_farm, auth.uid(), 'test', 'test');
end $$;

-- For the sender only. A message already read in the app, or no longer true, is not sent. After four tries or six hours it is given up.
create function public.claim_pushes() returns table (id uuid, endpoint text, p256dh text, auth text, payload jsonb)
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
         jsonb_build_object('id', t.id, 'kind', t.kind, 'metric', t.metric, 'params', t.params, 'language', p.language)
  from taken t join public.push_subscriptions s on s.user_id = t.user_id join public.profiles p on p.id = t.user_id
$$;

create function public.finish_pushes(p_sent uuid[], p_gone text[]) returns void language sql security definer set search_path = '' as $$
  update public.notifications set sent_at = now() where id = any (p_sent) and sent_at is null;
  delete from public.push_subscriptions where endpoint = any (p_gone);
$$;

-- Standard triggers and access ----------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['feed_types', 'feed_movements'] loop
    execute format('create trigger t10_stamp before insert on public.%I for each row execute function app.stamp()', t);
  end loop;
  foreach t in array array['feed_types', 'feed_movements', 'alert_rules'] loop
    execute format('create trigger t90_audit after insert or update on public.%I for each row execute function app.audit()', t);
  end loop;
  foreach t in array array['feed_types', 'feed_movements', 'alert_rules', 'alerts', 'notifications'] loop
    execute format('create trigger t00_no_delete before delete on public.%I for each row execute function app.block_delete()', t);
    execute format('revoke delete, truncate on public.%I from service_role', t);
  end loop;
  foreach t in array array['feed_types', 'feed_movements', 'alert_rules', 'alerts', 'notifications', 'push_subscriptions'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;
create trigger t00_no_update before update on public.feed_movements for each row execute function app.block_update();
create trigger t20_check before insert on public.feed_movements for each row execute function app.check_feed_movement();
create trigger t90_audit after update of acted_at on public.alerts for each row when (new.acted_at is distinct from old.acted_at) execute function app.audit();

revoke execute on function public.save_push(text, text, text, text), public.drop_push(text), public.test_push(uuid),
  public.claim_pushes(), public.finish_pushes(uuid[], text[]) from public, anon, authenticated;
grant execute on function public.save_push(text, text, text, text), public.drop_push(text), public.test_push(uuid) to authenticated;
grant execute on function public.claim_pushes(), public.finish_pushes(uuid[], text[]) to service_role;

revoke all on public.feed_types, public.feed_movements, public.alert_rules, public.alerts, public.notifications, public.push_subscriptions from anon, authenticated;
grant select, insert on public.feed_types, public.feed_movements to authenticated;
grant select on public.feed_movements_effective, public.feed_stock, public.alert_rules, public.alerts, public.notifications, public.push_subscriptions to authenticated;
grant update (name, stage, bag_weight_kg) on public.feed_types to authenticated;
grant update (is_on, threshold, recipients, escalate) on public.alert_rules to authenticated;
grant update (acted_at) on public.alerts to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant update (min_stock) on public.medicines to authenticated;

create policy read on public.feed_types for select to authenticated using (app.is_member(farm_id));
create policy add on public.feed_types for insert to authenticated with check (app.has_perm(farm_id, 'house.manage'));
create policy edit on public.feed_types for update to authenticated
  using (app.has_perm(farm_id, 'house.manage')) with check (app.has_perm(farm_id, 'house.manage'));
create policy read on public.feed_movements for select to authenticated using (app.has_perm(farm_id, 'house.all'));
create policy add on public.feed_movements for insert to authenticated with check (
  type <> 'used' and created_by = (select auth.uid()) and app.plausible_time(recorded_at) and app.has_perm(farm_id, 'stock.adjust'));
create policy read on public.alert_rules for select to authenticated using (app.has_perm(farm_id, 'house.all'));
create policy edit on public.alert_rules for update to authenticated
  using (app.has_perm(farm_id, 'alerts.manage')) with check (app.has_perm(farm_id, 'alerts.manage'));
create policy read on public.alerts for select to authenticated using (app.has_perm(farm_id, 'house.all'));
create policy act on public.alerts for update to authenticated
  using (app.has_perm(farm_id, 'house.manage')) with check (app.has_perm(farm_id, 'house.manage'));
create policy read on public.notifications for select to authenticated using (user_id = (select auth.uid()) and app.is_member(farm_id));
create policy seen on public.notifications for update to authenticated
  using (user_id = (select auth.uid()) and app.is_member(farm_id)) with check (user_id = (select auth.uid()));
create policy read on public.push_subscriptions for select to authenticated using (user_id = (select auth.uid()));

alter publication powersync add table
  public.feed_types, public.feed_movements, public.alert_rules, public.alerts, public.notifications;
