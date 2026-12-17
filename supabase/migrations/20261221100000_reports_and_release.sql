-- Stage 6. Reports, read online, and what a live farm needs: two-step login, phones that stopped sending,
-- problems in the app, and backups that did not run.

-- Reports -----------------------------------------------------------------------------------------

-- One row for each batch, house and day with birds or records. Numbers only: the formulas are in src/domain/reports.ts.
create function app.report_rows(p_farm uuid, p_from date, p_to date, p_batch uuid default null)
returns table (day date, batch_id uuid, house_id uuid, birds_start integer, birds_end integer, birds integer, placed integer, moved_in integer, moved_out integer,
  died integer, culled integer, removed integer, adjusted integer, good integer, broken integer, dirty integer, egg_records integer, egg_weight numeric,
  checked boolean, feed_kg numeric, water_l numeric)
language sql stable security definer set search_path = '' as $$
  with zone as (select time_zone as tz from public.farms where id = p_farm),
  parts as (
    select m.batch_id, m.house_id, (m.event_at at time zone z.tz)::date as day, m.type, m.quantity,
           case when m.type in ('placed', 'adjusted_up') then m.quantity else -m.quantity end as delta
    from public.bird_movements_effective m, zone z where m.farm_id = p_farm and (p_batch is null or m.batch_id = p_batch)
    union all
    select m.batch_id, m.to_house_id, (m.event_at at time zone z.tz)::date, 'moved_in', m.quantity, m.quantity
    from public.bird_movements_effective m, zone z where m.farm_id = p_farm and m.type = 'transfer' and (p_batch is null or m.batch_id = p_batch)),
  moves as (
    select p.batch_id, p.house_id, p.day, sum(delta)::int as delta,
      coalesce(sum(quantity) filter (where type = 'placed'), 0)::int as placed, coalesce(sum(quantity) filter (where type = 'moved_in'), 0)::int as moved_in,
      coalesce(sum(quantity) filter (where type = 'transfer'), 0)::int as moved_out, coalesce(sum(quantity) filter (where type = 'died'), 0)::int as died,
      coalesce(sum(quantity) filter (where type = 'culled'), 0)::int as culled, coalesce(sum(quantity) filter (where type = 'removed'), 0)::int as removed,
      coalesce(sum(delta) filter (where type like 'adjusted%'), 0)::int as adjusted
    from parts p where p.day <= p_to group by 1, 2, 3),
  eggs as (
    select e.batch_id, e.house_id, (e.collected_at at time zone z.tz)::date as day, sum(good)::int as good, sum(broken)::int as broken, sum(dirty)::int as dirty,
           count(*) filter (where good + broken + dirty > 0)::int as egg_records, avg(sample_weight_g) as egg_weight
    from public.egg_collections_effective e, zone z
    where e.farm_id = p_farm and (p_batch is null or e.batch_id = p_batch) and e.collected_at >= p_from - 1 and e.collected_at < p_to + 2 group by 1, 2, 3),
  checks as (
    select c.batch_id, c.house_id, c.check_date as day, bool_or(deaths_entered) as checked, sum(feed_kg) as feed_kg, sum(water_l) as water_l
    from public.daily_checks_effective c
    where c.farm_id = p_farm and (p_batch is null or c.batch_id = p_batch) and c.check_date between p_from and p_to group by 1, 2, 3),
  grid as (
    select f.batch_id, f.house_id, d::date as day
    from (select batch_id, house_id, min(day) as first from moves group by 1, 2) f cross join lateral generate_series(f.first, p_to, interval '1 day') d),
  lived as (
    select g.*, m.delta, m.placed, m.moved_in, m.moved_out, m.died, m.culled, m.removed, m.adjusted,
           sum(coalesce(m.delta, 0)) over (partition by g.batch_id, g.house_id order by g.day)::int as birds_end
    from grid g left join moves m on m.batch_id = g.batch_id and m.house_id = g.house_id and m.day = g.day)
  select l.day, l.batch_id, l.house_id, l.birds_end - coalesce(l.delta, 0), l.birds_end,
         -- On the day a house is emptied, the birds that were there in the morning.
         case when l.birds_end > 0 then l.birds_end else greatest(0, l.birds_end - coalesce(l.delta, 0)) end,
         coalesce(l.placed, 0), coalesce(l.moved_in, 0), coalesce(l.moved_out, 0), coalesce(l.died, 0), coalesce(l.culled, 0), coalesce(l.removed, 0), coalesce(l.adjusted, 0),
         coalesce(e.good, 0), coalesce(e.broken, 0), coalesce(e.dirty, 0), coalesce(e.egg_records, 0), e.egg_weight,
         coalesce(c.checked, false), c.feed_kg, c.water_l
  from lived l
  left join eggs e on e.batch_id = l.batch_id and e.house_id = l.house_id and e.day = l.day
  left join checks c on c.batch_id = l.batch_id and c.house_id = l.house_id and c.day = l.day
  join public.batches b on b.id = l.batch_id
  -- Birds that were still counted when a batch was closed do not live on in the reports.
  where l.day >= p_from and ((l.birds_end <> 0 and (b.closed_date is null or l.day < b.closed_date)) or l.delta is not null or e.day is not null or c.day is not null)
