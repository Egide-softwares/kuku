-- Row Level Security. Reads follow the same scope as powersync/sync-streams.yaml: change them together.

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Start from nothing, then grant exactly what the app needs.
revoke all on all tables in schema public from anon, authenticated;
revoke delete, truncate on all tables in schema public from service_role;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges in schema app revoke execute on functions from public;

grant usage on schema app to authenticated, service_role;
revoke execute on all functions in schema app from public;
grant execute on function
  app.has_perm(uuid, text), app.is_member(uuid), app.farm_date(uuid, timestamptz),
  app.assigned_now(uuid, uuid), app.assigned_on(uuid, uuid, date),
  app.can_see_house(uuid, uuid), app.can_see_batch(uuid, uuid), app.plausible_time(timestamptz)
  to authenticated, service_role;

grant select on public.roles, public.permissions, public.role_permissions, public.farms, public.farm_members,
  public.farm_invites, public.houses, public.house_assignments, public.breeds, public.batches,
  public.batch_placements, public.bird_movements, public.bird_movements_effective, public.house_live_counts,
  public.approvals, public.audit_log, public.sync_rejections to authenticated;
-- Phone numbers are read through member_contacts() only.
grant select (id, full_name, language, created_at) on public.profiles to authenticated;

grant insert on public.houses, public.house_assignments, public.breeds, public.batches,
  public.batch_placements, public.bird_movements to authenticated;

grant update (name, location, time_zone, settings) on public.farms to authenticated;
grant update (full_name, phone, language) on public.profiles to authenticated;
grant update (name, type, capacity, status) on public.houses to authenticated;
grant update (name, supplier, guide_version) on public.breeds to authenticated;
grant update (end_date) on public.house_assignments to authenticated;
grant update (code, source, arrival_weight_g, health_warning) on public.batches to authenticated;
grant update (end_date) on public.batch_placements to authenticated;
grant update (resolved_by, resolved_at, resolution) on public.sync_rejections to authenticated;

-- System tables
create policy read on public.roles for select to authenticated using (true);
create policy read on public.permissions for select to authenticated using (true);
create policy read on public.role_permissions for select to authenticated using (true);

-- People
create policy read on public.farms for select to authenticated using (app.is_member(id));
create policy edit on public.farms for update to authenticated
  using (app.has_perm(id, 'users.manage')) with check (app.has_perm(id, 'users.manage'));

create policy read on public.profiles for select to authenticated using (
  id = (select auth.uid())
  or exists (select 1 from public.farm_members m where m.user_id = profiles.id and app.is_member(m.farm_id)));
create policy edit_own on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

create policy read on public.farm_members for select to authenticated using (app.is_member(farm_id));
create policy read on public.farm_invites for select to authenticated using (app.has_perm(farm_id, 'users.manage'));

create policy read on public.house_assignments for select to authenticated using (
  (user_id = (select auth.uid()) and app.is_member(farm_id)) or app.has_perm(farm_id, 'house.manage'));
create policy add on public.house_assignments for insert to authenticated
  with check (app.has_perm(farm_id, 'house.manage'));
create policy edit on public.house_assignments for update to authenticated
  using (app.has_perm(farm_id, 'house.manage')) with check (app.has_perm(farm_id, 'house.manage'));

-- Houses, breeds and batches
create policy read on public.houses for select to authenticated using (app.can_see_house(farm_id, id));
create policy add on public.houses for insert to authenticated with check (app.has_perm(farm_id, 'house.manage'));
create policy edit on public.houses for update to authenticated
  using (app.has_perm(farm_id, 'house.manage')) with check (app.has_perm(farm_id, 'house.manage'));

create policy read on public.breeds for select to authenticated using (app.is_member(farm_id));
create policy add on public.breeds for insert to authenticated with check (app.has_perm(farm_id, 'house.manage'));
create policy edit on public.breeds for update to authenticated
  using (app.has_perm(farm_id, 'house.manage')) with check (app.has_perm(farm_id, 'house.manage'));

create policy read on public.batches for select to authenticated using (app.can_see_batch(farm_id, id));
create policy add on public.batches for insert to authenticated
  with check (app.has_perm(farm_id, 'batch.open') and status = 'open');
create policy edit on public.batches for update to authenticated
  using (app.has_perm(farm_id, 'house.manage')) with check (app.has_perm(farm_id, 'house.manage'));

create policy read on public.batch_placements for select to authenticated
  using (app.can_see_house(farm_id, house_id));
create policy add on public.batch_placements for insert to authenticated
  with check (app.has_perm(farm_id, 'house.manage'));
create policy edit on public.batch_placements for update to authenticated
  using (app.has_perm(farm_id, 'house.manage')) with check (app.has_perm(farm_id, 'house.manage'));

-- Bird movements: insert only. Correction rules live in app.check_movement(), which reads the original.
create policy read on public.bird_movements for select to authenticated using (
  app.can_see_house(farm_id, house_id)
  or (to_house_id is not null and app.can_see_house(farm_id, to_house_id)));
create policy add on public.bird_movements for insert to authenticated with check (
  created_by = (select auth.uid())
  and app.plausible_time(recorded_at)
  and (
    app.has_perm(farm_id, 'house.manage')
    or (type in ('died', 'culled')
        and app.has_perm(farm_id, 'record.enter')
        and app.assigned_on(farm_id, house_id, app.farm_date(farm_id, recorded_at)))));

-- Approvals, audit log and rejected records
create policy read on public.approvals for select to authenticated using (
  app.has_perm(farm_id, 'approval.decide') or app.has_perm(farm_id, 'batch.close.request'));
create policy read on public.audit_log for select to authenticated using (app.has_perm(farm_id, 'audit.view'));
create policy read on public.sync_rejections for select to authenticated using (
  (user_id = (select auth.uid()) and app.is_member(farm_id)) or app.has_perm(farm_id, 'record.correct.any'));
create policy resolve on public.sync_rejections for update to authenticated
  using (app.has_perm(farm_id, 'record.correct.any')) with check (app.has_perm(farm_id, 'record.correct.any'));
