-- Phones stay small as the farm grows. Three layers:
--   1. Always on the phone: farm setup, open batches, the last 30 days of stock records and farm care, and the
--      stock balances below, so a phone never adds up years of movements.
--   2. On demand: older months and closed batches, downloaded when a page asks for them (older_records and
--      batch_history in powersync/sync-streams.yaml) and dropped from the phone a few days after.
--   3. Online only: reports and long-range figures, as before.

-- How many days of records every phone keeps. Workers keep history_days of their own houses' daily records.
create or replace function app.setting(p_farm uuid, p_key text) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select (f.settings ->> p_key)::numeric from public.farms f where f.id = p_farm),
    case p_key
      when 'high_death_pct' then 0.5
      when 'high_death_multiplier' then 2
      when 'high_death_min' then 3
      when 'history_days' then 14
      when 'phone_days' then 30
      when 'low_feed_pct' then 10
      when 'stock_adjust_pct' then 5
      when 'stock_adjust_feed_kg' then 50
      when 'stock_adjust_eggs' then 60
      when 'morning_hour' then 6
      when 'evening_hour' then 18
      when 'quiet_hour' then 21
    end)
$$;

-- Stock balances ------------------------------------------------------------------------------------

-- One row for each farm's egg store, each feed and each medicine lot. The server keeps them in step with the
-- movements, in the same transaction, so a phone gets a balance and the movements it covers together. A phone
-- adds only what it recorded itself and has not uploaded yet (src/domain/eggs.ts, feed.ts, src/data/health.ts).
create table public.stock_balances (
  id         text primary key, -- kind:item, the item being the farm, the feed or the lot
  farm_id    uuid not null references public.farms,
  kind       text not null check (kind in ('eggs', 'feed', 'medicine')),
  item_id    uuid not null,
  available  double precision not null default 0,
  on_hold    double precision not null default 0, -- eggs only
  updated_at timestamptz not null default now()
);
alter table public.stock_balances enable row level security;
revoke all on public.stock_balances from anon, authenticated;
grant select on public.stock_balances to authenticated;
create policy read on public.stock_balances for select to authenticated using (app.has_perm(farm_id, 'house.all'));
alter publication powersync add table public.stock_balances;