$$;

-- A batch from its first day to the end of the period.
create function app.report_batch_totals(p_farm uuid, p_batch uuid, p_to date) returns jsonb
language sql stable security definer set search_path = '' as $$
  with b as (select * from public.batches where id = p_batch and farm_id = p_farm),
  r as (select x.* from b cross join lateral app.report_rows(p_farm, least(b.arrival_date, p_to) - 1, p_to, p_batch) x),
  first as (select min(day) as day from r where egg_records > 0)
  select jsonb_build_object(
    'id', b.id, 'code', b.code, 'breed_id', b.breed_id, 'breed', (select name from public.breeds where id = b.breed_id), 'source', b.source, 'arrival_type', b.arrival_type,
    'hatch_date', b.hatch_date, 'hatch_date_estimated', b.hatch_date_estimated, 'arrival_date', b.arrival_date, 'closed_date', b.closed_date,
    'placed', coalesce(sum(r.placed), 0), 'live', coalesce(sum(r.birds_end) filter (where r.day = p_to), 0),
    'died', coalesce(sum(r.died), 0), 'culled', coalesce(sum(r.culled), 0), 'removed', coalesce(sum(r.removed), 0),
    -- Week 5 starts on day 28. Birds there at that point, and birds that only came later.
    'birds_week5', case when p_to >= b.hatch_date + 28 then coalesce(sum(r.birds_end) filter (where r.day = b.hatch_date + 27), 0) + coalesce(sum(r.placed) filter (where r.day >= b.hatch_date + 28), 0) end,
    'died_week5', case when p_to >= b.hatch_date + 28 then coalesce(sum(r.died) filter (where r.day >= b.hatch_date + 28), 0) end,
    'eggs', coalesce(sum(r.good + r.broken + r.dirty), 0), 'broken', coalesce(sum(r.broken), 0), 'first_egg', (select day from first),
    'hens_housed', sum(r.birds) filter (where r.day = (select day from first)),
    'feed_kg', coalesce(sum(r.feed_kg), 0),
    'lay_feed_kg', coalesce(sum(r.feed_kg) filter (where r.egg_records > 0), 0), 'lay_eggs', coalesce(sum(r.good + r.broken + r.dirty) filter (where r.feed_kg > 0), 0),
    'egg_weight', round(avg(r.egg_weight), 1),
    'weight', (select jsonb_build_object('date', w.sample_date, 'grams', w.average_g) from public.weight_samples_effective w
               where w.batch_id = b.id and w.sample_date <= p_to order by w.sample_date desc, w.recorded_at desc limit 1))
  from b left join r on true group by b.id, b.code, b.breed_id, b.source, b.arrival_type, b.hatch_date, b.hatch_date_estimated, b.arrival_date, b.closed_date
