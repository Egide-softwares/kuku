-- Stage 5: manure, litter, cleaning and visitors. Insert-only events, like every field record. A correction is
-- a new row, and one with `cancelled` takes the original back.

-- Houses: when the last batch left --------------------------------------------------------------------

-- Kept by the server. A worker's phone holds no past placements, but has to know which cleaning still counts.
alter table public.houses add column empty_since date, add column last_batch_id uuid;

-- The steps between two batches. Guess: the specification asks for a checklist without naming its items.
-- src/domain/cleaning.ts holds the same list.
create function app.cleaning_steps() returns jsonb language sql immutable set search_path = '' as $$
  select '["litter_out", "washed", "water_lines", "repaired", "disinfected", "dried"]'::jsonb
$$;

create table public.cleaning_records (
  id                uuid primary key,
  farm_id           uuid not null references public.farms,
  house_id          uuid not null,
  cleaned_on        date not null, -- the farm's date, set by the server
  checklist         jsonb not null check (jsonb_typeof(checklist) = 'array'), -- the steps done this time
  product           text check (length(product) <= 200),
  dilution          text check (length(dilution) <= 200),
  done_by           uuid not null,
  remarks           text check (length(remarks) <= 2000),
  cancelled         boolean not null default false,
  review_flags      text[] not null default '{}',
  recorded_at       timestamptz not null,
  received_at       timestamptz not null default now(),
  corrects_id       uuid references public.cleaning_records,
  correction_reason text,
  is_recent         boolean not null default true,
  created_by        uuid not null default auth.uid(),
  created_at        timestamptz not null default now(),
  foreign key (farm_id, house_id) references public.houses (farm_id, id),
  foreign key (farm_id, done_by) references public.farm_members (farm_id, user_id),
  constraint known_steps check (checklist <@ app.cleaning_steps() and jsonb_array_length(checklist) > 0),
  constraint disinfection_names_product check (
    not checklist @> '["disinfected"]' or (coalesce(length(trim(product)), 0) > 0 and coalesce(length(trim(dilution)), 0) > 0))
);

create table public.manure_records (
  id                uuid primary key,
  farm_id           uuid not null references public.farms,
  house_id          uuid not null,
  batch_id          uuid, -- whose manure it is, set by the server
  removed_on        date not null,
  quantity          numeric not null check (quantity > 0 and quantity < 1000000),
  unit              text not null check (unit in ('bags', 'kg')),
  storage           text check (length(storage) <= 200),
  destination       text check (destination in ('own_crops', 'given_away', 'collected')), -- empty while it is stored
  cancelled         boolean not null default false,
  review_flags      text[] not null default '{}',
  recorded_at       timestamptz not null,
  received_at       timestamptz not null default now(),
  corrects_id       uuid references public.manure_records,
  correction_reason text,
  is_recent         boolean not null default true,
  created_by        uuid not null default auth.uid(),
  created_at        timestamptz not null default now(),
  foreign key (farm_id, house_id) references public.houses (farm_id, id),
  foreign key (farm_id, batch_id) references public.batches (farm_id, id)
);

create table public.litter_records (
  id                uuid primary key,
  farm_id           uuid not null references public.farms,
  house_id          uuid not null,
  batch_id          uuid, -- the birds standing on it, set by the server
  action            text not null check (action in ('added', 'changed', 'topped_up', 'checked')),
  material          text check (length(material) <= 200),
  condition         text check (condition in ('dry', 'damp', 'wet')),
  cancelled         boolean not null default false,
  review_flags      text[] not null default '{}',
  recorded_at       timestamptz not null,
  received_at       timestamptz not null default now(),
  corrects_id       uuid references public.litter_records,
  correction_reason text,
  is_recent         boolean not null default true,
  created_by        uuid not null default auth.uid(),
  created_at        timestamptz not null default now(),
  foreign key (farm_id, house_id) references public.houses (farm_id, id),
  foreign key (farm_id, batch_id) references public.batches (farm_id, id),
  constraint a_check_has_a_result check (action <> 'checked' or condition is not null)
);

