# Poultry farm database and access rules

Dec 16, 2026 · @Someone

## Summary

This is a first design of the data layer for the poultry farm app: Postgres tables on Supabase, Row Level Security (RLS) that checks every read and write on the server, and PowerSync Sync Streams that decide which rows reach each device. Stage 1 is written as SQL ready for review; later stages are specified table by table. Nothing has been run yet. Lines marked **Guess** are my assumptions, and the questions below need your answer before code is written.

### Design choices

- **Permissions, not roles, in every check.** One function, `app.has_perm(farm_id, 'batch.open')`, backs every policy. The spec's role table becomes rows in `role_permissions`, so a role can change without a migration.
- **Field records are events.** Field tables accept INSERT only. A correction is a new row whose `corrects_id` points at the old one, and an "effective" view hides rows that were corrected. The app has no UPDATE or DELETE on these tables.
- **Online-only actions go through database functions.** Approvals, closing a batch, activating a medication plan, shortening a withdrawal and user changes are Postgres functions called over the internet. The tables refuse those column changes from a plain write.
- **A server flag marks recent history.** Sync Streams cannot read the current date, so a nightly job sets `is_recent` on field records and `is_active` on house assignments. Workers sync only rows where those are true.
- **Uploads are idempotent.** The PowerSync connector sends new rows as plain INSERT and treats a duplicate key as already uploaded. A row the server refuses goes into `sync_rejections` for the manager, never dropped.
- **Status fields are text with check constraints**, not Postgres enum types, because they sync to SQLite as text and are easier to extend. **Guess.**
- **Farm time zone defaults to Africa/Kigali.** "Same day" and "today" use the farm's zone, not the phone's. **Guess.**

### Questions for you

1. **Transfers.** The spec asks for two linked rows, out and in. Offline uploads arrive as separate requests, so the pair can be half-saved. I recommend one row with `from_house_id` and `to_house_id`, shown as two lines in reports. Is that acceptable?
2. **Worker history.** How many days of history should a worker's phone keep? **Guess:** 14 days, plus every open task.
3. **Viewer scope.** Should the Viewer see visitor names and staff phone numbers? **Guess:** no; reports only.
4. **Worker health view.** Should workers see treatments and withdrawal dates for their houses, without vet documents? **Guess:** yes, so they know eggs are on hold.
5. **Large stock adjustment.** What size needs the owner's approval (open in the spec)? **Guess:** a farm setting, default 5% of stock or 50 kg, whichever is smaller.
6. **High deaths.** What counts as unusually high? **Guess:** more than 0.5% of live birds in a house in one day, or more than double the 7-day average.
7. **Same-day correction.** "Same day" means the farm-local date of the original record. **Guess.**

## Stage 1 schema

Stage 1 needs 15 tables: people and access, houses, breeds, batches, bird movements, approvals, the audit log and sync rejections. Every farm table has `id`, `farm_id`, `created_by` and `created_at`. Field records add `recorded_at`, `received_at`, `corrects_id`, `correction_reason` and `is_recent`. IDs are UUIDs made on the device; the server never generates them for synced tables.

### People and access

```sql
create schema if not exists app;   -- helper functions, not exposed over the API

create table farms (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  location    text,
  time_zone   text not null default 'Africa/Kigali',
  settings    jsonb not null default '{}',  -- thresholds: high deaths, large stock change, history days
  created_by  uuid references auth.users,
  created_at  timestamptz not null default now()
);

create table profiles (
  id          uuid primary key references auth.users on delete restrict,
  full_name   text not null,
  phone       text,
  language    text not null default 'rw' check (language in ('rw','en','fr')),
  created_at  timestamptz not null default now()
);

-- System tables, shared by all farms. Changed only by migration.
create table roles        (code text primary key, name text not null);
create table permissions  (code text primary key, description text not null);
create table role_permissions (
  role_code       text references roles,
  permission_code text references permissions,
  primary key (role_code, permission_code)
);

create table farm_members (
  id          uuid primary key default gen_random_uuid(),
  farm_id     uuid not null references farms,
  user_id     uuid not null references profiles,
  role_code   text not null references roles,
  status      text not null default 'active' check (status in ('invited','active','removed')),
  -- Copied from role_permissions by trigger, because sync streams cannot join to it.
  sees_all_houses  boolean not null default false,   -- has house.all
  manages_houses   boolean not null default false,   -- has house.manage
  created_by  uuid not null default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (farm_id, user_id)
);

create table house_assignments (
  id          uuid primary key,
  farm_id     uuid not null references farms,
  user_id     uuid not null references profiles,
  house_id    uuid not null,   -- foreign key to houses added after houses is created
  start_date  date not null,
  end_date    date,
  is_active   boolean not null default true,  -- kept by trigger and nightly job, read by sync
  created_by  uuid not null default auth.uid(),
  created_at  timestamptz not null default now(),
  check (end_date is null or end_date >= start_date)
);
```

### Houses, breeds and batches

