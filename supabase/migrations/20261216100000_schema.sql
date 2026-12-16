-- Stage 1 tables. IDs of synced farm records are UUIDs made on the device.
-- (farm_id, id) keys let every reference prove that both rows belong to the same farm.

create schema if not exists app; -- helper functions, not exposed over the API

-- People and access -------------------------------------------------------------------------------

create table public.farms (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) between 1 and 120),
  location    text,
  time_zone   text not null default 'Africa/Kigali',
  settings    jsonb not null default '{}', -- overrides for app.setting() defaults
  created_by  uuid references auth.users,
  created_at  timestamptz not null default now()
);

create table public.profiles (
  id          uuid primary key references auth.users on delete restrict,
  full_name   text not null,
  phone       text,
  language    text not null default 'en' check (language in ('rw', 'en', 'fr')),
  created_at  timestamptz not null default now()
);

-- Shared by all farms and changed only by migration.
create table public.roles (code text primary key, name text not null);
create table public.permissions (code text primary key, description text not null);
create table public.role_permissions (
  role_code       text not null references public.roles,
  permission_code text not null references public.permissions,
  primary key (role_code, permission_code)
);

create table public.farm_members (
  id               uuid primary key default gen_random_uuid(),
  farm_id          uuid not null references public.farms,
  user_id          uuid not null references public.profiles,
  role_code        text not null references public.roles,
  status           text not null default 'active' check (status in ('active', 'removed')),
  -- Copied from role_permissions by trigger, because sync streams read them.
  sees_all_houses  boolean not null default false,
  manages_houses   boolean not null default false,
  created_by       uuid default auth.uid(),
  created_at       timestamptz not null default now(),
  unique (farm_id, user_id)
);
create index farm_members_user on public.farm_members (user_id);

-- An invitation is matched by confirmed email and accepted by the person invited.
create table public.farm_invites (
  id          uuid primary key default gen_random_uuid(),
  farm_id     uuid not null references public.farms,
  email       text not null check (email = lower(trim(email)) and email like '%_@_%'),
  role_code   text not null references public.roles,
  status      text not null default 'pending' check (status in ('pending', 'accepted', 'cancelled')),
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  decided_at  timestamptz
);
create unique index one_pending_invite on public.farm_invites (farm_id, email) where status = 'pending';

-- Houses, breeds and batches ---------------------------------------------------------------------

create table public.houses (
  id          uuid primary key,
  farm_id     uuid not null references public.farms,
  name        text not null check (length(trim(name)) between 1 and 80),
  type        text not null check (type in ('brooding', 'rearing', 'laying')),
  capacity    integer not null check (capacity > 0),
  status      text not null default 'empty'
              check (status in ('empty', 'cleaning', 'ready', 'occupied', 'out_of_use')),
  created_by  uuid not null default auth.uid(),
  created_at  timestamptz not null default now(),
  unique (farm_id, name),
  unique (farm_id, id)
);

create table public.house_assignments (
  id          uuid primary key,
  farm_id     uuid not null references public.farms,
  user_id     uuid not null,
  house_id    uuid not null,
  start_date  date not null,
  end_date    date, -- access stops on this day; records dated up to it are still accepted
  is_active   boolean not null default true, -- kept by trigger and hourly job, read by RLS and sync
  created_by  uuid not null default auth.uid(),
  created_at  timestamptz not null default now(),
  check (end_date is null or end_date >= start_date),
  foreign key (farm_id, house_id) references public.houses (farm_id, id),
  foreign key (farm_id, user_id) references public.farm_members (farm_id, user_id)
);
create index house_assignments_user on public.house_assignments (user_id, house_id);

create table public.breeds (
  id            uuid primary key,
  farm_id       uuid not null references public.farms,
  name          text not null,
  supplier      text,
  guide_version text,
  created_by    uuid not null default auth.uid(),
  created_at    timestamptz not null default now(),
  unique (farm_id, id)
);

create table public.batches (
  id                    uuid primary key,
  farm_id               uuid not null references public.farms,
  code                  text not null check (length(trim(code)) between 1 and 40),
  breed_id              uuid not null,
  source                text not null, -- chick supplier
  arrival_type          text not null check (arrival_type in ('day_old', 'month_old')),
  hatch_date            date not null,
  hatch_date_estimated  boolean not null default false,
  arrival_date          date not null,
  arrival_weight_g      numeric check (arrival_weight_g >= 0),
  opening_count         integer not null check (opening_count > 0),
  status                text not null default 'open' check (status in ('open', 'close_requested', 'closed')),
  closed_date           date,
  health_warning        text,
  created_by            uuid not null default auth.uid(),
  created_at            timestamptz not null default now(),
  unique (farm_id, code),
  unique (farm_id, id),
  foreign key (farm_id, breed_id) references public.breeds (farm_id, id),
  check (arrival_date >= hatch_date),
  check ((status = 'closed') = (closed_date is not null))
);