-- Worked out again from the stock views, which hold the counting rules. One at a time for each item: the
-- second transaction waits, then reads the first one's rows.
create function app.refresh_stock(p_farm uuid, p_kind text, p_item uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_available double precision;
  v_on_hold double precision := 0;
begin
  perform pg_advisory_xact_lock(hashtextextended('stock:' || p_kind || ':' || p_item, 0));
  if p_kind = 'eggs' then
    select available, on_hold into v_available, v_on_hold from public.egg_store where farm_id = p_farm;
  elsif p_kind = 'feed' then
    select available_kg into v_available from public.feed_stock where feed_type_id = p_item;
  else
    select available into v_available from public.medicine_stock where lot_id = p_item;
  end if;
  insert into public.stock_balances as b (id, farm_id, kind, item_id, available, on_hold)
  values (p_kind || ':' || p_item, p_farm, p_kind, p_item, coalesce(v_available, 0), coalesce(v_on_hold, 0))
  on conflict (id) do update set available = excluded.available, on_hold = excluded.on_hold, updated_at = now()
  where (b.available, b.on_hold) is distinct from (excluded.available, excluded.on_hold);
end $$;

-- The items whose stock the changed rows touch: their own, and that of the records they correct, which may be
-- another feed or lot.
create function app.stock_touched(p_table text, p_rows jsonb) returns table (farm_id uuid, item uuid)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_key text := case p_table when 'egg_movements' then 'farm_id' when 'feed_movements' then 'feed_type_id' else 'lot_id' end;
begin
  return query execute format(
    'select distinct farm_id, item from (
       select (r ->> ''farm_id'')::uuid as farm_id, (r ->> %1$L)::uuid as item from jsonb_array_elements($1) r
       union all
       select o.farm_id, (to_jsonb(o) ->> %1$L)::uuid from public.%2$I o
       where o.id in (select (r ->> ''corrects_id'')::uuid from jsonb_array_elements($1) r)) x
     where item is not null order by item', v_key, p_table) using p_rows;
end $$;

create function app.stock_kind(p_table text) returns text language sql immutable set search_path = '' as $$
  select case p_table when 'egg_movements' then 'eggs' when 'feed_movements' then 'feed' else 'medicine' end
$$;

create function app.stock_added() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.refresh_stock(t.farm_id, app.stock_kind(tg_table_name), t.item)
  from app.stock_touched(tg_table_name, (select jsonb_agg(to_jsonb(n)) from new_rows n)) t;
  return null;
end $$;

-- Movements change only by a hold, an approval, or being moved off phones. The last changes no stock.
create function app.stock_changed() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.refresh_stock(t.farm_id, app.stock_kind(tg_table_name), t.item)
  from app.stock_touched(tg_table_name, (
    select jsonb_agg(to_jsonb(n)) from new_rows n join old_rows o on o.id = n.id
    where to_jsonb(n) - 'is_recent' is distinct from to_jsonb(o) - 'is_recent')) t;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['egg_movements', 'feed_movements', 'medicine_movements'] loop
    execute format('create trigger t95_stock_added after insert on public.%I referencing new table as new_rows
                    for each statement execute function app.stock_added()', t);
    execute format('create trigger t95_stock_changed after update on public.%I referencing new table as new_rows old table as old_rows
                    for each statement execute function app.stock_changed()', t);
  end loop;
end $$;

-- Every egg store, feed and lot starts with its balance, also those that never moved.
select app.refresh_stock(id, 'eggs', id) from public.farms;
select app.refresh_stock(farm_id, 'feed', id) from public.feed_types;
select app.refresh_stock(farm_id, 'medicine', id) from public.medicine_lots;

-- Recent records and months ----------------------------------------------------------------------------

alter table public.egg_movements add column is_recent boolean not null default true;
alter table public.feed_movements add column is_recent boolean not null default true;
alter table public.medicine_movements add column is_recent boolean not null default true;

-- The month of the record on the farm, as YYYY-MM: a phone asks for older records one month at a time.
do $$
declare t text;
begin
  foreach t in array array['egg_movements', 'feed_movements', 'medicine_movements', 'cleaning_records', 'manure_records', 'litter_records'] loop
    execute format('alter table public.%I add column history_month text', t);
  end loop;
end $$;

create function app.record_day(p_row jsonb) returns date language sql stable security definer set search_path = '' as $$
  select coalesce((p_row ->> 'moved_on')::date, (p_row ->> 'move_date')::date, (p_row ->> 'cleaned_on')::date,
                  (p_row ->> 'removed_on')::date, (p_row ->> 'done_on')::date, app.farm_date((p_row ->> 'farm_id')::uuid, (p_row ->> 'recorded_at')::timestamptz))
$$;

-- After the server has set the record's day (t15_day, t20_check).
create function app.stamp_month() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.history_month := to_char(app.record_day(to_jsonb(new)), 'YYYY-MM');
  return new;
end $$;

-- Rows of the past get theirs without passing the rules for changes, and without a line in the audit log.
set session_replication_role = replica;
update public.egg_movements set history_month = to_char(moved_on, 'YYYY-MM');
update public.feed_movements set history_month = to_char(move_date, 'YYYY-MM');
update public.medicine_movements set history_month = to_char(app.farm_date(farm_id, recorded_at), 'YYYY-MM');
update public.cleaning_records set history_month = to_char(cleaned_on, 'YYYY-MM');
update public.manure_records m set history_month = to_char(app.record_day(to_jsonb(m)), 'YYYY-MM');
update public.litter_records l set history_month = to_char(app.record_day(to_jsonb(l)), 'YYYY-MM');
set session_replication_role = origin;

do $$
declare t text;
begin
  foreach t in array array['egg_movements', 'feed_movements', 'medicine_movements', 'cleaning_records', 'manure_records', 'litter_records'] loop
    execute format('alter table public.%I alter column history_month set not null', t);
    execute format('create trigger t30_month before insert on public.%I for each row execute function app.stamp_month()', t);
    execute format('create index %I on public.%I (farm_id, history_month)', t || '_month', t);
  end loop;
end $$;

-- is_recent is the one field the server may still change on these.
create or replace function app.block_update() returns trigger language plpgsql set search_path = '' as $$
declare
  v_upkeep text[] := case tg_table_name
    when 'audit_log' then array[]::text[]
    when 'attachments' then array['is_recent', 'upload_status']
    when 'egg_movements' then array['hold_status', 'approval_status', 'is_recent']
    when 'medicine_movements' then array['approval_status', 'is_recent']
    when 'feed_movements' then array['approval_status', 'is_recent']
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

-- Every hour. A change that waits for the owner stays on phones until it is decided.
create function app.refresh_phone_windows() returns void language sql security definer set search_path = '' as $$
  update public.egg_movements set is_recent = false
  where is_recent and approval_status <> 'pending' and moved_on < app.farm_date(farm_id) - app.setting(farm_id, 'phone_days')::int;
  update public.feed_movements set is_recent = false
  where is_recent and approval_status <> 'pending' and move_date < app.farm_date(farm_id) - app.setting(farm_id, 'phone_days')::int;
  update public.medicine_movements set is_recent = false
  where is_recent and approval_status <> 'pending'
    and app.farm_date(farm_id, recorded_at) < app.farm_date(farm_id) - app.setting(farm_id, 'phone_days')::int;
$$;
select cron.schedule('refresh-phone', '25 * * * *', 'select app.refresh_phone_windows()');
select app.refresh_phone_windows();

-- Farm care follows the same 30 days now, for everyone: workers see it for their own houses only.
create or replace function app.refresh_care_windows() returns void language sql security definer set search_path = '' as $$
  update public.manure_records set is_recent = false
  where is_recent and removed_on < app.farm_date(farm_id) - app.setting(farm_id, 'phone_days')::int;
  update public.litter_records set is_recent = false
  where is_recent and app.farm_date(farm_id, recorded_at) < app.farm_date(farm_id) - app.setting(farm_id, 'phone_days')::int;
  update public.cleaning_records c set is_recent = false from public.houses h
  where h.id = c.house_id and c.is_recent and c.cleaned_on < app.farm_date(c.farm_id) - app.setting(c.farm_id, 'phone_days')::int
    and (h.status = 'occupied' or c.cleaned_on < h.empty_since);
  update public.visitors set is_recent = false where is_recent and entered_at < now() - interval '90 days';
$$;
-- Records that left phones after 14 days come back for the rest of the 30.
update public.manure_records set is_recent = true
where not is_recent and removed_on >= app.farm_date(farm_id) - app.setting(farm_id, 'phone_days')::int;
update public.litter_records set is_recent = true
where not is_recent and app.farm_date(farm_id, recorded_at) >= app.farm_date(farm_id) - app.setting(farm_id, 'phone_days')::int;
update public.cleaning_records set is_recent = true
where not is_recent and cleaned_on >= app.farm_date(farm_id) - app.setting(farm_id, 'phone_days')::int;
