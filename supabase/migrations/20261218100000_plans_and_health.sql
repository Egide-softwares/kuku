-- Stage 3: breed targets, plans, weighing, vet advice, medicines, treatments and egg withdrawal.

-- Reference data ----------------------------------------------------------------------------------

create table public.breed_targets (
  id           uuid primary key,
  farm_id      uuid not null references public.farms,
  breed_id     uuid not null,
  age_week     integer not null check (age_week between 1 and 120),
  feed_g_min   numeric check (feed_g_min > 0),
  feed_g_max   numeric check (feed_g_max >= feed_g_min),
  water_ml     numeric check (water_ml > 0),
  weight_g_min numeric check (weight_g_min > 0),
  weight_g_max numeric check (weight_g_max >= weight_g_min),
  laying_pct   numeric check (laying_pct between 0 and 100),
  created_by   uuid not null default auth.uid(),
  created_at   timestamptz not null default now(),
  unique (breed_id, age_week),
  foreign key (farm_id, breed_id) references public.breeds (farm_id, id)
);

create table public.medicines (
  id                   uuid primary key,
  farm_id              uuid not null references public.farms,
  name                 text not null check (length(trim(name)) between 1 and 120),
  category             text not null check (category in ('antibiotic', 'vaccine', 'vitamin', 'other')),
  unit                 text not null check (length(trim(unit)) between 1 and 20),
  egg_withdrawal_days  integer not null check (egg_withdrawal_days between 0 and 365), -- 0 is an answer, unknown is not
  meat_withdrawal_days integer not null check (meat_withdrawal_days between 0 and 365),
  created_by           uuid not null default auth.uid(),
  created_at           timestamptz not null default now(),
  unique (farm_id, id)
);

create table public.medicine_lots (
  id          uuid primary key,
  farm_id     uuid not null references public.farms,
  medicine_id uuid not null,
  lot_number  text not null check (length(trim(lot_number)) between 1 and 60),
  expiry_date date not null,
  created_by  uuid not null default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (farm_id, id),
  unique (medicine_id, lot_number),
  foreign key (farm_id, medicine_id) references public.medicines (farm_id, id)
);

create table public.vet_contacts (
  id             uuid primary key,
  farm_id        uuid not null references public.farms,
  name           text not null check (length(trim(name)) between 1 and 120),
  phone          text not null check (length(trim(phone)) between 5 and 30),
  licence_number text,
  created_by     uuid not null default auth.uid(),
  created_at     timestamptz not null default now(),
  unique (farm_id, id)
);

-- Vet advice: insert-only. document_status is the server's.
create table public.vet_consultations (
  id                   uuid primary key,
  farm_id              uuid not null references public.farms,
  vet_id               uuid not null,
  batch_id             uuid, -- empty for advice about a plan
  consulted_on         date not null,
  channel              text not null check (channel in ('visit', 'phone', 'message')),
  advice               text not null check (length(trim(advice)) between 1 and 4000),
  medicine_id          uuid,
  dose                 text,
  duration_days        integer check (duration_days between 1 and 60),
  egg_withdrawal_days  integer check (egg_withdrawal_days between 0 and 365),
  meat_withdrawal_days integer check (meat_withdrawal_days between 0 and 365),
  document_status      text not null default 'awaiting_document' check (document_status in ('on_file', 'awaiting_document')),
  recorded_at          timestamptz not null,
  received_at          timestamptz not null default now(),
  created_by           uuid not null default auth.uid(),
  created_at           timestamptz not null default now(),
  unique (farm_id, id),
  foreign key (farm_id, vet_id) references public.vet_contacts (farm_id, id),
  foreign key (farm_id, batch_id) references public.batches (farm_id, id),
  foreign key (farm_id, medicine_id) references public.medicines (farm_id, id)
);

-- Plans -------------------------------------------------------------------------------------------

create table public.plan_templates (
  id              uuid primary key,
  farm_id         uuid not null references public.farms,
  breed_id        uuid not null,
  type            text not null check (type in ('feeding', 'medication')),
  name            text not null check (length(trim(name)) between 1 and 120),
  version         integer not null default 0, -- counted by the server
  status          text not null default 'draft' check (status in ('draft', 'active', 'retired')),
  consultation_id uuid, -- the vet advice a medication plan was activated with
  activated_by    uuid,
  activated_at    timestamptz,
  created_by      uuid not null default auth.uid(),
  created_at      timestamptz not null default now(),
  unique (farm_id, id),
  unique (breed_id, type, version),
  foreign key (farm_id, breed_id) references public.breeds (farm_id, id),
  foreign key (farm_id, consultation_id) references public.vet_consultations (farm_id, id)
);
create unique index one_active_plan on public.plan_templates (breed_id, type) where status = 'active';

create table public.plan_rules (
  id           uuid primary key,
  farm_id      uuid not null references public.farms,
  template_id  uuid not null,
  action       text not null check (action in ('vaccination', 'medication', 'weighing', 'feed_change', 'other')),
  title        text not null check (length(trim(title)) between 1 and 200),
  instructions text check (length(instructions) <= 500), -- dose and route, in the vet's words
  trigger      text not null check (trigger in ('age_day', 'weight_g', 'laying_pct')),
  value        numeric not null check (value >= 0), -- age in days since hatching. A vaccination on day 0 is the hatchery's
  window_days  integer not null default 0 check (window_days between 0 and 120),
  min_gap_days integer check (min_gap_days between 1 and 365), -- after the previous dose of the same medicine
  medicine_id  uuid,
  risk_level   text not null default 'standard' check (risk_level in ('standard', 'high')),
  is_removed   boolean not null default false,
  created_by   uuid not null default auth.uid(),
  created_at   timestamptz not null default now(),
  foreign key (farm_id, template_id) references public.plan_templates (farm_id, id),
  foreign key (farm_id, medicine_id) references public.medicines (farm_id, id),
  constraint giving_needs_medicine check (action not in ('vaccination', 'medication') or medicine_id is not null),
  constraint laying_is_percent check (trigger <> 'laying_pct' or value <= 100)
);
create index plan_rules_template on public.plan_rules (template_id);

create table public.batch_plans (
  id               uuid primary key default gen_random_uuid(),
  farm_id          uuid not null references public.farms,
  batch_id         uuid not null,
  template_id      uuid not null,
  template_version integer not null,
  type             text not null,
  started_on       date not null, -- arrival, or the day the plan was added to a running batch
  created_by       uuid not null default auth.uid(),
  created_at       timestamptz not null default now(),
  unique (farm_id, id),
  unique (batch_id, type),
  foreign key (farm_id, batch_id) references public.batches (farm_id, id),
  foreign key (farm_id, template_id) references public.plan_templates (farm_id, id)
);

create table public.batch_plan_rules (
  id            uuid primary key default gen_random_uuid(),
  farm_id       uuid not null references public.farms,
  batch_plan_id uuid not null,
  batch_id      uuid not null,
  copied_rule   jsonb not null,
  medicine_id   uuid, -- from the rule, to find earlier doses
  due_date      date, -- empty while a weight or laying rule waits for its measurement
  status        text not null default 'scheduled' check (status in ('scheduled', 'supplier_to_confirm', 'done', 'skipped')),
  change_reason text,
  is_moved      boolean not null default false, -- dated by a person or by a late dose, no longer by age
  created_by    uuid not null default auth.uid(),
  created_at    timestamptz not null default now(),
  unique (farm_id, id),
  foreign key (farm_id, batch_plan_id) references public.batch_plans (farm_id, id),
  foreign key (farm_id, batch_id) references public.batches (farm_id, id)
);
create index batch_plan_rules_batch on public.batch_plan_rules (batch_id);

-- Field records -----------------------------------------------------------------------------------

