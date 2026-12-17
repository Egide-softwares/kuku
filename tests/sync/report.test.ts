// The release test: one week on paper against the same week in Reports. Then two-step login, and what each
// phone says about itself.
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import { correctDay, correctEggs, recordDay, recordEggs, recordMovement } from '@/data/actions';
import { oldestWaiting, reportDevice } from '@/data/report-device';
import type { CheckRow, CollectionRow } from '@/data/schema';
import { addDays } from '@/domain/dates';
import { figures, type FarmReport } from '@/domain/reports';
import { createFarm, psql, readAs, rows, type Run } from '../fixture.mjs';
import { totp } from '../totp';
import { Device, until } from './device';

let run: Run;
let manager: Device;
let worker: Device;
const today = new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 10); // the farm's date
const sent = (d: Device) => until(async () => (await d.waiting()) === 0, 'everything is sent');

beforeAll(async () => {
  run = createFarm();
  [manager, worker] = (await Promise.all(['M', 'W1'].map((u) => Device.signIn(run, u)))) as [Device, Device];
});
afterEach(() => void vi.useRealTimers());
afterAll(() => Promise.all([manager, worker].map((d) => d?.close())));

// The paper sheet of House 3: 300 birds on the first morning. Written and added up by hand.
const PAPER = [
  // died, culled, good, broken, dirty, feed kg, water L, birds in the evening
  [1, 0, 240, 4, 6, 33, 60, 299],
  [0, 0, 246, 3, 5, 33, 61, 299],
  [2, 1, 238, 6, 4, 32.5, 60, 296],
  [0, 0, 242, 2, 8, 32.5, 62, 296],
  [1, 0, 235, 5, 5, 32, 59, 295],
  [0, 0, 244, 1, 3, 32, 60, 295],
  [0, 2, 239, 3, 6, 31.5, 58, 293],
] as const;
const TOTAL = { died: 4, culled: 3, good: 1684, broken: 24, dirty: 37, eggs: 1745, feedKg: 226.5, waterL: 420, birds: 293, missing: 0 };