```sql
create table houses (
  id          uuid primary key,
  farm_id     uuid not null references farms,
  name        text not null,
  type        text not null check (type in ('brooding','rearing','laying')),
  capacity    integer not null check (capacity > 0),
  status      text not null default 'empty'
              check (status in ('empty','cleaning','ready','occupied','out_of_use')),
  created_by  uuid not null default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (farm_id, name)
);

create table breeds (
  id            uuid primary key,
  farm_id       uuid not null references farms,
  name          text not null,          -- 'ISA Brown'
  supplier      text,
  guide_version text,
  created_by    uuid not null default auth.uid(),
  created_at    timestamptz not null default now()
);

create table batches (
  id                    uuid primary key,
  farm_id               uuid not null references farms,
  code                  text not null,
  breed_id              uuid not null references breeds,
  source                text not null,      -- chick supplier
  arrival_type          text not null check (arrival_type in ('day_old','month_old')),
  hatch_date            date not null,
  hatch_date_estimated  boolean not null default false,
  arrival_date          date not null check (arrival_date >= hatch_date),
  arrival_weight_g      numeric check (arrival_weight_g >= 0),
  opening_count         integer not null check (opening_count > 0),
  status                text not null default 'open'
                        check (status in ('open','close_requested','closed')),
  closed_date           date,
  health_warning        text,               -- e.g. 'vaccination record incomplete'
  created_by            uuid not null default auth.uid(),
  created_at            timestamptz not null default now(),
  unique (farm_id, code),
  check ((status = 'closed') = (closed_date is not null))
);

create table batch_placements (
  id                   uuid primary key,
  farm_id              uuid not null references farms,
  batch_id             uuid not null references batches,
  house_id             uuid not null references houses,
  start_date           date not null,
  end_date             date,
  over_capacity_reason text,
  created_by           uuid not null default auth.uid(),
  created_at           timestamptz not null default now(),
  check (end_date is null or end_date >= start_date)
);
-- A house has at most one open placement.
create unique index one_open_placement_per_house
  on batch_placements (house_id) where end_date is null;
```

### Bird movements

The live count is never stored. It is the sum of effective movements, the same formula the device uses.

```sql
create table bird_movements (
  id                uuid primary key,
  farm_id           uuid not null references farms,
  batch_id          uuid not null references batches,
  house_id          uuid not null references houses,   -- source house for a transfer
  to_house_id       uuid references houses,            -- transfers only (question 1)
  type              text not null check (type in
                    ('placed','transfer','died','culled','removed','adjusted_up','adjusted_down')),
  quantity          integer not null check (quantity >= 0),
  cause             text,      -- suspected cause (died, culled) or destination (removed)
  reason            text,      -- required for adjustments and over-capacity
  photo_id          uuid,      -- attachments.id, stage 2
  review_flags      text[] not null default '{}',  -- set by server only
  recorded_at       timestamptz not null,           -- device time of entry
  received_at       timestamptz not null default now(),  -- overwritten by trigger
  corrects_id       uuid references bird_movements,
  correction_reason text,
  is_recent         boolean not null default true,
  created_by        uuid not null default auth.uid(),
  created_at        timestamptz not null default now(),
  check ((type = 'transfer') = (to_house_id is not null)),
  check (to_house_id is distinct from house_id),
  check (type not in ('adjusted_up','adjusted_down') or reason is not null),
  check (corrects_id is null or correction_reason is not null)
);

-- A correction replaces the row it points at. Quantity 0 cancels it.
create view bird_movements_effective with (security_invoker = true) as
select m.* from bird_movements m
where not exists (select 1 from bird_movements c where c.corrects_id = m.id);

create view house_live_counts with (security_invoker = true) as
select farm_id, batch_id, house_id, sum(delta)::int as live_birds
from (
  select farm_id, batch_id, house_id,
         case when type in ('placed','adjusted_up') then quantity else -quantity end as delta
  from bird_movements_effective
  union all
  select farm_id, batch_id, to_house_id, quantity
  from bird_movements_effective where type = 'transfer'
) d
group by farm_id, batch_id, house_id;
```

### Approvals, audit log and sync rejections

```sql
create table approvals (
  id            uuid primary key,
  farm_id       uuid not null references farms,
  action_type   text not null check (action_type in ('batch.close','stock.adjust')),
  target_table  text not null,
  target_id     uuid not null,
  payload       jsonb not null default '{}',
  reason        text not null,
  requested_by  uuid not null default auth.uid(),
  requested_at  timestamptz not null default now(),
  status        text not null default 'pending'
                check (status in ('pending','approved','rejected','cancelled')),
  decided_by    uuid,
  decided_at    timestamptz,
  decision_note text
);

create table audit_log (
  id          bigint generated always as identity primary key,
  farm_id     uuid,
  user_id     uuid,
  action      text not null,      -- insert, update, rpc name
  table_name  text not null,
  record_id   uuid,
  old_value   jsonb,
  new_value   jsonb,
  at          timestamptz not null default now()
);

create table sync_rejections (
  id           uuid primary key default gen_random_uuid(),
  farm_id      uuid not null references farms,
  user_id      uuid not null,
  table_name   text not null,
  record_id    uuid,
  payload      jsonb not null,
  error        text not null,
  rejected_at  timestamptz not null default now(),
  resolved_by  uuid,
  resolved_at  timestamptz,
  resolution   text
);
```

### Triggers every table gets