create table public.weight_samples (
  id                uuid primary key,
  farm_id           uuid not null references public.farms,
  batch_id          uuid not null,
  house_id          uuid not null,
  sample_date       date not null default current_date, -- set by the server from recorded_at
  birds_weighed     integer not null check (birds_weighed >= 0),
  average_g         numeric not null check (average_g >= 0 and average_g < 10000),
  uniformity_pct    numeric check (uniformity_pct between 0 and 100),
  review_flags      text[] not null default '{}',
  recorded_at       timestamptz not null,
  received_at       timestamptz not null default now(),
  corrects_id       uuid references public.weight_samples,
  correction_reason text,
  is_recent         boolean not null default true,
  created_by        uuid not null default auth.uid(),
  created_at        timestamptz not null default now(),
  foreign key (farm_id, batch_id) references public.batches (farm_id, id),
  foreign key (farm_id, house_id) references public.houses (farm_id, id),
  constraint something_weighed check (corrects_id is not null or (birds_weighed > 0 and average_g > 0)),
  constraint correction_needs_reason check (corrects_id is null or coalesce(length(trim(correction_reason)), 0) > 0)
);
create unique index one_correction_per_weighing on public.weight_samples (corrects_id) where corrects_id is not null;
create index weight_samples_batch on public.weight_samples (batch_id, sample_date);

create table public.treatments (
  id                         uuid primary key,
  farm_id                    uuid not null references public.farms,
  batch_id                   uuid not null,
  medicine_id                uuid not null,
  consultation_id            uuid,
  reason                     text not null check (length(trim(reason)) between 1 and 500),
  dose                       text not null check (length(trim(dose)) between 1 and 200),
  route                      text not null check (route in ('water', 'feed', 'injection', 'eye_drop', 'spray', 'wing', 'other')),
  start_date                 date not null,
  end_date                   date not null, -- the last day it is given
  egg_withdrawal_days        integer not null default 0, -- these four are the server's
  meat_withdrawal_days       integer not null default 0,
  egg_withdrawal_end         date not null default current_date, -- eggs are held through this day
  meat_withdrawal_end        date not null default current_date,
  withdrawal_consultation_id uuid, -- the newer advice that shortened the period
  status                     text not null default 'active' check (status in ('active', 'stopped', 'cancelled')),
  change_reason              text,
  recorded_at                timestamptz not null,
  received_at                timestamptz not null default now(),
  created_by                 uuid not null default auth.uid(),
  created_at                 timestamptz not null default now(),
  unique (farm_id, id),
  check (end_date between start_date and start_date + 60),
  foreign key (farm_id, batch_id) references public.batches (farm_id, id),
  foreign key (farm_id, medicine_id) references public.medicines (farm_id, id),
  foreign key (farm_id, consultation_id) references public.vet_consultations (farm_id, id),
  foreign key (farm_id, withdrawal_consultation_id) references public.vet_consultations (farm_id, id)
);
create index treatments_batch on public.treatments (batch_id);

alter table public.tasks
  add column treatment_id uuid references public.treatments,
  add column medicine_id uuid,
  add column details text,
  add column window_end date,
  add constraint tasks_rule foreign key (farm_id, source_rule_id) references public.batch_plan_rules (farm_id, id);
create unique index one_task_per_plan_item on public.tasks (source_rule_id, house_id)
  where source_rule_id is not null and status <> 'cancelled';
create unique index one_task_per_treatment_day on public.tasks (treatment_id, house_id, due_date)
  where treatment_id is not null and status <> 'cancelled';
create index tasks_batch on public.tasks (batch_id);

create table public.treatment_doses (
  id                  uuid primary key,
  farm_id             uuid not null references public.farms,
  task_id             uuid references public.tasks,
  treatment_id        uuid references public.treatments,
  batch_id            uuid not null, -- batch, house and medicine follow the task or treatment
  house_id            uuid,
  medicine_id         uuid not null,
  lot_id              uuid,
  birds_treated       integer not null check (birds_treated >= 0),
  quantity            numeric check (quantity >= 0), -- taken from the stock, in the medicine's unit
  given_by            uuid not null,
  given_at            timestamptz not null,
  egg_withdrawal_end  date, -- planned doses only. A treatment carries its own
  meat_withdrawal_end date,
  review_flags        text[] not null default '{}',
  recorded_at         timestamptz not null,
  received_at         timestamptz not null default now(),
  corrects_id         uuid references public.treatment_doses,
  correction_reason   text,
  created_by          uuid not null default auth.uid(),
  created_at          timestamptz not null default now(),
  foreign key (farm_id, batch_id) references public.batches (farm_id, id),
  foreign key (farm_id, medicine_id) references public.medicines (farm_id, id),
  foreign key (farm_id, lot_id) references public.medicine_lots (farm_id, id),
  foreign key (farm_id, given_by) references public.farm_members (farm_id, user_id),
  constraint belongs_to_something check (task_id is not null or treatment_id is not null),
  constraint somebody_treated check (corrects_id is not null or birds_treated > 0),
  constraint given_before_recorded check (
    corrects_id is not null or given_at between recorded_at - interval '8 days' and recorded_at + interval '10 minutes'),
  constraint correction_needs_reason check (corrects_id is null or coalesce(length(trim(correction_reason)), 0) > 0)
);
create unique index one_correction_per_dose on public.treatment_doses (corrects_id) where corrects_id is not null;
create index treatment_doses_batch on public.treatment_doses (batch_id, medicine_id);
create index treatment_doses_task on public.treatment_doses (task_id);

-- A 'used' row is made by the server for each dose and shares its id, like eggs coming into the store.
create table public.medicine_movements (
  id                uuid primary key,
  farm_id           uuid not null references public.farms,
  lot_id            uuid not null,
  type              text not null check (type in ('received', 'used', 'wasted', 'adjusted_up', 'adjusted_down')),
  quantity          numeric not null check (quantity >= 0),
  treatment_dose_id uuid references public.treatment_doses,
  reason            text,
  review_flags      text[] not null default '{}',
  recorded_at       timestamptz not null,
  received_at       timestamptz not null default now(),
  corrects_id       uuid references public.medicine_movements,
  correction_reason text,
  created_by        uuid not null default auth.uid(),
  created_at        timestamptz not null default now(),
  foreign key (farm_id, lot_id) references public.medicine_lots (farm_id, id),
  constraint adjustment_needs_reason
    check (type not in ('adjusted_up', 'adjusted_down', 'wasted') or coalesce(length(trim(reason)), 0) > 0),
  constraint correction_needs_reason check (corrects_id is null or coalesce(length(trim(correction_reason)), 0) > 0)
);
create unique index one_correction_per_medicine_movement on public.medicine_movements (corrects_id) where corrects_id is not null;
create index medicine_movements_lot on public.medicine_movements (lot_id);

create table public.prior_vaccinations (
  id                 uuid primary key,
  farm_id            uuid not null references public.farms,
  batch_id           uuid not null,
  medicine_id        uuid not null,
  batch_plan_rule_id uuid, -- the plan item it answers
  given_on           date not null,
  recorded_at        timestamptz not null,
  received_at        timestamptz not null default now(),
  created_by         uuid not null default auth.uid(),
  created_at         timestamptz not null default now(),
  foreign key (farm_id, batch_id) references public.batches (farm_id, id),
  foreign key (farm_id, medicine_id) references public.medicines (farm_id, id),
  foreign key (farm_id, batch_plan_rule_id) references public.batch_plan_rules (farm_id, id)
);
create index prior_vaccinations_batch on public.prior_vaccinations (batch_id);

create view public.weight_samples_effective with (security_invoker = true) as
select w.* from public.weight_samples w
where not exists (select 1 from public.weight_samples c where c.corrects_id = w.id) and w.birds_weighed > 0;

create view public.treatment_doses_effective with (security_invoker = true) as
select d.* from public.treatment_doses d
where not exists (select 1 from public.treatment_doses c where c.corrects_id = d.id) and d.birds_treated > 0;

create view public.medicine_stock with (security_invoker = true) as
select farm_id, lot_id, sum(case when type in ('received', 'adjusted_up') then quantity else -quantity end) as available
from public.medicine_movements m
where not exists (select 1 from public.medicine_movements c where c.corrects_id = m.id)
group by farm_id, lot_id;

-- Photos may also belong to the farm itself: a vet's paper, a supplier's vaccination card.
alter table public.attachments alter column house_id drop not null;
alter table public.attachments drop constraint attachments_linked_table_check;
alter table public.attachments add constraint attachments_linked_table_check check (
  linked_table in ('daily_checks', 'bird_movements', 'egg_collections', 'vet_consultations', 'prior_vaccinations'));