$$;

create function app.report_doses(p_farm uuid, p_from date, p_to date, p_batch uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('date', x.day, 'batch_id', d.batch_id, 'house_id', d.house_id, 'title', t.title, 'medicine', m.name, 'category', m.category,
    'lot', l.lot_number, 'birds', d.birds_treated, 'eggs_until', case when d.treatment_id is null and d.egg_withdrawal_end > x.day then d.egg_withdrawal_end end) order by x.day, m.name, d.id), '[]')
  from public.treatment_doses_effective d
  join public.medicines m on m.id = d.medicine_id
  left join public.tasks t on t.id = d.task_id left join public.medicine_lots l on l.id = d.lot_id
  cross join lateral (select app.farm_date(p_farm, d.given_at) as day) x
  where d.farm_id = p_farm and d.birds_treated > 0 and (p_batch is null or d.batch_id = p_batch) and x.day between p_from and p_to
$$;
create function app.report_treatments(p_farm uuid, p_from date, p_to date, p_batch uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('batch_id', t.batch_id, 'medicine', m.name, 'category', m.category, 'reason', t.reason, 'dose', t.dose, 'route', t.route,
    'start', t.start_date, 'end', t.end_date, 'status', t.status, 'eggs_until', case when t.egg_withdrawal_days > 0 then t.egg_withdrawal_end end,
    'meat_until', case when t.meat_withdrawal_days > 0 then t.meat_withdrawal_end end, 'vet', v.name) order by t.start_date, t.id), '[]')
  from public.treatments t join public.medicines m on m.id = t.medicine_id
  left join public.vet_consultations c on c.id = t.consultation_id left join public.vet_contacts v on v.id = c.vet_id
  where t.farm_id = p_farm and t.status <> 'cancelled' and (p_batch is null or t.batch_id = p_batch) and t.start_date <= p_to and t.end_date >= p_from
$$;

create function public.farm_report(p_farm uuid, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := app.farm_date(p_farm);
  v_to date := least(p_to, v_today);
begin
  perform app.require(p_farm, 'reports.view');
  if p_from is null or p_to is null or v_to < p_from or v_to - p_from > 400 then
    raise exception 'Choose a period of at most 400 days' using errcode = 'PF026';
  end if;
  return jsonb_build_object(
    'from', p_from, 'to', v_to, 'today', v_today,
    'rows', (select coalesce(jsonb_agg(to_jsonb(r) order by r.day, r.house_id, r.batch_id), '[]') from app.report_rows(p_farm, p_from, v_to) r),
    'houses', (select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name) order by h.name), '[]') from public.houses h where h.farm_id = p_farm),
    'batches', (select coalesce(jsonb_agg(app.report_batch_totals(p_farm, b.id, v_to) order by b.arrival_date, b.code), '[]') from public.batches b
                where b.farm_id = p_farm and b.arrival_date <= v_to and (b.closed_date is null or b.closed_date >= p_from)),
    'doses', app.report_doses(p_farm, p_from, v_to),
    'treatments', app.report_treatments(p_farm, p_from, v_to),
    'weights', (select coalesce(jsonb_agg(jsonb_build_object('date', w.sample_date, 'batch_id', w.batch_id, 'house_id', w.house_id, 'birds', w.birds_weighed, 'grams', w.average_g) order by w.sample_date, w.id), '[]')
                from public.weight_samples_effective w where w.farm_id = p_farm and w.sample_date between p_from and v_to),
    -- Work that should have been finished in the period. Medicine waits for the end of its window.
    'tasks', (select coalesce(jsonb_agg(jsonb_build_object('title', t.title, 'type', t.type, 'due', t.due_date, 'batch_id', t.batch_id, 'house_id', t.house_id, 'reason', t.skip_reason,
                'result', case when t.status = 'skipped' then 'skipped' when t.status = 'open' then 'missed'
                               when app.farm_date(p_farm, t.done_at) > coalesce(t.window_end, t.due_date) then 'late' else 'done' end,
                'done', app.farm_date(p_farm, t.done_at)) order by t.due_date, t.title, t.id), '[]')
              from public.tasks t where t.farm_id = p_farm and t.due_date between p_from and v_to and t.status <> 'cancelled'
                and (t.status <> 'open' or coalesce(t.window_end, t.due_date) < v_today)),
    'manure', (select coalesce(jsonb_agg(jsonb_build_object('date', m.removed_on, 'house_id', m.house_id, 'quantity', m.quantity, 'unit', m.unit, 'storage', m.storage, 'destination', m.destination) order by m.removed_on, m.id), '[]')
               from public.manure_records m where m.farm_id = p_farm and m.removed_on between p_from and v_to and not m.cancelled
                 and not exists (select 1 from public.manure_records c where c.corrects_id = m.id)),
    'feed', (select coalesce(jsonb_agg(to_jsonb(x) order by x.name), '[]') from (
               select f.name, coalesce(sum(m.kg) filter (where m.type = 'received'), 0) as received, coalesce(sum(m.kg) filter (where m.type = 'used'), 0) as used,
                      coalesce(sum(m.kg) filter (where m.type = 'wasted'), 0) as wasted, coalesce((select s.available_kg from public.feed_stock s where s.feed_type_id = f.id), 0) as stock
               from public.feed_types f left join public.feed_movements_effective m on m.feed_type_id = f.id and m.move_date between p_from and v_to
               where f.farm_id = p_farm group by f.id, f.name) x));