it('acceptance: one week in Reports matches the paper records', async () => {
  const at = { batch_id: run.id('B3'), house_id: run.id('H3') };
  const first = addDays(today, -7);
  await manager.offline();
  for (const [i, [died, culled, good, broken, dirty, feed_kg, water_l]] of PAPER.entries()) {
    const day = addDays(first, i);
    if (i === 0) {
      // The server takes records of the last 7 days, so this day went up on its own evening.
      const { batch_id: b, house_id: h } = at;
      psql(`insert into egg_collections (id, farm_id, batch_id, house_id, collected_at, good, broken, dirty, recorded_at, created_by)
              select gen_random_uuid(), '${run.id('F1')}', '${b}', '${h}', x.t, x.good, x.broken, x.dirty, x.t, '${manager.userId}'
              from (values (timestamptz '${day} 09:00Z', ${Math.floor(good / 2)}, ${broken}, 0), (timestamptz '${day} 21:30Z', ${good - Math.floor(good / 2)}, 0, ${dirty})) x (t, good, broken, dirty);
            insert into daily_checks (id, farm_id, batch_id, house_id, check_date, deaths_entered, feed_kg, water_l, recorded_at, created_by)
              values (gen_random_uuid(), '${run.id('F1')}', '${b}', '${h}', '${day}', true, ${feed_kg}, ${water_l}, '${day} 15:00Z', '${manager.userId}');
            insert into bird_movements (id, farm_id, batch_id, house_id, type, quantity, recorded_at, event_at, created_by)
              values (gen_random_uuid(), '${run.id('F1')}', '${b}', '${h}', 'died', ${died}, '${day} 15:00Z', '${day} 15:00Z', '${manager.userId}');`);
      continue;
    }
    const who = { farmId: run.id('F1'), userId: manager.userId, today: day };
    const clock = (utc: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(`${day}T${utc}Z`) });
    // Half of the eggs before lunch, the rest late in the evening: 23:30 in Kigali is still the same day.
    clock('09:00:00');
    const half = Math.floor(good / 2);
    await recordEggs(manager.db, who, { ...at, good: half, broken, dirty: 0 });
    clock('15:00:00');
    if (i < 6) {
      await recordDay(manager.db, who, { ...at, died, culled, feed_kg, water_l, photos: [] });
    } else {
      // Somebody else already wrote down yesterday's feed, and got it wrong.
      const check = await manager.db.get<CheckRow>('SELECT * FROM daily_checks WHERE id = ?', [run.id('C3')]);
      await correctDay(manager.db, who, check, { feed_kg, water_l, why: 'Read the scale again' } as Parameters<typeof correctDay>[3]);
      await recordMovement(manager.db, who, { ...at, type: 'culled', quantity: culled });
    }
    clock('21:30:00');
    if (i === 4) {
      // Two digits swapped, and put right.
      const id = await recordEggs(manager.db, who, { ...at, good: 999, broken: 0, dirty });
      const row = await manager.db.get<CollectionRow>('SELECT * FROM egg_collections WHERE id = ?', [id]);
      await correctEggs(manager.db, who, row, { good: good - half, broken: 0, dirty, why: 'Typing mistake' });
    } else {
      await recordEggs(manager.db, who, { ...at, good: good - half, broken: 0, dirty });
    }
  }
  vi.useRealTimers();
  await manager.online();
  await sent(manager);
  expect(rows(`select error from sync_rejections where user_id = '${manager.userId}'`)).toEqual([]);

  const { data, error } = await manager.client.rpc('farm_report', { p_farm: run.id('F1'), p_from: first, p_to: addDays(today, -1) });
  expect(error).toBeNull();
  const report = data as FarmReport;
  const week = report.rows.filter((r) => r.house_id === run.id('H3'));
  expect(week.map((r) => [r.died, r.culled, r.good, r.broken, r.dirty, Number(r.feed_kg), Number(r.water_l), r.birds_end])).toEqual(PAPER.map((p) => [...p]));

  const all = figures(week, { batches: new Map(), targets: new Map(), today });
  expect(all).toMatchObject(TOTAL);
  // By hand: 1,745 eggs from 2,073 hen days, 226.5 kg of feed.
  expect(all.laying).toBeCloseTo(84.18, 2);
  expect(all.feedG).toBeCloseTo(109.26, 2);
  expect(all.perDozen).toBeCloseTo(1.558, 3);
  expect(all.brokenPct).toBeCloseTo(1.375, 3);

  // The whole batch: 300 placed, 4 died.
  expect(report.batches.find((b) => b.id === run.id('B3'))).toMatchObject({ placed: 300, live: 293, died: 4, culled: 3, eggs: 1745, hens_housed: 299 });
});

it('tells the manager which phone does not get its records through', async () => {
  const me = { device: crypto.randomUUID(), label: 'Test phone', version: '1', errors: [{ message: 'TypeError: x is undefined', path: '/eggs' }] };
  await worker.offline();
  await worker.record('B1', 'H1', 'died', 1);
  const then = new Date(Date.now() - 13 * 3600_000);
  const seen = await oldestWaiting(worker.db, null, then);
  expect(seen).toEqual({ waiting: 1, mark: { id: expect.any(Number) as number, since: then.toISOString() } });
  await worker.record('B1', 'H1', 'died', 1);
  // Still the same record in front, so the time stays.
  expect(await oldestWaiting(worker.db, seen.mark)).toEqual({ waiting: 2, mark: seen.mark });
  expect(await reportDevice(worker.client, me, { waiting: 2, mark: seen.mark })).toBe(true);
  rows(`select app.check_upkeep('${run.id('F1')}', now())`);
  await until(async () => (await manager.ids(`SELECT id FROM alerts WHERE metric = 'sync_stuck' AND resolved_at IS NULL`)).length === 1, 'the manager is told');
  const upkeep = (await manager.client.rpc('farm_upkeep', { p_farm: run.id('F1') })).data as { phones: object[]; errors: object[] };
  expect(upkeep.phones).toMatchObject([{ person: 'Wanda One', label: 'Test phone', waiting: 2 }]);
  expect(upkeep.errors).toMatchObject([{ message: 'TypeError: x is undefined', times: 1 }]);
  expect((await worker.client.rpc('farm_upkeep', { p_farm: run.id('F1') })).error?.code).toBe('42501');

  await worker.online();
  await sent(worker);
  const empty = await oldestWaiting(worker.db, seen.mark);
  expect(empty).toEqual({ waiting: 0, mark: null });
  await reportDevice(worker.client, { ...me, errors: [] }, empty);
  rows(`select app.check_upkeep('${run.id('F1')}', now())`);
  await until(async () => (await manager.ids(`SELECT id FROM alerts WHERE metric = 'sync_stuck' AND resolved_at IS NULL`)).length === 0, 'the alert ends');
});