```sql
-- Server stamps: the device cannot fake who or when.
create function app.stamp() returns trigger language plpgsql as $$
begin
  new.created_by := coalesce(auth.uid(), new.created_by);
  new.created_at := now();
  if tg_argv[0] = 'field' then
    new.received_at := now();
    new.review_flags := '{}';
    new.is_recent := true;
  end if;
  return new;
end $$;

-- No hard deletes for anyone, service role included.
create function app.block_delete() returns trigger language plpgsql as $$
begin
  raise exception 'Records cannot be deleted. Add a correction instead.';
end $$;

-- Audit: runs as the table owner, so the app cannot skip or edit it.
create function app.audit() returns trigger language plpgsql security definer
set search_path = '' as $$
begin
  insert into public.audit_log (farm_id, user_id, action, table_name, record_id, old_value, new_value)
  values (coalesce(new.farm_id, old.farm_id), auth.uid(), lower(tg_op), tg_table_name,
          coalesce(new.id, old.id),
          case when tg_op = 'UPDATE' then to_jsonb(old) end, to_jsonb(new));
  return null;
end $$;

-- Example for one field table; a migration loops over all of them.
create trigger stamp  before insert on bird_movements for each row execute function app.stamp('field');
create trigger nodel  before delete on bird_movements for each row execute function app.block_delete();
create trigger audit  after insert or update on bird_movements for each row execute function app.audit();
revoke delete, truncate on all tables in schema public from anon, authenticated, service_role;
```

### Rules enforced by table triggers

| Trigger | Table | What it does |
| --- | --- | --- |
| `flag_bird_movement` | bird\_movements | Adds `high_deaths` when deaths pass the farm threshold, `exceeds_live_count` when outflows pass the live count, and `possible_duplicate` when another user logged the same house, type and farm-local date. The row is always saved. |
| `check_capacity` | bird\_movements, batch\_placements | Rejects a placement or transfer that takes a house over capacity unless a reason is given by someone with `house.manage`. |
| `check_correction` | every field table | The corrected row must be in the same farm and table. A worker may correct only their own row from the same farm-local day. |
| `protect_last_owner` | farm\_members | Rejects removing or downgrading the last active owner. |
| `sync_assignment_active` | house\_assignments | Sets `is_active` from the dates; a nightly job repeats it as dates pass. |
| `fix_batch_identity` | batches | Rejects changes to `breed_id`, `arrival_type` and `hatch_date` outside the `correct_batch_dates` function, which needs a reason. |

### Roles and permissions seed

| Permission | Owner | Manager | Worker | Viewer |
| --- | --- | --- | --- | --- |
| `users.manage` | Yes |  |  |  |
| `house.manage` (houses, breeds, placements) | Yes | Yes |  |  |
| `house.all` (every house, not only assigned) | Yes | Yes |  | Yes, read only |
| `batch.open` | Yes | Yes |  |  |
| `batch.close.request` | Yes | Yes |  |  |
| `approval.decide` | Yes |  |  |  |
| `record.enter` (daily records, eggs, manure, cleaning) | Yes | Yes | Assigned houses |  |
| `record.correct.any` | Yes | Yes |  |  |
| `record.correct.own_same_day` | Yes | Yes | Yes |  |
| `feedplan.edit`, `feedplan.activate` | Yes | Yes |  |  |
| `medplan.draft` | Yes | Yes |  |  |
| `medplan.activate` | Yes |  |  |  |
| `vet.record`, `treatment.start` | Yes | Yes |  |  |
| `medication.give` | Yes | Yes | Assigned tasks |  |
| `withdrawal.shorten` | Yes |  |  |  |
| `stock.adjust` | Yes | Yes, large needs approval |  |  |
| `reports.view` | Yes | Yes |  | Yes |
| `audit.view` | Yes | Yes |  |  |

Bird movements other than deaths and culls (placed, transfer, removed, adjusted) need `house.manage`. **Guess**: the spec doesn't say who moves birds.

## Later stages

Stages 2 to 6 add 30 tables that follow the same patterns. Field tables (marked F) are insert-only events with the field-record columns; reference tables (marked R) are edited in place by owners and managers and audited. Every table has the common columns and the three standard triggers.

### Stage 2: daily work

| Table | Kind | Key columns | Written by | Rules |
| --- | --- | --- | --- | --- |
| `daily_checks` | F | batch\_id, house\_id, check\_date, water\_l, temp\_c, remarks, deaths\_entered (bool) | Worker (assigned), manager, owner | One expected per house per day; a missing one raises an alert. Two from different users on the same day are flagged `possible_duplicate`. Deaths and culls stay in `bird_movements`, linked by `daily_check_id`. |
| `egg_collections` | F | batch\_id, house\_id, collected\_at, good, broken, dirty, size\_grades (jsonb), sample\_weight\_g | Worker (assigned), manager, owner | Counts ≥ 0. Same house within 30 minutes by another user is flagged. **Guess**: 30 minutes. |
| `egg_movements` | F | type (in, out, broken, adjusted), quantity, batch\_id, destination, hold\_status | Manager, owner; `in` rows are made by a trigger from egg\_collections | `hold_status` is set by the server from withdrawal dates, never by the device. Available balance excludes `on_hold`. |
| `attachments` | F | linked\_table, linked\_id, file\_path, mime\_type, upload\_status | Anyone who can write the linked row | Storage bucket policy mirrors the linked row's access: path is `farm_id/house_id/…`. |
| `tasks` | R | batch\_id, house\_id, source\_rule\_id, type, due\_date, assigned\_to, status, skip\_reason, done\_at | Created by server and managers. Workers change only `status`, `done_at`, `skip_reason` on their own tasks | Skipping needs a reason. Column grants limit what a worker can change. |