alter table public.attachments drop constraint path_follows_the_record;
alter table public.attachments add constraint path_follows_the_record check (
  file_path = farm_id || '/' || coalesce(house_id::text, 'farm') || '/' || id || '.jpg');
alter table public.attachments add constraint house_records_have_house check (
  (linked_table in ('vet_consultations', 'prior_vaccinations')) = (house_id is null));

-- Eggs on hold leave the store only by being thrown away.
alter table public.egg_movements drop constraint egg_movements_type_check;
alter table public.egg_movements add constraint egg_movements_type_check check (
  type in ('in', 'out', 'broken', 'adjusted_up', 'adjusted_down', 'discarded'));
create or replace view public.egg_store with (security_invoker = true) as
select farm_id,
       coalesce(sum(case when type in ('in', 'adjusted_up') then quantity else -quantity end)
         filter (where hold_status = 'free'), 0)::int as available,
       coalesce(sum(case when type = 'in' then quantity else -quantity end) filter (where hold_status = 'on_hold'), 0)::int as on_hold
from public.egg_movements m
where not exists (select 1 from public.egg_movements c where c.corrects_id = m.id)
group by farm_id;

-- Standard triggers -------------------------------------------------------------------------------

do $$
declare t text;
begin
  foreach t in array array['breed_targets', 'medicines', 'medicine_lots', 'vet_contacts', 'vet_consultations', 'plan_templates', 'plan_rules',
                           'batch_plans', 'batch_plan_rules', 'weight_samples', 'treatments', 'treatment_doses', 'medicine_movements',
                           'prior_vaccinations'] loop
    execute format('create trigger t10_stamp before insert on public.%I for each row execute function app.stamp()', t);
    execute format('create trigger t90_audit after insert or update on public.%I for each row execute function app.audit()', t);
    execute format('create trigger t00_no_delete before delete on public.%I for each row execute function app.block_delete()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke delete, truncate on public.%I from service_role', t);
  end loop;
  foreach t in array array['weight_samples', 'vet_consultations', 'treatment_doses', 'medicine_movements', 'prior_vaccinations'] loop
    execute format('create trigger t00_no_update before update on public.%I for each row execute function app.block_update()', t);
  end loop;
end $$;

create or replace function app.block_update() returns trigger language plpgsql set search_path = '' as $$
declare
  v_upkeep text[] := case tg_table_name
    when 'audit_log' then array[]::text[]
    when 'attachments' then array['is_recent', 'upload_status']
    when 'egg_movements' then array['hold_status']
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

-- The server changes tasks and plans as a result of what people record. Those changes skip the checks
-- meant for people. The API offers no way to set this from outside.
create function app.by_server() returns boolean language sql stable set search_path = '' as $$
  select coalesce(current_setting('app.server_write', true), '') = 'on'
$$;

create function app.lock_batch(p_batch uuid) returns void language sql set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('batch:' || p_batch, 0))
$$;

-- Withdrawal periods and egg holds ----------------------------------------------------------------

-- Eggs laid from the first day of medicine through the withdrawal end are held. src/domain/health.ts holds
-- the same rule for the device.
create function app.egg_held(p_batch uuid, p_day date) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.treatments t
                 where t.batch_id = p_batch and t.status <> 'cancelled' and t.egg_withdrawal_days > 0
                   and p_day between t.start_date and t.egg_withdrawal_end)
      or exists (select 1 from public.treatment_doses_effective d
                 where d.batch_id = p_batch and d.egg_withdrawal_end > app.farm_date(d.farm_id, d.given_at)
                   and p_day between app.farm_date(d.farm_id, d.given_at) and d.egg_withdrawal_end)
$$;

-- Medicine is often recorded after the eggs of that day, so what is already in the store is looked at again.
create function app.refresh_holds(p_batch uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.egg_movements m
  set hold_status = case when app.egg_held(p_batch, app.farm_date(e.farm_id, e.collected_at)) then 'on_hold' else 'free' end
  from public.egg_collections e
  where e.id = m.id and m.type = 'in' and m.batch_id = p_batch
    and m.hold_status <> case when app.egg_held(p_batch, app.farm_date(e.farm_id, e.collected_at)) then 'on_hold' else 'free' end;
end $$;

create or replace function app.check_egg_movement() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb;
  v_have integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('eggs:' || new.farm_id, 0));
  new.review_flags := '{}';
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
  end if;
  v_have := coalesce((select case when new.type = 'discarded' then on_hold else available end
                      from public.egg_store where farm_id = new.farm_id), 0)
    + case when new.type = 'adjusted_up' then -1 else 1 end * coalesce((v_old ->> 'quantity')::int, 0);
  if new.type <> 'adjusted_up' and new.quantity > v_have then
    new.review_flags := array_append(new.review_flags, 'exceeds_store');
  end if;
  -- Approval of large changes arrives with the other stock in stage 4. Until then the owner sees a flag.
  if new.type in ('adjusted_up', 'adjusted_down') and new.quantity > greatest(v_have, 0) * 0.05 then
    new.review_flags := array_append(new.review_flags, 'large_adjustment');
  end if;
  return new;
end $$;

-- Tasks made from plans and treatments ------------------------------------------------------------

create function app.house_worker(p_house uuid) returns uuid language sql stable security definer set search_path = '' as $$
  select user_id from public.house_assignments where house_id = p_house and is_active order by start_date, id limit 1
$$;

-- What should be on people's lists for a batch: plan items up to 14 days ahead, so a phone without internet
-- still has them, and every day of a running treatment. One task per house the batch lives in.
create function app.wanted_tasks(p_batch uuid)
returns table (source_rule_id uuid, treatment_id uuid, house_id uuid, type text, title text, details text, medicine_id uuid, due_date date, window_end date)
language sql stable security definer set search_path = '' as $$
  select r.id, null::uuid, p.house_id, r.copied_rule ->> 'action', r.copied_rule ->> 'title', r.copied_rule ->> 'instructions',
         r.medicine_id, r.due_date, r.due_date + coalesce((r.copied_rule ->> 'window_days')::int, 0)
  from public.batch_plan_rules r
  join public.batches b on b.id = r.batch_id and b.status <> 'closed'
  join public.batch_placements p on p.batch_id = r.batch_id and p.end_date is null
  where r.batch_id = p_batch and r.status = 'scheduled' and r.due_date <= app.farm_date(r.farm_id) + 14
  union all
  select null, t.id, p.house_id, 'medication', m.name, t.dose || ' · ' || (d.day::date - t.start_date + 1) || '/' || (t.end_date - t.start_date + 1),
         t.medicine_id, d.day::date, d.day::date
  from public.treatments t
  join public.medicines m on m.id = t.medicine_id
  join public.batches b on b.id = t.batch_id and b.status <> 'closed'
  join public.batch_placements p on p.batch_id = t.batch_id and p.end_date is null
  cross join lateral generate_series(t.start_date::timestamp, t.end_date::timestamp, interval '1 day') as d(day)
  where t.batch_id = p_batch and t.status = 'active'
$$;

create function app.sync_tasks(p_batch uuid) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_before text := coalesce(current_setting('app.server_write', true), '');
  v_batch public.batches;