create table public.batch_placements (
  id                   uuid primary key,
  farm_id              uuid not null references public.farms,
  batch_id             uuid not null,
  house_id             uuid not null,
  start_date           date not null,
  end_date             date,
  over_capacity_reason text,
  created_by           uuid not null default auth.uid(),
  created_at           timestamptz not null default now(),
  check (end_date is null or end_date >= start_date),
  foreign key (farm_id, batch_id) references public.batches (farm_id, id),
  foreign key (farm_id, house_id) references public.houses (farm_id, id)
);
create unique index one_open_placement_per_house on public.batch_placements (house_id) where end_date is null;
create index batch_placements_batch on public.batch_placements (batch_id);

-- Bird movements: insert-only events. The live count is always their sum, never a stored number. ---

create table public.bird_movements (
  id                uuid primary key,
  farm_id           uuid not null references public.farms,
  batch_id          uuid not null,
  house_id          uuid not null, -- the house birds leave, for a transfer
  to_house_id       uuid,          -- transfers only: one row holds both sides, so it can never be half saved
  type              text not null check (type in
                    ('placed', 'transfer', 'died', 'culled', 'removed', 'adjusted_up', 'adjusted_down')),
  quantity          integer not null check (quantity >= 0),
  cause             text, -- suspected cause (died, culled) or destination (removed)
  reason            text, -- adjustments and over-capacity
  review_flags      text[] not null default '{}', -- set by the server only
  recorded_at       timestamptz not null, -- when it was entered on the device
  event_at          timestamptz not null, -- when it counts: a correction keeps the time of the original
  received_at       timestamptz not null default now(), -- when the server got it
  corrects_id       uuid references public.bird_movements,
  correction_reason text,
  is_recent         boolean not null default true,
  created_by        uuid not null default auth.uid(),
  created_at        timestamptz not null default now(),
  foreign key (farm_id, batch_id) references public.batches (farm_id, id),
  foreign key (farm_id, house_id) references public.houses (farm_id, id),
  foreign key (farm_id, to_house_id) references public.houses (farm_id, id),
  constraint transfer_needs_both_houses check ((type = 'transfer') = (to_house_id is not null)),
  constraint transfer_between_houses check (to_house_id is distinct from house_id),
  constraint adjustment_needs_reason
    check (type not in ('adjusted_up', 'adjusted_down') or coalesce(length(trim(reason)), 0) > 0),
  constraint correction_needs_reason check (corrects_id is null or coalesce(length(trim(correction_reason)), 0) > 0)
);
-- Two corrections of one record would both count, so only the first is accepted.
create unique index one_correction_per_record on public.bird_movements (corrects_id) where corrects_id is not null;
create index bird_movements_batch on public.bird_movements (batch_id, house_id);
create index bird_movements_to_house on public.bird_movements (to_house_id) where to_house_id is not null;
create index bird_movements_house_time on public.bird_movements (house_id, event_at);

-- A correction replaces the row it points at. Quantity 0 cancels it.
create view public.bird_movements_effective with (security_invoker = true) as
select m.* from public.bird_movements m
where not exists (select 1 from public.bird_movements c where c.corrects_id = m.id);

create view public.house_live_counts with (security_invoker = true) as
select farm_id, batch_id, house_id, sum(delta)::int as live_birds
from (
  select farm_id, batch_id, house_id,
         case when type in ('placed', 'adjusted_up') then quantity else -quantity end as delta
  from public.bird_movements_effective
  union all
  select farm_id, batch_id, to_house_id, quantity
  from public.bird_movements_effective where type = 'transfer'
) d
group by farm_id, batch_id, house_id;

-- Approvals, audit log and records the server refused ---------------------------------------------

create table public.approvals (
  id            uuid primary key,
  farm_id       uuid not null references public.farms,
  action_type   text not null check (action_type in ('batch.close', 'stock.adjust')),
  target_table  text not null,
  target_id     uuid not null,
  payload       jsonb not null default '{}',
  reason        text not null,
  requested_by  uuid not null default auth.uid(),
  requested_at  timestamptz not null default now(),
  status        text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by    uuid,
  decided_at    timestamptz,
  decision_note text
);
create unique index one_pending_approval on public.approvals (action_type, target_id) where status = 'pending';

create table public.audit_log (
  id          bigint generated always as identity primary key,
  farm_id     uuid,
  user_id     uuid,
  action      text not null, -- insert, update or the name of the function that made the change
  table_name  text not null,
  record_id   uuid,
  old_value   jsonb,
  new_value   jsonb,
  at          timestamptz not null default now()
);
create index audit_log_farm on public.audit_log (farm_id, at desc);

create table public.sync_rejections (
  id           uuid primary key default gen_random_uuid(),
  farm_id      uuid not null references public.farms,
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
create unique index one_open_rejection on public.sync_rejections (user_id, table_name, record_id)
  where resolved_at is null;