### Stage 3: plans and health

| Table | Kind | Key columns | Written by | Rules |
| --- | --- | --- | --- | --- |
| `breed_targets` | R | breed\_id, age\_week, feed\_g\_min, feed\_g\_max, water\_ml, weight\_g\_min, weight\_g\_max, laying\_pct | Owner, manager | Seeded from the ISA Brown product guide; confirm with the supplier first. |
| `plan_templates` | R | breed\_id, type (feeding, medication), version, status (draft, active, retired), activated\_by, activated\_at | Draft: `feedplan.edit` or `medplan.draft`. Activate: function only | One active version per breed and type. Medication activation needs `medplan.activate` and vet advice on file. |
| `plan_rules` | R | template\_id, trigger (age\_day, weight\_g, laying\_pct), value, window\_days, min\_gap\_days, action, item\_id, risk\_level | Same as template, only while draft | Active templates are frozen; a change makes a new version. |
| `batch_plans` | R | batch\_id, template\_id, template\_version, status | Server, on batch open | Copied from the active version. |
| `batch_plan_rules` | R | batch\_plan\_id, copied\_rule (jsonb), due\_date, status (scheduled, supplier\_to\_confirm, done, skipped), change\_reason | Server; manager edits need a reason | Items dated before arrival become `supplier_to_confirm`, never overdue. |
| `vet_contacts` | R | name, phone, licence\_number | `vet.record` |  |
| `vet_consultations` | F | vet\_id, batch\_id, consulted\_on, channel (visit, phone, message), advice, medicine\_id, dose, duration\_days, egg\_withdrawal\_days, meat\_withdrawal\_days, document\_status (on\_file, awaiting\_document) | `vet.record` | Phone advice is `awaiting_document` until a photo is attached. |
| `medicines` | R | name, category (antibiotic, vaccine, vitamin, other), unit, egg\_withdrawal\_days, meat\_withdrawal\_days | Owner, manager |  |
| `medicine_lots` | R | medicine\_id, lot\_number, expiry\_date | Owner, manager | Expired lots are refused by a trigger on `treatment_doses`. |
| `medicine_movements` | F | lot\_id, type (received, used, wasted, adjusted), quantity, treatment\_dose\_id | Owner, manager; `used` rows come from doses | Large adjustments go through `approvals`. |
| `treatments` | F | batch\_id, medicine\_id, consultation\_id, dose, route, start\_date, end\_date, egg\_withdrawal\_end, meat\_withdrawal\_end, status | `treatment.start` | Antibiotics need a consultation. Withdrawal ends are computed by the server; shortening is a function needing `withdrawal.shorten` and a new consultation. |
| `treatment_doses` | F | treatment\_id or task\_id, lot\_id, birds\_treated, given\_by, given\_at | `medication.give`; workers only for tasks assigned to them | Lot must not be expired on `given_at`. |
| `prior_vaccinations` | F | batch\_id, vaccine (medicine\_id), given\_on, supplier\_proof\_attachment\_id | Owner, manager | Never assumed: a missing entry keeps the batch's health warning. |

### Stage 4: feed and alerts

| Table | Kind | Key columns | Written by | Rules |
| --- | --- | --- | --- | --- |
| `feed_types` | R | name, stage (starter, grower, pullet, pre\_lay, layer), bag\_weight\_kg | Owner, manager |  |
| `feed_movements` | F | feed\_type\_id, batch\_id, house\_id, type (received, used, wasted, adjusted), kg, bags, expiry\_date | `used`: worker (assigned), manager, owner. Others: owner, manager | Large adjustments go through `approvals`. |
| `alert_rules` | R | metric, threshold, period, recipients (roles), channel, escalate\_after | Owner | Seeded with the spec's starting thresholds. |
| `alerts` | F | rule\_id, batch\_id, house\_id, event\_key, raised\_at, acted\_at, escalated\_at | Server only | `event_key` is unique, so each event alerts once. **Guess**: the spec has no table for raised alerts. |
| `notifications` | F | user\_id, alert\_id, channel (push, sms), sent\_at, read\_at | Server; users set `read_at` on their own |  |
| `push_subscriptions` | R | user\_id, device\_label, endpoint, keys | Each user, own rows only | Not synced. |

### Stage 5: farm care

| Table | Kind | Key columns | Written by | Rules |
| --- | --- | --- | --- | --- |
| `manure_records` | F | house\_id, batch\_id, removed\_on, quantity, unit (bags, kg), storage, destination (own\_crops, given\_away, collected) | Worker (assigned), manager, owner |  |
| `litter_records` | F | house\_id, action (added, changed, topped\_up), material, condition (dry, damp, wet) | Worker (assigned), manager, owner |  |
| `cleaning_records` | F | house\_id, checklist (jsonb), product, dilution, done\_by, completed\_at | Worker (assigned), manager, owner | A placement trigger refuses a house whose latest cleaning since its last batch is not complete. |
| `visitors` | F | name, purpose, recent\_poultry\_contact, entered\_at, house\_ids | Worker, manager, owner | Personal data: not synced to the Viewer (question 3). |