end $$;

-- Everything about the health of one batch, for the vet. No names of staff.
create function public.batch_report(p_batch uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v public.batches := (select b from public.batches b where b.id = p_batch);
  v_to date;
begin
  perform app.require(v.farm_id, 'reports.view');
  v_to := coalesce(v.closed_date, app.farm_date(v.farm_id));
  return jsonb_build_object(
    'farm', (select name from public.farms where id = v.farm_id), 'from', v.arrival_date, 'to', v_to, 'today', app.farm_date(v.farm_id), 'warning', v.health_warning,
    'batch', app.report_batch_totals(v.farm_id, v.id, v_to),
    'houses', (select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'name', h.name) order by h.name), '[]') from public.houses h where h.farm_id = v.farm_id),
    'rows', (select coalesce(jsonb_agg(to_jsonb(r) order by r.day, r.house_id, r.batch_id), '[]') from app.report_rows(v.farm_id, v.arrival_date, v_to, v.id) r),
    'doses', app.report_doses(v.farm_id, v.arrival_date - 1, v_to, v.id),
    'treatments', app.report_treatments(v.farm_id, v.arrival_date - 1, v_to, v.id),
    'prior', (select coalesce(jsonb_agg(jsonb_build_object('date', p.given_on, 'medicine', m.name) order by p.given_on, p.id), '[]')
              from public.prior_vaccinations p join public.medicines m on m.id = p.medicine_id where p.batch_id = v.id),
    'plan', (select coalesce(jsonb_agg(jsonb_build_object('title', r.copied_rule ->> 'title', 'due', r.due_date, 'status', r.status, 'reason', r.change_reason) order by r.due_date, r.id), '[]')
             from public.batch_plan_rules r where r.batch_id = v.id and r.copied_rule ->> 'action' in ('vaccination', 'medication') and r.status <> 'done'),
    'weights', (select coalesce(jsonb_agg(jsonb_build_object('date', w.sample_date, 'birds', w.birds_weighed, 'grams', w.average_g) order by w.sample_date, w.id), '[]')
                from public.weight_samples_effective w where w.batch_id = v.id),
    'advice', (select coalesce(jsonb_agg(jsonb_build_object('date', c.consulted_on, 'vet', t.name, 'channel', c.channel, 'advice', c.advice) order by c.consulted_on, c.id), '[]')
               from public.vet_consultations c left join public.vet_contacts t on t.id = c.vet_id where c.batch_id = v.id));
