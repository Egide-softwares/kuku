-- More reports: broilers, eggs leaving the store, isolation, and the results of a batch.
-- The two functions are as they were, with the new figures added at the end.

create or replace function app.report_batch_totals(p_farm uuid, p_batch uuid, p_to date) returns jsonb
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
    || jsonb_build_object(
    -- Broilers: what the breed is sold at, the chicks' weight, every weigh-in day and the birds sold by weight.
    'purpose', (select purpose from public.breeds where id = b.breed_id), 'market_weight_g', (select market_weight_g from public.breeds where id = b.breed_id),
    'arrival_weight_g', b.arrival_weight_g,
    'weigh_ins', case when (select purpose from public.breeds where id = b.breed_id) = 'meat' then (
       select coalesce(jsonb_agg(jsonb_build_object('date', d, 'birds', n, 'average_g', g) order by d), '[]') from (
         select w.sample_date as d, sum(w.birds_weighed) as n, round(sum(w.birds_weighed * w.average_g) / sum(w.birds_weighed), 1) as g
         from public.weight_samples_effective w where w.batch_id = b.id and w.sample_date <= p_to and w.birds_weighed > 0 group by 1) x) end,
    'sold', (select coalesce(sum(m.quantity), 0) from public.bird_movements_effective m
             where m.batch_id = b.id and m.type = 'removed' and m.cause = 'sold' and app.farm_date(p_farm, m.event_at) <= p_to),
    'sold_kg', (select coalesce(sum(m.weight_kg), 0) from public.bird_movements_effective m
                where m.batch_id = b.id and m.type = 'removed' and m.cause = 'sold' and app.farm_date(p_farm, m.event_at) <= p_to),
    -- Isolation: birds that went in, came back out, and were lost there.
    'isolated', (select coalesce(sum(m.quantity), 0) from public.bird_movements_effective m join public.houses h on h.id = m.to_house_id
                 where m.batch_id = b.id and m.type = 'transfer' and h.type = 'isolation' and app.farm_date(p_farm, m.event_at) <= p_to),
    'recovered', (select coalesce(sum(m.quantity), 0) from public.bird_movements_effective m join public.houses h on h.id = m.house_id
                  where m.batch_id = b.id and m.type = 'transfer' and h.type = 'isolation' and app.farm_date(p_farm, m.event_at) <= p_to),
    'lost_isolated', (select coalesce(sum(m.quantity), 0) from public.bird_movements_effective m join public.houses h on h.id = m.house_id
                      where m.batch_id = b.id and m.type in ('died', 'culled') and h.type = 'isolation' and app.farm_date(p_farm, m.event_at) <= p_to))
  from b left join r on true group by b.id, b.code, b.breed_id, b.source, b.arrival_type, b.hatch_date, b.hatch_date_estimated, b.arrival_date, b.closed_date, b.arrival_weight_g
$$;

create or replace function public.farm_report(p_farm uuid, p_from date, p_to date) returns jsonb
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
               where f.farm_id = p_farm group by f.id, f.name) x),
    -- Eggs that left the store in the period, by where they went, and what the store holds now.
    'eggs_out', (select coalesce(jsonb_agg(to_jsonb(x) order by x.type, x.destination), '[]') from (
               select m.type, m.destination, sum(m.quantity)::int as eggs from public.egg_movements m
               where m.farm_id = p_farm and m.type in ('out', 'broken', 'discarded', 'adjusted_down', 'adjusted_up') and m.moved_on between p_from and v_to
                 and not exists (select 1 from public.egg_movements c where c.corrects_id = m.id)
               group by 1, 2 having sum(m.quantity) > 0) x),
    'egg_stock', (select jsonb_build_object('available', coalesce(sum(available), 0), 'on_hold', coalesce(sum(on_hold), 0)) from public.egg_store where farm_id = p_farm));
end $$;