### Stage 6: reports

No new tables. Reports read views such as `house_live_counts`, `daily_laying`, `batch_mortality` and `feed_stock_days`, all `security_invoker`, so RLS applies to them. A nightly job sets `is_recent = false` on field rows older than the farm's history window.

## Row Level Security

RLS is on for every table, and every policy calls one of five helper functions. Reads follow the same scope as the sync streams, so a device never holds a row the server would refuse to show. Writes that need internet are not policies at all: they are functions that check the permission, make the change and write the audit row in one transaction.

### Access by role, stage 1

| Table | Owner | Manager | Worker | Viewer |
| --- | --- | --- | --- | --- |
| farms | Read, edit | Read | Read | Read |
| profiles | Own row, colleagues' names | Same | Same | Same |
| farm\_members | Read; change by function | Read | Read names | Read names |
| house\_assignments | Read, write | Read, write | Own rows | None |
| houses, breeds | Read, write | Read, write | Assigned houses; all breeds | Read |
| batches | Read, open, edit | Read, open, edit | Batches in assigned houses | Read |
| batch\_placements | Read, write | Read, write | Assigned houses | Read |
| bird\_movements | Read, insert | Read, insert | Assigned houses; insert deaths and culls | Read |
| approvals | Read; decide by function | Read; request | None | None |
| audit\_log | Read online | Read online | None | None |
| sync\_rejections | Read, resolve | Read, resolve | Own rows | None |

Nobody has UPDATE or DELETE on bird\_movements or audit\_log. "Read online" means the table is not synced; it is queried from the server.

### Helper functions

```sql
-- All helpers are SECURITY DEFINER so policies don't recurse into farm_members' own RLS.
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

-- Assigned on a given farm-local date (the record's date, so offline entries still upload
-- after an assignment ends).
create function app.assigned(p_farm uuid, p_house uuid, p_on date default null) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.house_assignments a
    where a.farm_id = p_farm and a.house_id = p_house and a.user_id = (select auth.uid())
      and a.start_date <= coalesce(p_on, app.farm_date(p_farm))
      and (a.end_date is null or a.end_date >= coalesce(p_on, app.farm_date(p_farm))))
$$;

create function app.can_see_house(p_farm uuid, p_house uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_perm(p_farm, 'house.all') or app.assigned(p_farm, p_house)
$$;

create function app.can_see_batch(p_farm uuid, p_batch uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_perm(p_farm, 'house.all') or exists (
    select 1 from public.batch_placements p
    where p.batch_id = p_batch and p.end_date is null and app.assigned(p_farm, p.house_id))
$$;

-- Device time is trusted only within a window: not in the future, at most 7 days old. Guess: 7 days.
create function app.plausible_time(p_at timestamptz) returns boolean
language sql stable as $$
  select p_at <= now() + interval '10 minutes' and p_at >= now() - interval '7 days'
$$;
```

### Policies for stage 1

```sql
-- System tables: everyone signed in reads, nobody writes.
create policy read on roles            for select to authenticated using (true);
create policy read on permissions      for select to authenticated using (true);
create policy read on role_permissions for select to authenticated using (true);

create policy read   on farms for select to authenticated using (app.is_member(id));
create policy update on farms for update to authenticated
  using (app.has_perm(id, 'users.manage')) with check (app.has_perm(id, 'users.manage'));

create policy read on profiles for select to authenticated using (
  id = (select auth.uid()) or exists (
    select 1 from farm_members m where m.user_id = profiles.id and app.is_member(m.farm_id)));
create policy update_own on profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- Membership changes only through functions (online).
create policy read on farm_members for select to authenticated using (app.is_member(farm_id));

create policy read on house_assignments for select to authenticated
  using (user_id = (select auth.uid()) or app.has_perm(farm_id, 'house.manage'));
create policy write on house_assignments for all to authenticated
  using (app.has_perm(farm_id, 'house.manage')) with check (app.has_perm(farm_id, 'house.manage'));

create policy read on houses for select to authenticated using (app.can_see_house(farm_id, id));
create policy insert on houses for insert to authenticated with check (app.has_perm(farm_id, 'house.manage'));
create policy update on houses for update to authenticated
  using (app.has_perm(farm_id, 'house.manage')) with check (app.has_perm(farm_id, 'house.manage'));

create policy read on breeds for select to authenticated using (app.is_member(farm_id));
create policy insert on breeds for insert to authenticated with check (app.has_perm(farm_id, 'house.manage'));
create policy update on breeds for update to authenticated
  using (app.has_perm(farm_id, 'house.manage')) with check (app.has_perm(farm_id, 'house.manage'));

create policy read on batches for select to authenticated using (app.can_see_batch(farm_id, id));
create policy insert on batches for insert to authenticated
  with check (app.has_perm(farm_id, 'batch.open') and status = 'open');
create policy update on batches for update to authenticated
  using (app.has_perm(farm_id, 'house.manage')) with check (app.has_perm(farm_id, 'house.manage'));
-- Column grants: status, closed_date, breed_id, arrival_type and hatch_date change only in functions.
revoke update on batches from authenticated;
grant update (code, source, arrival_weight_g, health_warning) on batches to authenticated;

create policy read on batch_placements for select to authenticated
  using (app.can_see_house(farm_id, house_id));
create policy insert on batch_placements for insert to authenticated
  with check (app.has_perm(farm_id, 'house.manage'));
create policy update on batch_placements for update to authenticated
  using (app.has_perm(farm_id, 'house.manage')) with check (app.has_perm(farm_id, 'house.manage'));
revoke update on batch_placements from authenticated;
grant update (end_date) on batch_placements to authenticated;

-- Bird movements: insert only.
create policy read on bird_movements for select to authenticated using (
  app.can_see_house(farm_id, house_id)
  or (to_house_id is not null and app.can_see_house(farm_id, to_house_id)));
create policy insert on bird_movements for insert to authenticated with check (
  created_by = (select auth.uid())
  and app.plausible_time(recorded_at)
  and app.can_see_batch(farm_id, batch_id)
  and (
    app.has_perm(farm_id, 'house.manage')                       -- any movement type
    or (type in ('died','culled')
        and app.has_perm(farm_id, 'record.enter')
        and app.assigned(farm_id, house_id, app.farm_date(farm_id, recorded_at)))
  ));
-- Correction rules (same farm, own row, same day for workers) live in the check_correction trigger,
-- because they need to read the original row.

create policy read on approvals for select to authenticated using (
  app.has_perm(farm_id, 'approval.decide') or app.has_perm(farm_id, 'batch.close.request'));
create policy insert on approvals for insert to authenticated with check (
  requested_by = (select auth.uid()) and status = 'pending'
  and ((action_type = 'batch.close' and app.has_perm(farm_id, 'batch.close.request'))
    or (action_type = 'stock.adjust' and app.has_perm(farm_id, 'stock.adjust'))));

create policy read on audit_log for select to authenticated using (app.has_perm(farm_id, 'audit.view'));
revoke insert, update on audit_log from authenticated, anon;

create policy read on sync_rejections for select to authenticated using (
  user_id = (select auth.uid()) or app.has_perm(farm_id, 'record.correct.any'));
create policy resolve on sync_rejections for update to authenticated
  using (app.has_perm(farm_id, 'record.correct.any'))
  with check (app.has_perm(farm_id, 'record.correct.any'));
```