end $$;

-- Two-step login ----------------------------------------------------------------------------------

-- Once somebody has a second step, a login without it opens nothing. The sync streams read the same field.
alter table public.farm_members add column two_step boolean not null default false;

create function app.has_second_step(p_user uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.mfa_factors where user_id = p_user and status = 'verified')
$$;
create function app.set_two_step() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.two_step := app.has_second_step(new.user_id);
  return new;
end $$;
create trigger t20_two_step before insert or update on public.farm_members for each row execute function app.set_two_step();
create function app.factor_changed() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_user uuid := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
begin
  update public.farm_members set two_step = app.has_second_step(v_user) where user_id = v_user and two_step <> app.has_second_step(v_user);
  return null;
end $$;
create trigger factor_changed after insert or update or delete on auth.mfa_factors for each row execute function app.factor_changed();
update public.farm_members set two_step = true where app.has_second_step(user_id);

create function app.login_enough(p_two_step boolean) returns boolean language sql stable set search_path = '' as $$
  select not p_two_step or coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2'
$$;
create or replace function app.has_perm(p_farm uuid, p_perm text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.farm_members m
    join public.role_permissions rp on rp.role_code = m.role_code
    where m.farm_id = p_farm and m.user_id = (select auth.uid())
      and m.status = 'active' and app.login_enough(m.two_step) and rp.permission_code = p_perm)
$$;
create or replace function app.is_member(p_farm uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.farm_members
                 where farm_id = p_farm and user_id = (select auth.uid()) and status = 'active' and app.login_enough(two_step))
$$;

-- What keeps running ------------------------------------------------------------------------------

-- The last word from each phone. Read through farm_upkeep() only.
create table public.devices (
  id            uuid not null,
  user_id       uuid not null references public.profiles on delete cascade, -- two people can share a phone
  label         text check (length(label) <= 100),
  version       text check (length(version) <= 40),
  seen_at       timestamptz not null default now(),
  waiting       integer not null default 0 check (waiting >= 0),
  waiting_since timestamptz, -- when the oldest waiting record was first seen waiting
  primary key (id, user_id)
);
create index devices_user on public.devices (user_id);

-- Errors nobody expected, sent by the app itself. Kept 90 days.
create table public.app_errors (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles on delete cascade,
  device_id  uuid,
  version    text,
  path       text,
  message    text not null,
  stack      text,
  created_at timestamptz not null default now()
);
create index app_errors_user on public.app_errors (user_id, created_at desc);

create table public.backup_runs (
  id          bigint generated always as identity primary key,
  started_at  timestamptz not null,
  finished_at timestamptz not null default now(),
  ok          boolean not null,
  bytes       bigint,
  records     bigint,
  photos      integer,
  error       text
);

create function public.report_device(p_device uuid, p_label text, p_version text, p_waiting integer, p_waiting_since timestamptz, p_errors jsonb default '[]') returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  -- The phone's clock can be ahead.
  insert into public.devices (id, user_id, label, version, waiting, waiting_since)
  values (p_device, auth.uid(), left(p_label, 100), left(p_version, 40), greatest(0, p_waiting), case when p_waiting > 0 then least(p_waiting_since, now()) end)
  on conflict (id, user_id) do update set label = excluded.label, version = excluded.version, seen_at = now(), waiting = excluded.waiting, waiting_since = excluded.waiting_since;
  insert into public.app_errors (user_id, device_id, version, path, message, stack)
  select auth.uid(), p_device, left(p_version, 40), left(e ->> 'path', 200), left(coalesce(e ->> 'message', '?'), 500), left(e ->> 'stack', 4000)
  from jsonb_array_elements(p_errors) with ordinality x (e, n)
  where n <= 20 - (select count(*) from public.app_errors where user_id = auth.uid() and created_at > now() - interval '1 day');
end $$;