-- Personal data. Managers read it, and people who recorded a visit read that one. Never the viewer.
create table public.visitors (
  id                     uuid primary key,
  farm_id                uuid not null references public.farms,
  name                   text not null check (length(trim(name)) between 1 and 120),
  purpose                text not null check (length(trim(purpose)) between 1 and 200),
  recent_poultry_contact boolean not null,
  entered_at             timestamptz not null,
  house_ids              uuid[] not null default '{}', -- empty: stayed outside the houses
  cancelled              boolean not null default false,
  review_flags           text[] not null default '{}',
  recorded_at            timestamptz not null,
  received_at            timestamptz not null default now(),
  corrects_id            uuid references public.visitors,
  correction_reason      text,
  is_recent              boolean not null default true,
  created_by             uuid not null default auth.uid(),
  created_at             timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['cleaning_records', 'manure_records', 'litter_records', 'visitors'] loop
    execute format('alter table public.%I add constraint only_a_correction_cancels check (corrects_id is not null or not cancelled)', t);
    execute format('alter table public.%I add constraint correction_needs_reason check (corrects_id is null or coalesce(length(trim(correction_reason)), 0) > 0)', t);
    execute format('create unique index %I on public.%I (corrects_id) where corrects_id is not null', 'one_correction_per_' || t, t);
    execute format('create index %I on public.%I (farm_id, recorded_at)', t || '_farm', t);
    execute format('create trigger t00_no_delete before delete on public.%I for each row execute function app.block_delete()', t);
    execute format('create trigger t00_no_update before update on public.%I for each row execute function app.block_update()', t);
    execute format('create trigger t10_stamp before insert on public.%I for each row execute function app.stamp()', t);
    execute format('create trigger t90_audit after insert or update on public.%I for each row execute function app.audit()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('revoke delete, truncate on public.%I from service_role', t);
    execute format('grant select, insert on public.%I to authenticated', t);
  end loop;
end $$;
create index cleaning_records_house on public.cleaning_records (house_id, cleaned_on);

-- Checks ----------------------------------------------------------------------------------------------

create function app.check_care_record() returns trigger language plpgsql security definer set search_path = '' as $$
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
    new.cleaned_on := coalesce((v_old ->> 'cleaned_on')::date, v_day);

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
    new.batch_id := (select batch_id from public.batch_placements where house_id = new.house_id and start_date <= v_day and (end_date is null or end_date > v_day)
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

-- How many different steps were done in a house since the last batch left it. src/domain/cleaning.ts counts the same way.
create function app.cleaning_done(p_house uuid) returns integer language sql stable security definer set search_path = '' as $$
  select count(distinct s)::int
  from public.houses h join public.cleaning_records c on c.house_id = h.id cross join jsonb_array_elements_text(c.checklist) s
  where h.id = p_house and not c.cancelled and (h.empty_since is null or c.cleaned_on >= h.empty_since)
    and not exists (select 1 from public.cleaning_records x where x.corrects_id = c.id)
$$;

-- A house nobody has used yet needs no cleaning, and neither does one the same batch comes back to.
create function app.needs_cleaning(p_house uuid, p_batch uuid default null) returns boolean
language sql stable security definer set search_path = '' as $$
  select h.empty_since is not null and h.last_batch_id is distinct from p_batch
     and app.cleaning_done(h.id) < jsonb_array_length(app.cleaning_steps())
  from public.houses h where h.id = p_house
$$;

create or replace function app.check_placement() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Taking turns with cleaning records of this house, which may be corrected at the same moment.
  perform pg_advisory_xact_lock(hashtextextended(new.house_id::text, 0));
  if exists (select 1 from public.batches where id = new.batch_id and status = 'closed') then
    raise exception 'This batch is closed' using errcode = 'PF005';
  end if;
  if exists (select 1 from public.houses where id = new.house_id and status = 'out_of_use') then
    raise exception 'This house is out of use' using errcode = 'PF006';
  end if;
  if app.needs_cleaning(new.house_id, new.batch_id) then
    raise exception 'This house has not been cleaned since the last batch' using errcode = 'PF025';
  end if;
  return new;
end $$;

create or replace function app.sync_house_status() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_last public.batch_placements;
begin
  if exists (select 1 from public.batch_placements where house_id = new.house_id and end_date is null) then
    update public.houses set status = 'occupied', empty_since = null, last_batch_id = null where id = new.house_id;
  else
    select * into v_last from public.batch_placements where house_id = new.house_id order by end_date desc, start_date desc, created_at desc limit 1;
    update public.houses set status = case when status = 'occupied' then 'cleaning' else status end, empty_since = v_last.end_date, last_batch_id = v_last.batch_id
    where id = new.house_id;
  end if;
  return null;
end $$;

-- "Ready" is earned with the checklist, not chosen.
create function app.check_house_status() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('empty', 'ready', 'cleaning') and new.empty_since is not null then
    new.status := case when app.cleaning_done(new.id) < jsonb_array_length(app.cleaning_steps()) then 'cleaning' else 'ready' end;
  end if;
  return new;
end $$;

create function app.house_cleaned() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_status text := case when app.cleaning_done(new.house_id) < jsonb_array_length(app.cleaning_steps()) then 'cleaning' else 'ready' end;
begin
  update public.houses set status = v_status
  where id = new.house_id and status in ('empty', 'ready', 'cleaning') and status <> v_status and empty_since is not null;
  return null;
end $$;

update public.houses h set empty_since = p.end_date, last_batch_id = p.batch_id
from (select distinct on (house_id) house_id, batch_id, end_date from public.batch_placements
      order by house_id, (end_date is null) desc, end_date desc, start_date desc) p
where p.house_id = h.id and p.end_date is not null;
update public.houses set status = 'cleaning' where empty_since is not null and status in ('empty', 'ready');

create trigger t30_status before update on public.houses for each row execute function app.check_house_status();
create trigger t50_status after insert on public.cleaning_records for each row execute function app.house_cleaned();
create trigger t20_check before insert on public.cleaning_records for each row execute function app.check_care_record();
create trigger t20_check before insert on public.manure_records for each row execute function app.check_care_record();
create trigger t20_check before insert on public.litter_records for each row execute function app.check_care_record();
create trigger t20_check before insert on public.visitors for each row execute function app.check_care_record();

-- History on phones -----------------------------------------------------------------------------------

-- Its own job, after refresh-windows. Cleaning stays for as long as it still decides whether a batch may come in.
-- Guess: visits stay 90 days on phones, long enough to trace an illness back.
create function app.refresh_care_windows() returns void language sql security definer set search_path = '' as $$
  update public.manure_records set is_recent = false
  where is_recent and removed_on < app.farm_date(farm_id) - app.setting(farm_id, 'history_days')::int;
  update public.litter_records set is_recent = false
  where is_recent and app.farm_date(farm_id, recorded_at) < app.farm_date(farm_id) - app.setting(farm_id, 'history_days')::int;
  update public.cleaning_records c set is_recent = false from public.houses h
  where h.id = c.house_id and c.is_recent and c.cleaned_on < app.farm_date(c.farm_id) - app.setting(c.farm_id, 'history_days')::int
    and (h.status = 'occupied' or c.cleaned_on < h.empty_since);
  update public.visitors set is_recent = false where is_recent and entered_at < now() - interval '90 days';
$$;
select cron.schedule('refresh-care', '10 * * * *', 'select app.refresh_care_windows()');

-- Access ----------------------------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['cleaning_records', 'manure_records', 'litter_records'] loop
    execute format('create policy read on public.%I for select to authenticated using (app.can_see_house(farm_id, house_id))', t);
    execute format('create policy add on public.%I for insert to authenticated with check (app.can_record(farm_id, house_id, created_by, recorded_at))', t);
  end loop;
end $$;
create policy read on public.visitors for select to authenticated using (
  app.has_perm(farm_id, 'house.manage') or (created_by = (select auth.uid()) and app.is_member(farm_id)));
create policy add on public.visitors for insert to authenticated with check (
  created_by = (select auth.uid()) and app.plausible_time(recorded_at) and app.has_perm(farm_id, 'record.enter'));
revoke execute on all functions in schema app from public;
grant execute on function app.cleaning_steps() to authenticated, service_role;

alter publication powersync add table public.cleaning_records, public.manure_records, public.litter_records, public.visitors;
