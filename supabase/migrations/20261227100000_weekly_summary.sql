-- Every Monday morning the owner gets last week in one push message: eggs, deaths, feed, laying and what is still open.

create function app.weekly_summary(p_farm uuid, p_now timestamptz default now()) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := app.farm_time(p_farm, p_now)::date;
  v_to date := v_today - extract(isodow from v_today)::int; -- last Sunday
  v_from date := v_to - 6;
  v_week jsonb;
  v_before integer;
begin
  select jsonb_build_object(
      'eggs', coalesce(sum(good + broken + dirty), 0),
      'deaths', coalesce(sum(died + culled), 0),
      'feed', round(coalesce(sum(feed_kg), 0)),
      'percent', round(100.0 * sum(good + broken + dirty) filter (where egg_records > 0) / nullif(sum(birds) filter (where egg_records > 0), 0)),
      'missed', count(*) filter (where birds > 0 and not checked))
    into v_week
  from app.report_rows(p_farm, v_from, v_to);
  select coalesce(sum(good + broken + dirty), 0) into v_before from app.report_rows(p_farm, v_from - 7, v_from - 1);

  -- Last week's summary has done its job.
  update public.alerts set resolved_at = p_now where farm_id = p_farm and metric = 'weekly_summary' and resolved_at is null;
  perform app.raise_alert(p_farm, 'weekly_summary', v_from::text, jsonb_strip_nulls(v_week || jsonb_build_object(
    'date', v_from,
    'before', v_before,
    'now', (select coalesce(sum(c.live_birds), 0) from public.house_live_counts c join public.batches b on b.id = c.batch_id
            where c.farm_id = p_farm and b.status <> 'closed'),
    'open', (select count(*) from public.alerts where farm_id = p_farm and resolved_at is null and acted_at is null and metric <> 'weekly_summary'))),
    p_now => p_now);
end $$;

-- Hourly: a farm gets its summary on Monday at its morning hour, in its own time zone. The event key makes it once a week.
create function app.weekly_summaries(p_now timestamptz default now()) returns void language plpgsql security definer set search_path = '' as $$
declare v_farm uuid;
begin
  for v_farm in select f.id from public.farms f
    where extract(isodow from app.farm_time(f.id, p_now)) = 1 and extract(hour from app.farm_time(f.id, p_now)) >= app.setting(f.id, 'morning_hour')
      and exists (select 1 from public.batch_placements p where p.farm_id = f.id and p.end_date is null)
  loop
    begin
      perform app.weekly_summary(v_farm, p_now);
    exception when others then
      raise warning 'Weekly summary of farm % failed: %', v_farm, sqlerrm;
    end;
  end loop;
end $$;
select cron.schedule('weekly-summary', '15 * * * *', 'select app.weekly_summaries()');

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
    ('sync_refused', null, array['manager'], false), ('sync_stuck', 12, array['manager'], false), ('backup_late', 2, array['owner'], false),
    ('weekly_summary', null, array['owner'], false)) x (m, t, r, e)
  on conflict (farm_id, metric) do nothing
$$;
select app.seed_alert_rules(id) from public.farms;