### Functions for online-only actions

| Function | Permission checked | What it does |
| --- | --- | --- |
| `create_farm(name, time_zone)` | Signed in | Creates the farm and makes the caller its owner. |
| `invite_member(farm, phone_or_email, role)` | `users.manage` | Creates the user if needed and the membership. |
| `change_member(farm, user, role, status)` | `users.manage` | Changes role or removes; the last-owner trigger still applies. Removal stops sync at once because every stream checks active membership. |
| `request_batch_close(batch, reason)` | `batch.close.request` | Sets status `close_requested` and adds an approval. |
| `decide_approval(approval, approve, note)` | `approval.decide` | Applies the action (closes the batch, posts the adjustment) or rejects it. |
| `correct_batch_dates(batch, hatch_date, estimated, reason)` | `house.manage` | Changes hatch date and re-dates the batch plan. |
| `report_rejection(table, record_id, payload, error)` | Member of the farm | Called by the upload connector when the server refuses a row. |

Each function is `security definer`, checks the permission first, and writes an audit row naming itself. Stage 3 adds `activate_plan` and `shorten_withdrawal`.

### Later stages follow four patterns

| Pattern | Read | Insert | Update |
| --- | --- | --- | --- |
| House field record (daily\_checks, egg\_collections, feed\_movements used, manure, litter, cleaning) | `can_see_house` | Own `created_by`, plausible time, `record.enter` and assigned on the record's date, or `house.all` with `record.enter` | None |
| Batch record (weight\_samples, treatments, consultations, prior\_vaccinations) | `can_see_batch` | Named permission (`treatment.start`, `vet.record`) | None |
| Reference data (breeds, feed types, medicines, lots, templates while draft) | `is_member` | Named permission | Same permission; frozen rows refused by trigger |
| Tasks | Own `assigned_to`, or `house.all` | `house.manage` or server | Worker: own task, columns `status`, `done_at`, `skip_reason` only |

Photos in Supabase Storage use the same rule: the object path starts with `farm_id/house_id/`, and the storage policy calls `app.can_see_house` on those parts.

## PowerSync sync streams

Sync Streams (config edition 3) replace the older bucket sync rules and are PowerSync's current format. Each stream below repeats a read rule from RLS, because RLS does not filter what PowerSync downloads ([PowerSync on RLS and Sync Streams](https://docs.powersync.com/integrations/supabase/rls-and-sync-streams.md)). Streams cannot read the current date or join to `role_permissions` directly, so they read three server-kept fields: `farm_members.sees_all_houses`, `house_assignments.is_active` and `is_recent` on field rows ([supported SQL](https://docs.powersync.com/sync/supported-sql)).

### Who gets what on the device

| Data | Owner, manager | Viewer | Worker |
| --- | --- | --- | --- |
| Roles, permissions, own farm, members, colleague names, breeds | Yes | Yes | Yes |
| Houses and placements | All | All | Assigned houses |
| Batches | All | All | Batches now in assigned houses |
| Bird movements | Open batches; closed ones on request | Same | Assigned houses, recent only |
| House assignments | All | None | Own |
| Approvals, sync rejections | All | None | Own rejections |
| Audit log | Never synced | Never | Never |