begin
  perform app.lock_batch(p_batch);
  select * into v_batch from public.batches where id = p_batch;
  perform set_config('app.server_write', 'on', true);

  update public.tasks t set status = 'cancelled'
  where t.batch_id = p_batch and t.status = 'open' and (t.source_rule_id is not null or t.treatment_id is not null)
    and not exists (select 1 from app.wanted_tasks(p_batch) w where w.house_id = t.house_id
      and (w.source_rule_id = t.source_rule_id or (w.treatment_id = t.treatment_id and w.due_date = t.due_date)));

  update public.tasks t
  set due_date = w.due_date, window_end = w.window_end, details = w.details,
      -- A worker who left the house hands the work to whoever is there now.
      assigned_to = case when t.assigned_to is null or not (
          exists (select 1 from public.house_assignments a where a.house_id = t.house_id and a.user_id = t.assigned_to and a.is_active)
          or exists (select 1 from public.farm_members m where m.farm_id = t.farm_id and m.user_id = t.assigned_to and m.status = 'active' and m.manages_houses))
        then app.house_worker(t.house_id) else t.assigned_to end
  from app.wanted_tasks(p_batch) w
  where t.batch_id = p_batch and t.status = 'open' and w.house_id = t.house_id
    and (w.source_rule_id = t.source_rule_id or (w.treatment_id = t.treatment_id and w.due_date = t.due_date));

  insert into public.tasks (id, farm_id, batch_id, house_id, source_rule_id, treatment_id, type, title, details, medicine_id, due_date, window_end, assigned_to, created_by)
  select gen_random_uuid(), v_batch.farm_id, p_batch, w.house_id, w.source_rule_id, w.treatment_id, w.type, w.title, w.details, w.medicine_id,
         w.due_date, w.window_end, app.house_worker(w.house_id), coalesce(auth.uid(), v_batch.created_by)
  from app.wanted_tasks(p_batch) w
  where not exists (select 1 from public.tasks t where t.house_id = w.house_id and t.status <> 'cancelled'
    and (t.source_rule_id = w.source_rule_id or (t.treatment_id = w.treatment_id and t.due_date = w.due_date)));

  perform set_config('app.server_write', v_before, true);
end $$;

create or replace function app.check_task() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if app.by_server() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.is_recent := true;
    if auth.uid() is not null then
      new.type := 'manual';
      new.source_rule_id := null;
      new.treatment_id := null;
      new.medicine_id := null;
      new.window_end := null;
    end if;
    return new;
  end if;
  -- The person doing a task decides only how it ended. What it is, and for whom, is the manager's.
  if auth.uid() is not null and not app.has_perm(new.farm_id, 'house.manage') and (
       new.status = 'cancelled' or old.status = 'cancelled'
       or to_jsonb(new) - array['status', 'done_at', 'skip_reason'] <> to_jsonb(old) - array['status', 'done_at', 'skip_reason']) then
    raise exception 'You can only mark this task as done or skipped' using errcode = '42501';
  end if;
  if (new.source_rule_id is not null or new.treatment_id is not null) and new.status is distinct from old.status then
    if new.status = 'cancelled' or old.status = 'cancelled' then
      raise exception 'Work from a plan is skipped with a reason, not cancelled' using errcode = 'PF014';
    end if;
    if new.medicine_id is not null and (new.status = 'done')
         <> exists (select 1 from public.treatment_doses_effective d where d.task_id = new.id) then
      raise exception 'Medicine counts as given when its dose is recorded' using errcode = 'PF015';
    end if;
  end if;
  return new;
end $$;

-- A plan item ends when the last house has finished it.
create function app.finish_plan_item() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_before text := coalesce(current_setting('app.server_write', true), '');
begin
  if new.source_rule_id is null or new.status = old.status or new.status = 'cancelled' then
    return null;
  end if;
  perform set_config('app.server_write', 'on', true);
  update public.batch_plan_rules r
  set status = x.status, change_reason = case when x.status = 'skipped' then new.skip_reason else r.change_reason end
  from (select case when bool_or(status = 'open') then 'scheduled' when bool_or(status = 'done') then 'done' else 'skipped' end as status
        from public.tasks where source_rule_id = new.source_rule_id and status <> 'cancelled') x
  where r.id = new.source_rule_id and r.status <> x.status;
  perform set_config('app.server_write', v_before, true);
  return null;
end $$;
create trigger t50_plan after update on public.tasks for each row execute function app.finish_plan_item();

-- Plans -------------------------------------------------------------------------------------------

create function app.may_edit_plan(p_farm uuid, p_type text) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_perm(p_farm, case p_type when 'feeding' then 'feedplan.edit' else 'medplan.draft' end)
$$;

create function app.check_template() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if app.by_server() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtextextended('plans:' || new.breed_id, 0));
    new.version := coalesce((select max(version) from public.plan_templates where breed_id = new.breed_id and type = new.type), 0) + 1;
    new.status := 'draft';
    new.consultation_id := null;
    new.activated_by := null;
    new.activated_at := null;
  elsif old.status <> 'draft' or new.status = 'active' then
    raise exception 'A plan in use cannot be changed. Make a new version.' using errcode = 'PF017';
  end if;
  return new;
end $$;
create trigger t20_check before insert or update on public.plan_templates for each row execute function app.check_template();

create function app.check_rule() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Locked, so a rule cannot slip in while its plan is being activated.
  perform 1 from public.plan_templates where id = new.template_id and status = 'draft' for share;
  if not found or (tg_op = 'UPDATE' and new.template_id <> old.template_id) then
    raise exception 'A plan in use cannot be changed. Make a new version.' using errcode = 'PF017';
  end if;
  return new;
end $$;
create trigger t20_check before insert or update on public.plan_rules for each row execute function app.check_rule();