it('asks for the second step everywhere once it is on, and loses no record on the way', async () => {
  const farm = run.id('F1');
  const owner = await Device.signIn(run, 'O');
  const old = await Device.signIn(run, 'O'); // another phone, signed in with the password alone
  try {
    await old.offline();
    const waiting = await old.record('B1', 'H1', 'died', 1);

    await owner.offline();
    const { data: factor } = await owner.client.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Test' });
    if (factor?.type !== 'totp') throw new Error('No second step');
    const { error } = await owner.client.auth.mfa.challengeAndVerify({ factorId: factor.id, code: totp(factor.totp.secret) });
    expect(error).toBeNull();
    await owner.online();
    await until(async () => (await owner.ids('SELECT id FROM farms')).length === 1, 'the phone with the code has the farm');
    expect((await owner.client.rpc('farm_report', { p_farm: farm, p_from: today, p_to: today })).error).toBeNull();

    // A new login with only the password.
    const { createClient } = await import('@supabase/supabase-js');
    const thief = createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_ANON_KEY!, { auth: { persistSession: false } });
    const { data: login } = await thief.auth.signInWithPassword({ email: run.email('O'), password: run.password });
    expect(login.session).not.toBeNull();
    for (const table of ['farms', 'houses', 'batches', 'bird_movements', 'audit_log', 'visitors', 'farm_invites']) expect((await thief.from(table).select('id')).data ?? [], table).toEqual([]);
    expect((await thief.rpc('farm_report', { p_farm: farm, p_from: today, p_to: today })).error?.code).toBe('42501');
    expect((await thief.rpc('change_member', { p_farm: farm, p_user: run.id('M'), p_role: 'owner', p_status: 'active' })).error?.code).toBe('42501');

    // The old phone cannot send, but keeps what it has.
    await old.online();
    await new Promise((r) => setTimeout(r, 4000));
    expect(await old.waiting()).toBe(1);
    expect(rows(`select 1 from bird_movements where id = '${waiting}'`)).toEqual([]);
    expect(rows(`select error from sync_rejections where user_id = '${old.userId}'`)).toEqual([]);
    // With the code, the record goes through.
    const { data: again } = await thief.auth.mfa.listFactors();
    const entered = await thief.auth.mfa.challengeAndVerify({ factorId: again!.totp[0]!.id, code: totp(factor.totp.secret, Date.now() + 30_000) });
    expect(entered.error).toBeNull();
    await old.offline();
    await old.client.auth.setSession((await thief.auth.getSession()).data.session!);
    await old.online();
    await sent(old);
    expect(rows(`select 1 from bird_movements where id = '${waiting}'`)).toHaveLength(1);
  } finally {
    await Promise.all([owner.close(), old.close()]);
  }
  expect(readAs(run.id('O'), 'select count(*) from farms')).toBe(0); // a login without the code, seen from the database
});