### Stage 1 config

```yaml
config:
  edition: 3

streams:
  # Everyone ---------------------------------------------------------------
  system:
    auto_subscribe: true
    queries:
      - SELECT * FROM roles
      - SELECT * FROM permissions
      - SELECT * FROM role_permissions

  farm_basics:
    auto_subscribe: true
    with:
      my_farms: SELECT farm_id FROM farm_members WHERE user_id = auth.user_id() AND status = 'active'
    queries:
      - SELECT id, name, location, time_zone, settings FROM farms WHERE id IN my_farms
      - SELECT * FROM farm_members WHERE farm_id IN my_farms
      - SELECT * FROM breeds WHERE farm_id IN my_farms

  colleagues:   # names only; phone numbers stay on the server
    auto_subscribe: true
    query: >
      SELECT id, full_name, language FROM profiles
      WHERE id IN (SELECT user_id FROM farm_members WHERE farm_id IN
                    (SELECT farm_id FROM farm_members
                     WHERE user_id = auth.user_id() AND status = 'active'))

  my_rejections:
    auto_subscribe: true
    query: SELECT * FROM sync_rejections WHERE user_id = auth.user_id()

  # Owner, manager, viewer: whole farm ------------------------------------
  farm_wide:
    auto_subscribe: true
    with:
      all_farms: >
        SELECT farm_id FROM farm_members
        WHERE user_id = auth.user_id() AND status = 'active' AND sees_all_houses = true
    queries:
      - SELECT * FROM houses WHERE farm_id IN all_farms
      - SELECT * FROM batches WHERE farm_id IN all_farms
      - SELECT * FROM batch_placements WHERE farm_id IN all_farms

  farm_wide_open_batches:
    auto_subscribe: true
    with:
      open_batches: >
        SELECT id FROM batches WHERE closed_date IS NULL AND farm_id IN
          (SELECT farm_id FROM farm_members
           WHERE user_id = auth.user_id() AND status = 'active' AND sees_all_houses = true)
    queries:
      - SELECT * FROM bird_movements WHERE batch_id IN open_batches

  batch_history:   # not auto: the batch page subscribes with { batch_id }
    query: >
      SELECT * FROM bird_movements
      WHERE batch_id = subscription.parameter('batch_id')
        AND farm_id IN (SELECT farm_id FROM farm_members
                        WHERE user_id = auth.user_id() AND status = 'active'
                          AND sees_all_houses = true)

  # Owner, manager only ---------------------------------------------------
  management:
    auto_subscribe: true
    with:
      managed_farms: >
        SELECT farm_id FROM farm_members
        WHERE user_id = auth.user_id() AND status = 'active' AND manages_houses = true
    queries:
      - SELECT * FROM house_assignments WHERE farm_id IN managed_farms
      - SELECT * FROM approvals WHERE farm_id IN managed_farms
      - SELECT * FROM sync_rejections WHERE farm_id IN managed_farms

  # Worker: assigned houses only -----------------------------------------
  my_assignments:
    auto_subscribe: true
    query: SELECT * FROM house_assignments WHERE user_id = auth.user_id()

  my_houses:
    auto_subscribe: true
    with:
      my_house_ids: >
        SELECT house_id FROM house_assignments
        WHERE user_id = auth.user_id() AND is_active = true
    queries:
      - SELECT * FROM houses WHERE id IN my_house_ids
      - SELECT * FROM batch_placements WHERE house_id IN my_house_ids AND end_date IS NULL
      - SELECT * FROM bird_movements WHERE house_id IN my_house_ids AND is_recent = true
      - SELECT * FROM bird_movements WHERE to_house_id IN my_house_ids AND is_recent = true

  my_batches:
    auto_subscribe: true
    query: >
      SELECT * FROM batches WHERE id IN
        (SELECT batch_id FROM batch_placements WHERE end_date IS NULL AND house_id IN
          (SELECT house_id FROM house_assignments
           WHERE user_id = auth.user_id() AND is_active = true))
```

An owner or manager also matches the worker streams if they have assignments; PowerSync stores each row once, so the overlap costs nothing.

### Rules that keep sync and RLS in step

- **Removing a user** goes through `change_member`, which sets the membership to `removed`, ends their assignments and sets `is_active = false` in the same transaction, then signs out their sessions. Every stream above loses its rows at the next sync, and the app calls `disconnectAndClear()` when it sees its own membership gone.
- **Changing role permissions** reruns the trigger that refreshes `sees_all_houses` and `manages_houses` for every member with that role.
- **The nightly job** (Supabase cron, farm-local 01:00) sets `is_active` on assignments from their dates and `is_recent = false` on field rows older than the farm's history window. Open tasks stay recent. **Guess**: 01:00.
- **Later stages** add queries to the same streams: house field tables join `my_houses` with `is_recent = true`, batch tables join `my_batches`, tasks sync where `assigned_to = auth.user_id() AND is_recent = true`, and the farm-wide streams gain one query per table.
- **Syntax check.** The config follows PowerSync's documentation as published in late 2026. Validate it with the PowerSync dashboard's validator before stage 1 ships, especially the nested subqueries in `colleagues` and `my_batches`.

## Test plan per role

