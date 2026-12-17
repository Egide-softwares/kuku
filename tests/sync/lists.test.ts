// A phone of a farm that has used the app for three years.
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
  const [there] = rows<{ n: number }>(`select count(*)::int as n from egg_movements where farm_id = '${run.id('F1')}'`);
  await until(async () => (await owner.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM egg_movements')).n === there!.n, 'every egg movement is on the phone', 90_000);
});
afterAll(() => owner.close());

const today = () => rows<{ d: string }>('select current_date::text as d')[0]!.d;

it('works out the stocks and live birds of three years quickly, and the same as the server', async () => {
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
