// The two acceptance tests of stage 1, on real sync clients.
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createFarm, psql, rows, type Run } from '../fixture.mjs';
import { Device, until } from './device';

const serverLive = (run: Run, batch: string) =>
  rows<{ live: number }>(`select sum(live_birds)::int as live from house_live_counts where batch_id = '${run.id(batch)}'`)[0]?.live;

async function allSettled(devices: Device[], batch: string, expected: number) {
  for (const d of devices) {
    await until(async () => (await d.waiting()) === 0 && (await d.live(batch)) === expected, `the phone shows ${expected}`);
  }
}

describe('two offline phones converge on the right live count', () => {
  it.each(['worker first', 'manager first', 'together'])('reconnecting %s', async (order) => {
    const run = createFarm();
    const [a, m] = await Promise.all([Device.signIn(run, 'W1'), Device.signIn(run, 'M')]);
    expect(await a.live('B1')).toBe(1000);
    expect(await m.live('B1')).toBe(1000);

    await Promise.all([a.offline(), m.offline()]);
    const ids = [await a.record('B1', 'H1', 'died', 5)];
    expect(await a.live('B1')).toBe(995);
    expect(await a.waiting()).toBe(1);
    ids.push(await m.record('B1', 'H1', 'died', 3), await m.record('B1', 'H1', 'culled', 2));
    expect(await m.live('B1')).toBe(995);
    expect(await m.waiting()).toBe(2);
    ids.push(await a.record('B1', 'H1', 'died', 1));
    expect(await a.live('B1')).toBe(994);
    expect(serverLive(run, 'B1')).toBe(1000);

    const [first, second] = order === 'manager first' ? [m, a] : [a, m];
    if (order === 'together') await Promise.all([a.online(), m.online()]);
    else {
      await first.online();
      await until(async () => (await first.waiting()) === 0, 'the first phone has uploaded');
      await second.online();
    }
    await allSettled([a, m], 'B1', 989);
    expect(serverLive(run, 'B1')).toBe(989);

    const stored = rows<{ id: string; ok: boolean }>(
      `select id, recorded_at <= received_at as ok from bird_movements
       where batch_id = '${run.id('B1')}' and type <> 'placed'`,
    );
    expect(stored.map((r) => r.id).sort()).toEqual([...ids].sort());
    expect(stored.every((r) => r.ok)).toBe(true);
    await Promise.all([a.close(), m.close()]);
  });

  it('keeps and flags both records when more birds die than the batch has', async () => {
    const run = createFarm();
    const correction = randomUUID();
    const placed = rows<{ id: string }>(`select id from bird_movements where batch_id = '${run.id('B1')}' and type = 'placed'`)[0]!;
    psql(`insert into bird_movements (id, farm_id, batch_id, house_id, type, quantity, recorded_at, event_at, corrects_id, correction_reason, created_by)
      values ('${correction}', '${run.id('F1')}', '${run.id('B1')}', '${run.id('H1')}', 'placed', 5, now(), now(), '${placed.id}', 'Test', '${run.id('O')}')`);
    const [a, m] = await Promise.all([Device.signIn(run, 'W1'), Device.signIn(run, 'M')]);
    await Promise.all([a.offline(), m.offline()]);
    await a.record('B1', 'H1', 'died', 4);
    await m.record('B1', 'H1', 'died', 4);
    await Promise.all([a.online(), m.online()]);
    await allSettled([a, m], 'B1', -3);
    const flags = rows<{ review_flags: string[] }>(
      `select review_flags from bird_movements where batch_id = '${run.id('B1')}' and type = 'died'`,
    ).flatMap((r) => r.review_flags);
    expect(flags).toContain('exceeds_live_count');
    expect(flags).toContain('possible_duplicate');
    await Promise.all([a.close(), m.close()]);
  });

  it('never drops a record the server refuses', async () => {
    const run = createFarm();
    const a = await Device.signIn(run, 'W1');
    const id = await a.record('B1', 'H1', 'removed', 10); // needs house.manage
    const good = await a.record('B1', 'H1', 'died', 1);
    await until(async () => (await a.waiting()) === 0 && (await a.live('B1')) === 999, 'the queue is empty');
    await until(
      async () => (await a.ids('SELECT record_id AS id FROM sync_rejections WHERE resolved_at IS NULL')).includes(id),
      'the refused record is listed',
    );
    expect(rows(`select 1 from bird_movements where id = '${good}'`)).toHaveLength(1);
    await a.close();
  });
});

describe("a worker's phone holds no unassigned house data", () => {
  it('follows assignments and removal', async () => {
    const run = createFarm();
    const w = await Device.signIn(run, 'W1');
    const houses = () => w.ids('SELECT id FROM houses');
    const others = (house: string) =>
      w.ids(`SELECT id FROM bird_movements WHERE house_id <> '${run.id(house)}' AND IFNULL(to_house_id, '') <> '${run.id(house)}'`);
    expect(await houses()).toEqual([run.id('H1')]);
    expect(await others('H1')).toEqual([]);

    psql(`insert into house_assignments (id, farm_id, user_id, house_id, start_date, created_by)
      values (gen_random_uuid(), '${run.id('F1')}', '${run.id('W1')}', '${run.id('H2')}', current_date - 1, '${run.id('O')}')`);
    await until(async () => (await houses()).length === 2, 'House 2 arrives');
    expect(await houses()).toEqual([run.id('H1'), run.id('H2')].sort());
    expect(await w.ids(`SELECT id FROM batches WHERE id = '${run.id('B3')}'`)).toEqual([]);

    psql(`update house_assignments set end_date = current_date where id = '${run.id('A1')}'`);
    await until(async () => (await houses()).length === 1, 'House 1 leaves');
    expect(await houses()).toEqual([run.id('H2')]);
    expect(await others('H2')).toEqual([]);

    // A record still waiting when the worker is removed reaches the manager.
    await w.offline();
    const late = await w.record('B2', 'H2', 'died', 1);
    const o = await Device.signIn(run, 'O');
    const { error } = await o.client.rpc('change_member', {
      p_farm: run.id('F1'), p_user: run.id('W1'), p_role: 'worker', p_status: 'removed',
    });
    expect(error).toBeNull();
    await w.online();
    const farmTables = ['farms', 'farm_members', 'houses', 'batches', 'batch_placements', 'bird_movements', 'breeds',
      'house_assignments', 'sync_rejections', 'approvals', 'profiles'];
    await until(async () => {
      for (const t of farmTables) if ((await w.ids(`SELECT id FROM ${t}`)).length) return false;
      return (await w.waiting()) === 0;
    }, 'no farm rows are left');
    await until(async () => (await o.ids('SELECT record_id AS id FROM sync_rejections')).includes(late), 'the owner has the late record');
    const refused = await w.client.from('bird_movements').insert({
      id: randomUUID(), farm_id: run.id('F1'), batch_id: run.id('B3'), house_id: run.id('H3'), type: 'died', quantity: 1,
      recorded_at: new Date().toISOString(), event_at: new Date().toISOString(), created_by: run.id('W1'),
    });
    expect(refused.error?.code).toBe('42501');
    await Promise.all([w.close(), o.close()]);
  });
});