create function public.report_backup(p_started timestamptz, p_ok boolean, p_bytes bigint, p_records bigint, p_photos integer, p_error text default null) returns void
language sql security definer set search_path = '' as $$
  insert into public.backup_runs (started_at, ok, bytes, records, photos, error) values (p_started, p_ok, p_bytes, p_records, p_photos, left(p_error, 500))
$$;

create function public.farm_upkeep(p_farm uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform app.require(p_farm, 'house.manage');
  return jsonb_build_object(
    'phones', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id || ':' || d.user_id, 'person', p.full_name, 'label', d.label, 'version', d.version, 'seen_at', d.seen_at, 'waiting', d.waiting, 'waiting_since', d.waiting_since) order by d.seen_at desc), '[]')
               from public.devices d join public.profiles p on p.id = d.user_id
               join public.farm_members m on m.user_id = d.user_id and m.farm_id = p_farm and m.status = 'active' where d.seen_at > now() - interval '90 days'),
    'errors', (select coalesce(jsonb_agg(to_jsonb(x) order by x.last_at desc), '[]') from (
                 select e.message, max(e.created_at) as last_at, count(*) as times, count(distinct e.user_id) as people, max(e.version) as version
                 from public.app_errors e join public.farm_members m on m.user_id = e.user_id and m.farm_id = p_farm
                 where e.created_at > now() - interval '30 days' group by e.message order by 2 desc limit 10) x),
    'backup', (select jsonb_build_object('last_ok', max(finished_at) filter (where ok), 'last_error', (select case when not l.ok then l.error end from public.backup_runs l order by l.id desc limit 1)) from public.backup_runs));
end $$;

-- Alerts about them --------------------------------------------------------------------------------

create or replace function app.seed_alert_rules(p_farm uuid) returns void language sql security definer set search_path = '' as $$
  insert into public.alert_rules (farm_id, metric, threshold, recipients, escalate)
  select p_farm, m, t, r, e from (values
    ('vaccination_soon', 7, array['manager'], false), ('vaccination_prep', 1, array['manager', 'worker'], false),
    ('task_due', null::numeric, array['worker'], false), ('window_closing', null, array['manager', 'worker'], false),
    ('medicine_late', null, array['manager'], true), ('record_missing', null, array['manager', 'worker'], false),
    ('high_deaths', null, array['manager', 'owner'], false), ('deaths_doubled', 2, array['manager'], true),
    ('laying_drop', 5, array['manager'], true), ('water_drop', 15, array['manager'], true), ('low_weight', 10, array['manager'], false),
    ('feed_change_soon', 7, array['manager'], false), ('feed_low', 7, array['manager'], true), ('medicine_low', null, array['manager'], false),
    ('medicine_expiring', 30, array['manager'], false), ('withdrawal_ended', null, array['manager'], false),
    ('approval_needed', null, array['owner'], false),
    ('sync_refused', null, array['manager'], false), ('sync_stuck', 12, array['manager'], false), ('backup_late', 2, array['owner'], false)) x (m, t, r, e)
  on conflict (farm_id, metric) do nothing
$$;
select app.seed_alert_rules(id) from public.farms;

create function app.refused_alert() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform app.raise_alert(new.farm_id, 'sync_refused', new.user_id || ':' || app.farm_date(new.farm_id),
      jsonb_build_object('person', (select full_name from public.profiles where id = new.user_id), 'date', app.farm_date(new.farm_id)), null, null, new.user_id);
  else
    update public.alerts a set resolved_at = now() where a.farm_id = new.farm_id and a.metric = 'sync_refused' and a.subject_id = new.user_id and a.resolved_at is null
      and not exists (select 1 from public.sync_rejections r where r.farm_id = new.farm_id and r.user_id = new.user_id and r.resolved_at is null);
  end if;
  return null;
end $$;
create trigger t60_alert after insert on public.sync_rejections for each row execute function app.refused_alert();
create trigger t61_alert after update on public.sync_rejections for each row when (old.resolved_at is null and new.resolved_at is not null) execute function app.refused_alert();