Every role is tested in three ways on the test environment: RLS tests in the database, sync tests on a real PowerSync client, and a parity test that compares the two. Stage 1 cannot pass until all three are green for all four roles and the two tests in the spec's build plan pass.

### Fixture

One seed script builds the same data for every run.

| Item | Contents |
| --- | --- |
| Farm F1 | Houses H1, H2, H3; open batch B1 in H1, open batch B2 in H2, closed batch B0 that used H1 |
| Farm F2 | Owner O2, house H9, batch B9: checks nothing leaks between farms |
| Users in F1 | Owner O, manager M, viewer V, worker W1 assigned to H1, worker W2 assigned to H2 and formerly H3 (ended yesterday), removed worker WX |
| Movements | Recent and old (`is_recent = false`) rows in every house, one transfer H1 to H2, one correction chain |

### How each layer is tested

1. **RLS tests** use pgTAP with `supabase test db`. Each test runs `set local role authenticated` and sets `request.jwt.claims` to a fixture user, then tries a read or write and checks the result or error.
2. **Sync tests** run a headless PowerSync client per fixture user against the test instance, wait for the first full sync, and query the local SQLite.
3. **The parity test** loops over every user and synced table: the IDs on the device must equal the IDs that user can read through RLS, after the `is_recent` and open-batch filters. Any difference fails the build, which catches a stream and a policy drifting apart.

### Owner (O)

| ID | Check | Expected |
| --- | --- | --- |
| O-1 | Device after sync | All F1 houses, batches, placements, assignments, approvals; movements of B1 and B2; nothing from F2 |
| O-2 | Subscribe `batch_history` for B0, then for B9 | B0 rows arrive; B9 returns nothing |
| O-3 | `decide_approval` on M's close request | Batch B1 closed, approval approved, two audit rows |
| O-4 | Downgrade self while the only owner | Refused by `protect_last_owner` |
| O-5 | `change_member` removes W1 | W1's assignments inactive; W1's next sync holds no F1 data; W1's writes refused |
| O-6 | Delete any bird movement, even as service role | Refused by `block_delete` |
| O-7 | Update or insert into `audit_log` | Permission denied |

### Manager (M)

| ID | Check | Expected |
| --- | --- | --- |
| M-1 | Device after sync | Same as O-1 |
| M-2 | Open batch, create house, place birds | Allowed |
| M-3 | Place birds above capacity without a reason, then with one | Refused, then allowed and flagged |
| M-4 | Update `batches.status` to `closed` directly | Permission denied (column grant) |
| M-5 | `request_batch_close` on B1 | Status `close_requested`, pending approval |
| M-6 | `decide_approval` or `change_member` | Refused: no `approval.decide` or `users.manage` |
| M-7 | Correct W1's movement from three days ago with a reason | Allowed; effective view shows the new quantity |
| M-8 | Correction without a reason | Refused by check constraint |
| M-9 | Read `audit_log` online | Rows for F1 only |

### Worker (W1)

| ID | Check | Expected |
| --- | --- | --- |
| W-1 | Device after sync | H1, B1, its open placement, recent H1 movements including the H1-to-H2 transfer; no H2, H3, B2, B0, F2; no approvals, other assignments or phone numbers |
| W-2 | Record 5 deaths in H1 offline, reconnect | Uploaded; `received_at` set by server; live count down by 5 |
| W-3 | Insert a death row for H2 by API | Refused by RLS |
| W-4 | Insert a `placed` or `adjusted_up` row in H1 | Refused: needs `house.manage` |
| W-5 | Correct own row from today, then own row from yesterday, then M's row | Allowed, refused, refused |
| W-6 | Insert with `created_by` set to M | Refused by the insert check |
| W-7 | Insert with `recorded_at` 10 days old or 1 hour ahead | Refused by `plausible_time` |
| W-8 | Deaths above the high-death threshold | Saved and flagged `high_deaths` |
| W-9 | W2 records deaths in H3 dated yesterday, uploading today after the assignment ended | Allowed: assignment checked on the record's date |
| W-10 | Removed user WX syncs and writes | No F1 rows on device; every write refused |

### Viewer (V)

| ID | Check | Expected |
| --- | --- | --- |
| V-1 | Device after sync | Houses, batches, placements, movements of open batches; no assignments, approvals, rejections or phone numbers |
| V-2 | Any insert or update on any table | Refused |
| V-3 | Read `audit_log` | Empty |

### Build plan tests for stage 1

| ID | Test from the spec | How |
| --- | --- | --- |
| S-1 | Two phones in airplane mode record deaths in the same batch, reconnect, and both show the correct live count | W1 and M on two devices, both offline, each record deaths in H1; reconnect; both devices and `house_live_counts` agree, and the pair is flagged `possible_duplicate` |
| S-2 | A worker's device has no data from unassigned houses | Covered by W-1 and the parity test; also reassign W1 from H1 to H2 and confirm H1 rows leave the device |

## Sources

- Poultry farm management system specification (project file, Dec 16, 2026)
- [PowerSync: Sync Streams queries](https://docs.powersync.com/sync/streams/queries.md)
- [PowerSync: supported SQL](https://docs.powersync.com/sync/supported-sql)
- [PowerSync: RLS and Sync Streams with Supabase](https://docs.powersync.com/integrations/supabase/rls-and-sync-streams.md)