-- Dates the age rules of a batch from its hatch date. Anything from before the plan began is never overdue:
-- doses wait for the supplier's word, the rest is left out.
create function app.date_plan(p_batch uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_before text := coalesce(current_setting('app.server_write', true), '');
begin
  perform app.lock_batch(p_batch);
  perform set_config('app.server_write', 'on', true);
  update public.batch_plan_rules r
  set due_date = x.due,
      status = case when not x.early then 'scheduled' when r.medicine_id is not null then 'supplier_to_confirm' else 'skipped' end,
      change_reason = case when x.early and r.medicine_id is null then 'Dated before this plan began' end
  from (
    select i.id, b.hatch_date + (i.copied_rule ->> 'value')::int as due,
           b.hatch_date + (i.copied_rule ->> 'value')::int < p.started_on
             or (i.copied_rule ->> 'action' = 'vaccination' and (i.copied_rule ->> 'value')::int = 0) as early
    from public.batch_plan_rules i
    join public.batch_plans p on p.id = i.batch_plan_id
    join public.batches b on b.id = i.batch_id
    where i.batch_id = p_batch and i.copied_rule ->> 'trigger' = 'age_day'
  ) x
  where r.id = x.id and not r.is_moved
    and (r.status in ('scheduled', 'supplier_to_confirm') or r.change_reason = 'Dated before this plan began')
    and not exists (select 1 from public.tasks t where t.source_rule_id = r.id and t.status in ('done', 'skipped'));
  perform set_config('app.server_write', v_before, true);
end $$;

create function app.start_plan(p_batch uuid, p_template uuid, p_from date) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_plan uuid := gen_random_uuid();
  v_batch public.batches;
  v_by uuid;
begin
  select * into v_batch from public.batches where id = p_batch;
  v_by := coalesce(auth.uid(), v_batch.created_by);
  insert into public.batch_plans (id, farm_id, batch_id, template_id, template_version, type, started_on, created_by)
  select v_plan, v_batch.farm_id, p_batch, t.id, t.version, t.type, p_from, v_by from public.plan_templates t where t.id = p_template;
  insert into public.batch_plan_rules (farm_id, batch_plan_id, batch_id, copied_rule, medicine_id, created_by)
  select r.farm_id, v_plan, p_batch,
         jsonb_build_object('action', r.action, 'title', r.title, 'instructions', r.instructions, 'trigger', r.trigger, 'value', r.value,
                            'window_days', r.window_days, 'min_gap_days', r.min_gap_days, 'risk_level', r.risk_level),
         r.medicine_id, v_by
  from public.plan_rules r where r.template_id = p_template and not r.is_removed;
  perform app.date_plan(p_batch);
  perform app.sync_tasks(p_batch);
end $$;

create function app.batch_changed() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_template uuid;
begin
  if tg_op = 'INSERT' then
    for v_template in select id from public.plan_templates where breed_id = new.breed_id and status = 'active' loop
      perform app.start_plan(new.id, v_template, new.arrival_date);
    end loop;
  elsif new.hatch_date <> old.hatch_date then
    perform app.date_plan(new.id);
    perform app.sync_tasks(new.id);
  elsif (new.status = 'closed') <> (old.status = 'closed') then
    perform app.sync_tasks(new.id);
  end if;
  return null;
end $$;
create trigger t50_plan after insert or update on public.batches for each row execute function app.batch_changed();

create function app.check_health_warning() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.health_warning is not null and new.health_warning is null and exists (
       select 1 from public.batch_plan_rules where batch_id = new.id and status = 'supplier_to_confirm') then
    raise exception 'Some earlier doses are not confirmed yet' using errcode = 'PF024';
  end if;
  return new;
end $$;
create trigger t30_warning before update on public.batches for each row execute function app.check_health_warning();

create function app.placement_changed() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.sync_tasks(new.batch_id);
  return null;
end $$;
create trigger t85_tasks after insert or update on public.batch_placements for each row execute function app.placement_changed();

-- A manager moves or skips an item of a running batch, and says why.
create function app.check_batch_rule() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if app.by_server() then
    return new;
  end if;
  if coalesce(length(trim(new.change_reason)), 0) = 0 then
    raise exception 'Give a reason' using errcode = '23514';
  end if;
  if new.status not in ('scheduled', 'skipped') or (new.status = 'scheduled' and new.due_date is null)
     or exists (select 1 from public.tasks where source_rule_id = new.id and status = 'done') then
    raise exception 'This plan item cannot be changed like this' using errcode = '23514';
  end if;
  new.is_moved := true;
  return new;
end $$;
create trigger t20_check before update on public.batch_plan_rules for each row execute function app.check_batch_rule();

create function app.batch_rule_changed() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not app.by_server() then
    -- A skipped house task would otherwise keep a rescheduled item from coming back.
    if new.status = 'scheduled' then
      perform set_config('app.server_write', 'on', true);
      update public.tasks set status = 'cancelled' where source_rule_id = new.id and status = 'skipped';
      perform set_config('app.server_write', '', true);
    end if;
    perform app.sync_tasks(new.batch_id);
  end if;
  return null;
end $$;
create trigger t50_tasks after update on public.batch_plan_rules for each row execute function app.batch_rule_changed();

-- Keeps the minimum gap: a dose given late pushes the next one of the same medicine back.
create function app.keep_gaps(p_batch uuid) returns void language plpgsql security definer set search_path = '' as $$
declare v_before text := coalesce(current_setting('app.server_write', true), '');
begin
  perform set_config('app.server_write', 'on', true);
  update public.batch_plan_rules r
  set due_date = g.given + (r.copied_rule ->> 'min_gap_days')::int, is_moved = true,
      change_reason = 'Moved to keep ' || (r.copied_rule ->> 'min_gap_days') || ' days after the last dose'
  from (
    select medicine_id, max(day) as given from (
      select medicine_id, app.farm_date(farm_id, given_at) as day from public.treatment_doses_effective where batch_id = p_batch
      union all select medicine_id, given_on from public.prior_vaccinations where batch_id = p_batch) x
    group by medicine_id
  ) g
  where r.batch_id = p_batch and r.status = 'scheduled' and r.medicine_id = g.medicine_id
    and r.due_date < g.given + (r.copied_rule ->> 'min_gap_days')::int;
  perform set_config('app.server_write', v_before, true);
end $$;

-- Weight and laying rules wait for a measurement. The first one that reaches the value makes them due.
create function app.measured(p_batch uuid, p_trigger text, p_value numeric, p_day date) returns void
language plpgsql security definer set search_path = '' as $$
declare v_before text := coalesce(current_setting('app.server_write', true), '');
begin
  perform app.lock_batch(p_batch);
  perform set_config('app.server_write', 'on', true);
  update public.batch_plan_rules
  set due_date = p_day
  where batch_id = p_batch and status = 'scheduled' and due_date is null
    and copied_rule ->> 'trigger' = p_trigger and (copied_rule ->> 'value')::numeric <= p_value;
  -- Birds move on to the feed they are ready for. Earlier feeds they never got to are left out.
  update public.batch_plan_rules r
  set status = 'skipped', change_reason = 'The birds are ready for a later feed'
  where r.batch_id = p_batch and r.status = 'scheduled' and r.copied_rule ->> 'action' = 'feed_change'
    and exists (select 1 from public.batch_plan_rules l
                where l.batch_id = p_batch and l.due_date <= p_day and l.status in ('scheduled', 'done') and l.copied_rule ->> 'action' = 'feed_change'
                  and l.copied_rule ->> 'trigger' = p_trigger
                  and case when r.copied_rule ->> 'trigger' = p_trigger
                        then (l.copied_rule ->> 'value')::numeric > (r.copied_rule ->> 'value')::numeric
                        else p_trigger = 'laying_pct' end);
  perform set_config('app.server_write', v_before, true);
  perform app.sync_tasks(p_batch);
end $$;

create function app.check_weight() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  new.review_flags := '{}';
  if auth.uid() is not null then
    new.received_at := now();
    new.is_recent := true;
  end if;
  new.sample_date := app.farm_date(new.farm_id, new.recorded_at);
  perform app.require_placement(new.batch_id, new.house_id);
  if new.corrects_id is not null then
    v_old := app.corrected('weight_samples', new.corrects_id, new.farm_id,
      jsonb_build_object('batch_id', new.batch_id, 'house_id', new.house_id), new.recorded_at);
    new.sample_date := (v_old ->> 'sample_date')::date;
  end if;
  return new;
end $$;
create trigger t20_check before insert on public.weight_samples for each row execute function app.check_weight();

create function app.weight_added() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.birds_weighed > 0 then
    perform app.measured(new.batch_id, 'weight_g', new.average_g, new.sample_date);
  end if;
  return null;
end $$;
create trigger t50_plan after insert on public.weight_samples for each row execute function app.weight_added();

create function app.laying_changed() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_day date := app.farm_date(new.farm_id, new.collected_at);
  v_eggs integer;
  v_hens integer;
begin
  if not exists (select 1 from public.batch_plan_rules where batch_id = new.batch_id and status = 'scheduled' and due_date is null
                   and copied_rule ->> 'trigger' = 'laying_pct') then
    return null;
  end if;
  select sum(good + broken + dirty) into v_eggs from public.egg_collections_effective
  where batch_id = new.batch_id and app.farm_date(farm_id, collected_at) = v_day;
  select sum(live_birds) into v_hens from public.house_live_counts where batch_id = new.batch_id;
  if v_hens > 0 then
    perform app.measured(new.batch_id, 'laying_pct', v_eggs * 100.0 / v_hens, v_day);
  end if;
  return null;
end $$;
create trigger t60_plan after insert on public.egg_collections for each row execute function app.laying_changed();

-- Vet advice, treatments and doses ----------------------------------------------------------------

create function app.check_consultation() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null then
    new.received_at := now();
  end if;
  if new.consulted_on > app.farm_date(new.farm_id) then
    raise exception 'This date is in the future' using errcode = '23514';
  end if;
  -- Advice given in person is on file once written down. A call or message needs a photo of what the vet wrote.
  new.document_status := case new.channel when 'visit' then 'on_file' else 'awaiting_document' end;
  return new;
end $$;
create trigger t20_check before insert on public.vet_consultations for each row execute function app.check_consultation();

create or replace function app.check_attachment() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_found boolean;
begin
  if auth.uid() is not null then
    new.received_at := now();
    new.is_recent := true;
    new.upload_status := 'waiting';
  end if;
  if new.house_id is null then
    execute format('select exists (select 1 from public.%I where id = $1 and farm_id = $2)', new.linked_table)
      into v_found using new.linked_id, new.farm_id;
  else
    execute format('select exists (select 1 from public.%I where id = $1 and farm_id = $2 and house_id = $3)', new.linked_table)
      into v_found using new.linked_id, new.farm_id, new.house_id;
  end if;
  if not v_found then
    raise exception 'The record this photo belongs to does not exist' using errcode = '23503';
  end if;
  return new;
end $$;

create function app.document_arrived() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.linked_table = 'vet_consultations' and new.upload_status = 'uploaded' then
    update public.vet_consultations set document_status = 'on_file' where id = new.linked_id and document_status <> 'on_file';
  end if;
  return null;
end $$;
create trigger t50_document after update on public.attachments for each row execute function app.document_arrived();

create function app.check_treatment() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_medicine public.medicines;
  v_advice public.vet_consultations;
  v_today date := app.farm_date(new.farm_id);
  v_last date;
begin
  if tg_op = 'INSERT' then
    perform app.lock_batch(new.batch_id);
    select * into v_medicine from public.medicines where id = new.medicine_id and farm_id = new.farm_id;
    select * into v_advice from public.vet_consultations where id = new.consultation_id and farm_id = new.farm_id;
    if v_medicine.category = 'antibiotic' and (v_advice.id is null or v_advice.medicine_id is distinct from new.medicine_id
         or v_advice.batch_id is distinct from new.batch_id or v_advice.dose is null or v_advice.duration_days is null
         or v_advice.egg_withdrawal_days is null or v_advice.meat_withdrawal_days is null) then
      raise exception 'An antibiotic needs vet advice with the medicine, dose, duration and withdrawal period' using errcode = 'PF018';
    end if;
    if auth.uid() is not null then
      new.received_at := now();
      if new.start_date < v_today - 8 or new.start_date > v_today + 14 then
        raise exception 'Check the start date' using errcode = '23514';
      end if;
    end if;
    new.status := 'active';
    new.change_reason := null;
    new.withdrawal_consultation_id := null;
    -- The longer of the label and the vet. Only shorten_withdrawal() makes it shorter.
    new.egg_withdrawal_days := greatest(v_medicine.egg_withdrawal_days, v_advice.egg_withdrawal_days);
    new.meat_withdrawal_days := greatest(v_medicine.meat_withdrawal_days, v_advice.meat_withdrawal_days);
  elsif not app.by_server() then
    if coalesce(length(trim(new.change_reason)), 0) = 0 then
      raise exception 'Give a reason' using errcode = '23514';
    end if;
    if old.status <> 'active' or new.end_date < least(old.end_date, v_today) then
      raise exception 'This treatment cannot be changed like this' using errcode = '23514';
    end if;
    if new.status = 'cancelled' and exists (select 1 from public.treatment_doses_effective where treatment_id = new.id) then
      raise exception 'Medicine was already given. Stop the treatment instead.' using errcode = 'PF016';
    end if;
  end if;
  select greatest(new.end_date, max(app.farm_date(farm_id, given_at))) into v_last
  from public.treatment_doses_effective where treatment_id = new.id;
  v_last := coalesce(v_last, new.end_date);
  new.egg_withdrawal_end := v_last + new.egg_withdrawal_days;
  new.meat_withdrawal_end := v_last + new.meat_withdrawal_days;
  return new;
end $$;
create trigger t20_check before insert or update on public.treatments for each row execute function app.check_treatment();

create function app.treatment_changed() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform app.sync_tasks(new.batch_id);
  perform app.refresh_holds(new.batch_id);
  return null;
end $$;
create trigger t50_tasks after insert or update on public.treatments for each row execute function app.treatment_changed();

-- A manager may record any dose. A worker records those of their own tasks, or of the house they worked in that day.
create function app.may_give(p_farm uuid, p_task uuid, p_at timestamptz) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_perm(p_farm, 'medication.give') and (app.has_perm(p_farm, 'house.all') or exists (
    select 1 from public.tasks t where t.id = p_task and t.farm_id = p_farm
      and (t.assigned_to = (select auth.uid()) or app.assigned_on(p_farm, t.house_id, app.farm_date(p_farm, p_at)))))
$$;

create function app.check_dose() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb;
  v_task public.tasks;
  v_treatment public.treatments;
  v_medicine public.medicines;
  v_lot public.medicine_lots;
  v_day date;
begin
  new.review_flags := '{}';
  if auth.uid() is not null then
    new.received_at := now();
  end if;
  if new.corrects_id is not null then
    v_old := app.corrected('treatment_doses', new.corrects_id, new.farm_id, '{}', new.recorded_at);
    new.task_id := (v_old ->> 'task_id')::uuid;
    new.treatment_id := (v_old ->> 'treatment_id')::uuid;
    new.given_at := (v_old ->> 'given_at')::timestamptz;
    new.given_by := (v_old ->> 'given_by')::uuid;
  end if;
  if new.task_id is not null then
    select * into v_task from public.tasks where id = new.task_id and farm_id = new.farm_id;
    if v_task.medicine_id is null then
      raise exception 'This task has no medicine' using errcode = '23503';
    end if;
    new.treatment_id := v_task.treatment_id;
    new.batch_id := v_task.batch_id;
    new.house_id := v_task.house_id;
    new.medicine_id := v_task.medicine_id;
  end if;
  if new.treatment_id is not null then
    select * into v_treatment from public.treatments where id = new.treatment_id and farm_id = new.farm_id;
    if v_treatment.id is null or v_treatment.status = 'cancelled' then
      raise exception 'This treatment was cancelled' using errcode = '23503';
    end if;
    new.batch_id := v_treatment.batch_id;
    new.medicine_id := v_treatment.medicine_id;
  end if;
  perform app.lock_batch(new.batch_id);
  v_day := app.farm_date(new.farm_id, new.given_at);
  select * into v_medicine from public.medicines where id = new.medicine_id;
  if new.lot_id is not null then
    select * into v_lot from public.medicine_lots where id = new.lot_id and farm_id = new.farm_id;
    if v_lot.medicine_id is distinct from new.medicine_id then
      raise exception 'This lot holds another medicine' using errcode = '23503';
    end if;
    if v_lot.expiry_date < v_day and new.birds_treated > 0 then
      raise exception 'This lot expired on %', v_lot.expiry_date using errcode = 'PF019';
    end if;
  end if;
  new.egg_withdrawal_end := case when new.treatment_id is null then v_day + v_medicine.egg_withdrawal_days end;
  new.meat_withdrawal_end := case when new.treatment_id is null then v_day + v_medicine.meat_withdrawal_days end;
  if new.birds_treated > 0 then
    if new.lot_id is null then
      new.review_flags := array_append(new.review_flags, 'no_lot');
    end if;
    if new.birds_treated > coalesce((select sum(live_birds) from public.house_live_counts
         where batch_id = new.batch_id and (new.house_id is null or house_id = new.house_id)), 0) then
      new.review_flags := array_append(new.review_flags, 'exceeds_live_count');
    end if;
    if new.corrects_id is null and exists (select 1 from public.treatment_doses_effective d
         where d.batch_id = new.batch_id and d.medicine_id = new.medicine_id and d.house_id is not distinct from new.house_id
           and app.farm_date(d.farm_id, d.given_at) = v_day) then
      new.review_flags := array_append(new.review_flags, 'possible_duplicate');
    end if;
  end if;
  return new;
end $$;
create trigger t20_check before insert on public.treatment_doses for each row execute function app.check_dose();

create function app.dose_given() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_given boolean;
begin
  -- The stock follows the dose. A correction that names another lot cancels the first and books the second.
  if new.corrects_id is not null then
    insert into public.medicine_movements (id, farm_id, lot_id, type, quantity, treatment_dose_id, recorded_at, corrects_id, correction_reason, created_by)
    select gen_random_uuid(), m.farm_id, m.lot_id, 'used', 0, new.id, new.recorded_at, m.id, new.correction_reason, new.created_by
    from public.medicine_movements m where m.id = new.corrects_id;
  end if;
  if new.lot_id is not null and new.quantity > 0 and new.birds_treated > 0 then
    insert into public.medicine_movements (id, farm_id, lot_id, type, quantity, treatment_dose_id, recorded_at, created_by)
    values (new.id, new.farm_id, new.lot_id, 'used', new.quantity, new.id, new.recorded_at, new.created_by);
  end if;

  if new.task_id is not null then
    v_given := exists (select 1 from public.treatment_doses_effective where task_id = new.task_id);
    perform set_config('app.server_write', 'on', true);
    update public.tasks set status = case when v_given then 'done' else 'open' end, skip_reason = null,
      done_at = case when v_given then new.given_at end
    where id = new.task_id and status <> 'cancelled' and (status = 'done') <> v_given;
    perform set_config('app.server_write', '', true);
  end if;
  if new.treatment_id is not null then
    perform set_config('app.server_write', 'on', true);
    update public.treatments set end_date = end_date where id = new.treatment_id; -- counts the withdrawal again
    perform set_config('app.server_write', '', true);
  end if;
  perform app.keep_gaps(new.batch_id);
  perform app.sync_tasks(new.batch_id);
  perform app.refresh_holds(new.batch_id);
  return null;
end $$;
create trigger t50_follow after insert on public.treatment_doses for each row execute function app.dose_given();

create function app.check_medicine_movement() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb;
  v_have numeric;
begin
  perform pg_advisory_xact_lock(hashtextextended('lot:' || new.lot_id, 0));
  new.review_flags := '{}';
  if auth.uid() is not null then
    new.received_at := now();
  end if;
  if new.corrects_id is not null and new.type <> 'used' then
    v_old := app.corrected('medicine_movements', new.corrects_id, new.farm_id,
      jsonb_build_object('type', new.type, 'lot_id', new.lot_id), new.recorded_at);
  end if;
  v_have := coalesce((select available from public.medicine_stock where lot_id = new.lot_id), 0)
    + case when new.type in ('received', 'adjusted_up') then -1 else 1 end * coalesce((v_old ->> 'quantity')::numeric, 0);
  if new.type in ('used', 'wasted', 'adjusted_down') and new.quantity > v_have then
    new.review_flags := array_append(new.review_flags, 'exceeds_store');
  end if;
  if new.type in ('adjusted_up', 'adjusted_down') and (new.quantity > greatest(v_have, 0) * 0.05 or exists (
       select 1 from public.medicine_lots l join public.medicines m on m.id = l.medicine_id
       where l.id = new.lot_id and m.category = 'antibiotic')) then
    new.review_flags := array_append(new.review_flags, 'large_adjustment');
  end if;
  return new;
end $$;
create trigger t20_check before insert on public.medicine_movements for each row execute function app.check_medicine_movement();

create function app.check_prior_vaccination() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_batch public.batches;
begin
  if auth.uid() is not null then
    new.received_at := now();
  end if;
  select * into v_batch from public.batches where id = new.batch_id and farm_id = new.farm_id;
  if new.given_on < v_batch.hatch_date or new.given_on > app.farm_date(new.farm_id) then
    raise exception 'This date is before hatching or in the future' using errcode = '23514';
  end if;
  if new.batch_plan_rule_id is not null and not exists (
       select 1 from public.batch_plan_rules where id = new.batch_plan_rule_id and batch_id = new.batch_id
         and medicine_id = new.medicine_id and status = 'supplier_to_confirm') then
    raise exception 'This plan item is not waiting for the supplier' using errcode = '23503';
  end if;
  return new;
end $$;
create trigger t20_check before insert on public.prior_vaccinations for each row execute function app.check_prior_vaccination();

create function app.prior_confirmed() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('app.server_write', 'on', true);
  update public.batch_plan_rules set status = 'done', due_date = new.given_on where id = new.batch_plan_rule_id;
  perform set_config('app.server_write', '', true);
  perform app.keep_gaps(new.batch_id);
  perform app.sync_tasks(new.batch_id);
  return null;
end $$;
create trigger t50_plan after insert on public.prior_vaccinations for each row execute function app.prior_confirmed();

-- Actions that need internet ----------------------------------------------------------------------

create function public.activate_plan(p_template uuid, p_consultation uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.plan_templates;
begin
  select * into v from public.plan_templates where id = p_template for update;
  perform app.require(v.farm_id, case v.type when 'feeding' then 'feedplan.activate' else 'medplan.activate' end);
  if v.status <> 'draft' then
    raise exception 'This plan is not a draft' using errcode = 'PF012';
  end if;
  if not exists (select 1 from public.plan_rules where template_id = v.id and not is_removed) then
    raise exception 'This plan is empty' using errcode = 'PF021';
  end if;
  if v.type = 'medication' and not exists (
       select 1 from public.vet_consultations where id = p_consultation and farm_id = v.farm_id and document_status = 'on_file') then
    raise exception 'A medication plan needs vet advice on file' using errcode = 'PF020';
  end if;
  perform set_config('app.server_write', 'on', true);
  update public.plan_templates set status = 'retired' where breed_id = v.breed_id and type = v.type and status = 'active';
  update public.plan_templates
  set status = 'active', activated_by = auth.uid(), activated_at = now(), consultation_id = case v.type when 'medication' then p_consultation end
  where id = v.id;
  perform set_config('app.server_write', '', true);
  perform app.log(v.farm_id, 'activate_plan', 'plan_templates', v.id, jsonb_build_object('version', v.version, 'consultation', p_consultation));
end $$;

-- For a batch that was already here when its breed got a plan.
create function public.apply_plan(p_batch uuid, p_template uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_batch public.batches;
  v_plan public.plan_templates;
begin
  select * into v_batch from public.batches where id = p_batch for update;
  perform app.require(v_batch.farm_id, 'house.manage');
  select * into v_plan from public.plan_templates where id = p_template;
  if v_batch.status = 'closed' then
    raise exception 'This batch is closed' using errcode = 'PF005';
  end if;
  if v_plan.status is distinct from 'active' or v_plan.breed_id <> v_batch.breed_id
     or exists (select 1 from public.batch_plans where batch_id = p_batch and type = v_plan.type) then
    raise exception 'This plan does not fit this batch' using errcode = 'PF022';
  end if;
  perform app.start_plan(p_batch, p_template, greatest(v_batch.arrival_date, app.farm_date(v_batch.farm_id)));
  perform app.log(v_batch.farm_id, 'apply_plan', 'batches', p_batch, jsonb_build_object('template', p_template));
end $$;

-- The new period is the one in the newer advice, never a number somebody types here.
create function public.shorten_withdrawal(p_treatment uuid, p_consultation uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v public.treatments;
  a public.vet_consultations;
begin
  select * into v from public.treatments where id = p_treatment for update;
  perform app.require(v.farm_id, 'withdrawal.shorten');
  select * into a from public.vet_consultations where id = p_consultation and farm_id = v.farm_id;
  if a.id is null or a.document_status <> 'on_file' or a.batch_id is distinct from v.batch_id or a.medicine_id is distinct from v.medicine_id
     or a.id is not distinct from v.consultation_id or a.received_at <= v.received_at then
    raise exception 'This needs newer vet advice on file, for this batch and medicine' using errcode = 'PF020';
  end if;
  if not (coalesce(a.egg_withdrawal_days, v.egg_withdrawal_days) <= v.egg_withdrawal_days
          and coalesce(a.meat_withdrawal_days, v.meat_withdrawal_days) <= v.meat_withdrawal_days
          and (a.egg_withdrawal_days < v.egg_withdrawal_days or a.meat_withdrawal_days < v.meat_withdrawal_days)) then
    raise exception 'The new advice does not give a shorter period' using errcode = 'PF023';
  end if;
  perform set_config('app.server_write', 'on', true);
  update public.treatments
  set egg_withdrawal_days = coalesce(a.egg_withdrawal_days, egg_withdrawal_days),
      meat_withdrawal_days = coalesce(a.meat_withdrawal_days, meat_withdrawal_days), withdrawal_consultation_id = a.id
  where id = v.id;
  perform set_config('app.server_write', '', true);
  perform app.log(v.farm_id, 'shorten_withdrawal', 'treatments', v.id, jsonb_build_object('consultation', a.id,
    'egg_days', jsonb_build_array(v.egg_withdrawal_days, a.egg_withdrawal_days), 'meat_days', jsonb_build_array(v.meat_withdrawal_days, a.meat_withdrawal_days)));
end $$;

-- A breed the app knows starts with the targets and the draft feeding plan of the specification. Both must be
-- confirmed with the chick or feed supplier, which is why the plan is only a draft.
create function app.seed_isa_brown(p_farm uuid, p_breed uuid, p_by uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_plan uuid := gen_random_uuid();
begin
  insert into public.breed_targets (id, farm_id, breed_id, age_week, feed_g_min, feed_g_max, weight_g_min, weight_g_max, laying_pct, created_by)
  select gen_random_uuid(), p_farm, p_breed, w, f1, f2, g1, g2, l, p_by
  from (values (1, 10, 12, 64, 67, null::numeric), (4, 31, 33, 268, 283, null), (8, 49, 51, 671, 702, null), (12, 63, 65, 1054, 1099, null),
               (16, 75, 77, 1344, 1411, null), (18, 84, 86, 1455, 1545, 1.8), (20, 96, 96, null, null, 37.8), (25, 112, 112, null, null, 95.0),
               (40, 112, 112, null, null, 93.0), (60, 113, 113, null, null, 86.1)) t (w, f1, f2, g1, g2, l)
  on conflict do nothing;
  insert into public.plan_templates (id, farm_id, breed_id, type, name, version, created_by)
  values (v_plan, p_farm, p_breed, 'feeding', 'ISA Brown feeding', 1, p_by);
  insert into public.plan_rules (id, farm_id, template_id, action, title, trigger, value, window_days, created_by)
  select gen_random_uuid(), p_farm, v_plan, a, t, g, v, d, p_by
  from (values ('weighing', 'Weigh a sample of birds', 'age_day', 7, 2), ('weighing', 'Weigh a sample of birds', 'age_day', 28, 2),
               ('feed_change', 'Change to grower feed', 'weight_g', 268, 3), ('weighing', 'Weigh a sample of birds', 'age_day', 56, 2),
               ('feed_change', 'Change to pullet (developer) feed', 'weight_g', 876, 3), ('weighing', 'Weigh a sample of birds', 'age_day', 84, 2),
               ('weighing', 'Weigh a sample of birds', 'age_day', 112, 2), ('feed_change', 'Change to pre-lay feed', 'age_day', 112, 7),
               ('feed_change', 'Change to layer feed', 'laying_pct', 2, 3)) r (a, t, g, v, d);
end $$;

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

-- Farms from before this stage.
select app.seed_isa_brown(farm_id, id, created_by) from public.breeds where name = 'ISA Brown';

-- Runs every hour, see the first version. Plan tasks appear as their dates come near.
create or replace function app.refresh_windows() returns void language plpgsql security definer set search_path = '' as $$
declare v_batch uuid;
begin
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
  update public.weight_samples set is_recent = false
  where is_recent and sample_date < app.farm_date(farm_id) - app.setting(farm_id, 'history_days')::int;

  for v_batch in select id from public.batches where status <> 'closed' loop
    perform app.sync_tasks(v_batch);
  end loop;
  perform set_config('app.server_write', 'on', true);
  update public.tasks set is_recent = false
  where is_recent and status <> 'open' and due_date < app.farm_date(farm_id) - app.setting(farm_id, 'history_days')::int;
  perform set_config('app.server_write', '', true);
end $$;

-- Access ------------------------------------------------------------------------------------------

grant execute on function app.may_edit_plan(uuid, text), app.may_give(uuid, uuid, timestamptz) to authenticated, service_role;
revoke execute on function public.activate_plan(uuid, uuid), public.apply_plan(uuid, uuid), public.shorten_withdrawal(uuid, uuid) from public, anon;
grant execute on function public.activate_plan(uuid, uuid), public.apply_plan(uuid, uuid), public.shorten_withdrawal(uuid, uuid) to authenticated;

grant select, insert on public.breed_targets, public.medicines, public.medicine_lots, public.vet_contacts, public.vet_consultations,
  public.plan_templates, public.plan_rules, public.weight_samples, public.treatments, public.treatment_doses, public.medicine_movements,
  public.prior_vaccinations to authenticated;
grant select on public.batch_plans, public.batch_plan_rules, public.weight_samples_effective, public.treatment_doses_effective,
  public.medicine_stock to authenticated;
grant update (feed_g_min, feed_g_max, water_ml, weight_g_min, weight_g_max, laying_pct) on public.breed_targets to authenticated;
grant update (name, unit, egg_withdrawal_days, meat_withdrawal_days) on public.medicines to authenticated;
grant update (name, phone, licence_number) on public.vet_contacts to authenticated;
grant update (name, status) on public.plan_templates to authenticated;
grant update (action, title, instructions, trigger, value, window_days, min_gap_days, medicine_id, risk_level, is_removed) on public.plan_rules to authenticated;
grant update (due_date, status, change_reason) on public.batch_plan_rules to authenticated;
grant update (end_date, status, change_reason) on public.treatments to authenticated;

-- Everyone in the farm: a worker's phone needs names, lots and targets to record a dose or a weight.
do $$
declare t text;
begin
  foreach t in array array['breed_targets', 'medicines', 'medicine_lots'] loop
    execute format('create policy read on public.%I for select to authenticated using (app.is_member(farm_id))', t);
    execute format('create policy add on public.%I for insert to authenticated with check (app.has_perm(farm_id, ''house.manage''))', t);
    execute format('create policy edit on public.%I for update to authenticated using (app.has_perm(farm_id, ''house.manage'')) with check (app.has_perm(farm_id, ''house.manage''))', t);
  end loop;
  foreach t in array array['vet_consultations', 'plan_templates', 'plan_rules', 'batch_plans', 'batch_plan_rules', 'medicine_movements', 'prior_vaccinations'] loop
    execute format('create policy read on public.%I for select to authenticated using (app.has_perm(farm_id, ''house.all''))', t);
  end loop;
end $$;

create policy read on public.vet_contacts for select to authenticated using (app.has_perm(farm_id, 'house.manage'));
create policy add on public.vet_contacts for insert to authenticated with check (app.has_perm(farm_id, 'vet.record'));
create policy edit on public.vet_contacts for update to authenticated
  using (app.has_perm(farm_id, 'vet.record')) with check (app.has_perm(farm_id, 'vet.record'));
create policy add on public.vet_consultations for insert to authenticated
  with check (created_by = (select auth.uid()) and app.plausible_time(recorded_at) and app.has_perm(farm_id, 'vet.record'));

create policy add on public.plan_templates for insert to authenticated with check (app.may_edit_plan(farm_id, type));
create policy edit on public.plan_templates for update to authenticated
  using (app.may_edit_plan(farm_id, type)) with check (app.may_edit_plan(farm_id, type));
create policy add on public.plan_rules for insert to authenticated with check (
  app.may_edit_plan(farm_id, (select type from public.plan_templates t where t.id = template_id)));
create policy edit on public.plan_rules for update to authenticated
  using (app.may_edit_plan(farm_id, (select type from public.plan_templates t where t.id = template_id)))
  with check (app.may_edit_plan(farm_id, (select type from public.plan_templates t where t.id = template_id)));
create policy edit on public.batch_plan_rules for update to authenticated
  using (app.may_edit_plan(farm_id, (select type from public.batch_plans p where p.id = batch_plan_id)))
  with check (app.may_edit_plan(farm_id, (select type from public.batch_plans p where p.id = batch_plan_id)));

create policy read on public.weight_samples for select to authenticated using (app.can_see_house(farm_id, house_id));
create policy add on public.weight_samples for insert to authenticated
  with check (app.can_record(farm_id, house_id, created_by, recorded_at));

create policy read on public.treatments for select to authenticated using (app.can_see_batch(farm_id, batch_id));
create policy add on public.treatments for insert to authenticated with check (
  created_by = (select auth.uid()) and app.plausible_time(recorded_at) and app.has_perm(farm_id, 'treatment.start'));
create policy edit on public.treatments for update to authenticated
  using (app.has_perm(farm_id, 'treatment.start')) with check (app.has_perm(farm_id, 'treatment.start'));

create policy read on public.treatment_doses for select to authenticated using (app.can_see_batch(farm_id, batch_id));
create policy add on public.treatment_doses for insert to authenticated with check (
  created_by = (select auth.uid()) and app.plausible_time(recorded_at) and app.may_give(farm_id, task_id, given_at));

create policy add on public.medicine_movements for insert to authenticated with check (
  type <> 'used' and created_by = (select auth.uid()) and app.plausible_time(recorded_at) and app.has_perm(farm_id, 'stock.adjust'));
create policy add on public.prior_vaccinations for insert to authenticated with check (
  created_by = (select auth.uid()) and app.plausible_time(recorded_at) and app.has_perm(farm_id, 'vet.record'));

alter publication powersync add table
  public.breed_targets, public.medicines, public.medicine_lots, public.vet_contacts, public.vet_consultations, public.plan_templates,
  public.plan_rules, public.batch_plans, public.batch_plan_rules, public.weight_samples, public.treatments, public.treatment_doses,
  public.medicine_movements, public.prior_vaccinations;
