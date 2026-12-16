-- What PowerSync replicates. audit_log and farm_invites are never synced.
-- The login role is made outside migrations, because it has a password: docker/db/roles.sql locally,
-- docs/deploying.md for a hosted project.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'powersync_role') then
    grant usage on schema public to powersync_role;
    grant select on all tables in schema public to powersync_role;
    alter default privileges in schema public grant select on tables to powersync_role;
  end if;
end $$;

create publication powersync for table
  public.roles, public.permissions, public.role_permissions, public.farms, public.profiles, public.farm_members,
  public.houses, public.house_assignments, public.breeds, public.batches, public.batch_placements,
  public.bird_movements, public.approvals, public.sync_rejections;
