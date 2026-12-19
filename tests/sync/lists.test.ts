// A phone of a farm that has used the app for three years. It holds the last 30 days, the open batches and the
// stock balances; older months and closed batches come when a page asks for them.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { EGG_STORE_SQL } from '@/domain/eggs';
import { FEED_STOCK_SQL } from '@/domain/feed';
import { LIVE_COUNTS_SQL } from '@/domain/live-count';
import { addYears, createFarm, rows, type Run } from '../fixture.mjs';
import { Device, until } from './device';

let run: Run;
let owner: Device;
beforeAll(async () => {
  run = createFarm();
  addYears(run);
  owner = await Device.signIn(run, 'O');
  const [there] = rows<{ n: number }>(`select count(*)::int as n from egg_movements where farm_id = '${run.id('F1')}' and is_recent`);
  await until(async () => (await owner.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM egg_movements')).n === there!.n, 'the recent egg movements are on the phone', 90_000);
});

const count = async (table: string) => (await owner.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)).n;
const onServer = (table: string, where: string) => rows<{ n: number }>(`select count(*)::int as n from ${table} where farm_id = '${run.id('F1')}' and ${where}`)[0]!.n;

it('keeps 30 days of stock movements and farm care, and the open batches, but not three years', async () => {
  for (const table of ['egg_movements', 'feed_movements', 'manure_records', 'litter_records']) {
    const all = onServer(table, 'true');
    expect(await count(table), table).toBe(onServer(table, 'is_recent'));
    expect(await count(table), table).toBeLessThan(all / 10);
  }
  // A month on the phone, in the farm's days.
  const oldest = await owner.db.get<{ d: string }>('SELECT MIN(move_date) AS d FROM feed_movements');
  expect(oldest.d >= rows<{ d: string }>(`select (current_date - 31)::text as d`)[0]!.d).toBe(true);
  const open = `batch_id in (select id from batches where closed_date is null)`;
  for (const table of ['treatments', 'treatment_doses']) expect(await count(table), table).toBe(onServer(table, open));
  expect(await count('vet_consultations')).toBe(onServer('vet_consultations', `(batch_id is null or ${open})`));
});

it('gets an older month and a closed batch on demand, and lets them go again', async () => {
  const month = rows<{ m: string }>(`select to_char(current_date - 400, 'YYYY-MM') as m`)[0]!.m;
  const before = await count('egg_movements');
  const older = await owner.db.syncStream('older_records', { month }).subscribe({ ttl: 0 });
  const fetched = onServer('egg_movements', `history_month = '${month}'`);
  expect(fetched).toBeGreaterThan(50);
  // Slow when other phones sync at the same time: wait for the rows, not only for the first checkpoint.
  await until(async () => (await count('egg_movements')) === before + fetched, 'the older month arrived', 240_000);
  expect(await count('feed_movements')).toBeGreaterThan(onServer('feed_movements', 'is_recent'));

  const [closed] = rows<{ id: string }>(`select id from batches where farm_id = '${run.id('F1')}' and closed_date is not null order by closed_date limit 1`);
  const batch = await owner.db.syncStream('batch_history', { batch_id: closed!.id }).subscribe({ ttl: 0 });
  const treated = onServer('treatments', `batch_id = '${closed!.id}'`);
  expect(treated).toBeGreaterThan(0);
  await until(async () => (await owner.ids(`SELECT id FROM treatments WHERE batch_id = '${closed!.id}'`)).length === treated, 'the closed batch arrived', 240_000);

  // Without a time to live they leave as soon as the page lets go.
  older.unsubscribe();
  batch.unsubscribe();
  await until(async () => (await count('egg_movements')) === before, 'the older month left the phone', 120_000);
  expect(await owner.ids(`SELECT id FROM treatments WHERE batch_id = '${closed!.id}'`)).toEqual([]);
}, 600_000);
afterAll(() => owner.close());

const today = () => rows<{ d: string }>('select current_date::text as d')[0]!.d;

it('shows the same stocks as the server from 30 days of movements, quickly', async () => {
  const F1 = run.id('F1');
  const timed = async <T>(sql: string, args: unknown[] = []) => {
    const start = performance.now();
    const found = await owner.db.getAll<T>(sql, args);
    // Generous: about 50 ms here. Reading every treatment for every collection took seconds.
    expect(performance.now() - start).toBeLessThan(1000);
    return found;
  };
  const [eggs] = await timed<{ available: number; on_hold: number }>(EGG_STORE_SQL, ['+120 minutes', F1]);
  const [store] = rows<{ available: number; on_hold: number }>(`select available::int, on_hold::int from egg_store where farm_id = '${F1}'`);
  expect(eggs).toEqual(store);
  const feeds = await timed<{ id: string; available: number }>(FEED_STOCK_SQL, [today(), today(), F1]);
  const [feed] = rows<{ kg: number }>(`select available_kg::float as kg from feed_stock where feed_type_id = '${run.id('FT1')}'`);
  expect(feeds.find((f) => f.id === run.id('FT1'))!.available).toBeCloseTo(feed!.kg, 3);
  expect((await timed(LIVE_COUNTS_SQL)).length).toBeGreaterThanOrEqual(7);
});

it('reads the newest records of a list through an index', async () => {
  for (const [table, column] of [['egg_movements', 'recorded_at'], ['feed_movements', 'recorded_at'], ['egg_collections', 'collected_at'], ['daily_checks', 'check_date'], ['manure_records', 'recorded_at'], ['visitors', 'recorded_at']]) {
    const plan = await owner.db.getAll<{ detail: string }>(`EXPLAIN QUERY PLAN SELECT * FROM ${table} WHERE farm_id = ? ORDER BY ${column} DESC LIMIT 31`, [run.id('F1')]);
    const text = plan.map((p) => p.detail).join('; ');
    expect(text, table).toContain(`ps_data__${table}__newest`);
    expect(text, table).not.toContain('TEMP B-TREE');
  }
});