create function app.check_upkeep(p_farm uuid, p_now timestamptz) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_hours numeric := (select threshold from public.alert_rules where farm_id = p_farm and metric = 'sync_stuck');
  v_days numeric := (select threshold from public.alert_rules where farm_id = p_farm and metric = 'backup_late');
  v_backup timestamptz := (select max(finished_at) from public.backup_runs where ok);
begin
  update public.alerts a set resolved_at = p_now where a.farm_id = p_farm and a.resolved_at is null and (
    (a.metric = 'sync_stuck' and not exists (select 1 from public.devices d where d.user_id = a.subject_id and d.waiting > 0 and d.waiting_since < p_now - make_interval(hours => v_hours::int)))
    or (a.metric = 'backup_late' and v_backup > p_now - make_interval(days => v_days::int)));
  perform app.raise_alert(p_farm, 'sync_stuck', d.id || ':' || extract(epoch from d.waiting_since)::bigint,
    jsonb_build_object('person', p.full_name, 'count', d.waiting, 'date', app.farm_date(p_farm, d.waiting_since)), null, null, d.user_id, null, p_now)
  from public.devices d join public.profiles p on p.id = d.user_id
  join public.farm_members m on m.user_id = d.user_id and m.farm_id = p_farm and m.status = 'active'
  where d.waiting > 0 and d.waiting_since < p_now - make_interval(hours => v_hours::int);
  -- Only once backups have run at all: a trial installation has none.
  if v_backup < p_now - make_interval(days => v_days::int) then
    perform app.raise_alert(p_farm, 'backup_late', v_backup::date::text, jsonb_build_object('date', app.farm_date(p_farm, v_backup)), null, null, null, null, p_now);
  end if;
end $$;
create or replace function app.check_alerts() returns void language plpgsql security definer set search_path = '' as $$
declare v_farm uuid;
begin
  for v_farm in select f.id from public.farms f where exists (
    select 1 from public.daily_checks c where c.farm_id = f.id and c.received_at > now() - interval '14 days')
  loop
    begin
      perform app.check_farm(v_farm, now());
      perform app.check_upkeep(v_farm, now());
    exception when others then
      raise warning 'Alerts of farm % failed: %', v_farm, sqlerrm; -- the other farms still get theirs
    end;
  end loop;
end $$;
create or replace function app.tidy_alerts() returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.alerts set is_recent = false where is_recent and raised_at < now() - interval '30 days' and (resolved_at is not null or acted_at is not null);
  update public.notifications set is_recent = false where is_recent and created_at < now() - interval '30 days';
  delete from cron.job_run_details where end_time < now() - interval '3 days';
  delete from public.app_errors where created_at < now() - interval '90 days';
  delete from public.devices where seen_at < now() - interval '1 year';
  delete from public.backup_runs where finished_at < now() - interval '1 year' and id < (select max(id) from public.backup_runs where ok);
end $$;

-- Access ------------------------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['devices', 'app_errors', 'backup_runs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;
revoke execute on function public.farm_report(uuid, date, date), public.batch_report(uuid), public.farm_upkeep(uuid),
  public.report_device(uuid, text, text, integer, timestamptz, jsonb), public.report_backup(timestamptz, boolean, bigint, bigint, integer, text) from public, anon, authenticated;
grant execute on function public.farm_report(uuid, date, date), public.batch_report(uuid), public.farm_upkeep(uuid),
  public.report_device(uuid, text, text, integer, timestamptz, jsonb) to authenticated;
grant execute on function public.report_backup(timestamptz, boolean, bigint, bigint, integer, text) to service_role;
-- These skip the access rules, so only the functions above may call them.
revoke execute on function app.report_rows(uuid, date, date, uuid), app.report_batch_totals(uuid, uuid, date), app.report_doses(uuid, date, date, uuid),
  app.report_treatments(uuid, date, date, uuid), app.has_second_step(uuid), app.check_upkeep(uuid, timestamptz) from public, anon, authenticated;
