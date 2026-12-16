// A day's work recorded without internet, on the real schema and uploader.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { correctEggs, moveEggs, recordDay, recordEggs, type Who } from '@/data/actions';
import type { CollectionRow } from '@/data/schema';
import { EGG_STORE_SQL } from '@/domain/eggs';
import { createFarm, rows, type Run } from '../fixture.mjs';
import { Device, until } from './device';

let run: Run;
let worker: Device;
let manager: Device;
const who = (d: Device): Who => ({ farmId: run.id('F1'), userId: d.userId, today: new Date().toISOString().slice(0, 10) });
const store = async (d: Device) => (await d.db.get<{ available: number }>(EGG_STORE_SQL, ['+120 minutes', run.id('F1')])).available;
const house = () => ({ batch_id: run.id('B1'), house_id: run.id('H1') });

beforeAll(async () => {
  run = createFarm();
  [worker, manager] = await Promise.all([Device.signIn(run, 'W1'), Device.signIn(run, 'M')]);
});
afterAll(() => Promise.all([worker?.close(), manager?.close()]));

describe('a day offline', () => {
  const photo = randomUUID();

  it('keeps the daily record, its deaths and its photo together, and sends them later', async () => {
    await worker.offline();
    const id = await recordDay(worker.db, who(worker), { ...house(), died: 2, culled: 1, cause: 'heat', feed_kg: 110.5, remarks: 'Hot', photos: [photo] });
    expect(await worker.live('B1')).toBe(997);
    expect(rows(`select 1 from daily_checks where id = '${id}'`)).toHaveLength(0);
    await worker.online();
    await until(async () => (await worker.waiting()) === 0, 'the queue is empty');
    expect(rows(`select feed_kg::float, remarks, deaths_entered from daily_checks where id = '${id}'`)).toEqual([{ feed_kg: 110.5, remarks: 'Hot', deaths_entered: true }]);
    expect(rows(`select type, quantity, cause from bird_movements where daily_check_id = '${id}' order by type`)).toEqual([
      { type: 'culled', quantity: 1, cause: 'heat' }, { type: 'died', quantity: 2, cause: 'heat' }]);
    expect(rows(`select upload_status from attachments where id = '${photo}'`)).toEqual([{ upload_status: 'waiting' }]);
  });

  it('lets only people of that house open the photo', async () => {
    const path = `${run.id('F1')}/${run.id('H1')}/${photo}.jpg`;
    const picture = new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], { type: 'image/jpeg' });
    const bucket = (d: Device) => d.client.storage.from('photos');
    const options = { contentType: 'image/jpeg' };
    const other = await Device.signIn(run, 'W2');
    expect((await bucket(other).upload(path, picture, options)).error).toBeTruthy();
    expect((await bucket(worker).upload(path.replace(photo, randomUUID()), picture, options)).error).toBeTruthy();
    expect((await bucket(worker).upload(path, picture, options)).error).toBeNull();
    // The app reads this message as "already arrived".
    expect((await bucket(worker).upload(path, picture, options)).error?.message).toMatch(/exists|duplicate/i);
    expect((await bucket(manager).download(path)).error).toBeNull();
    expect((await bucket(other).download(path)).error).toBeTruthy();
    expect((await bucket(manager).createSignedUrl(path, 60)).data?.signedUrl).toContain('/storage/v1/');
    await other.close();
  });

  it('counts waiting eggs in the store once, before and after they sync', async () => {
    expect(await store(manager)).toBe(710);
    await manager.offline();
    const id = await recordEggs(manager.db, who(manager), { ...house(), good: 300, broken: 5, dirty: 10, sizes: { large: 200 } });
    expect(await store(manager)).toBe(1020);
    const original = await manager.db.get<CollectionRow>('SELECT * FROM egg_collections WHERE id = ?', [id]);
    await correctEggs(manager.db, who(manager), original, { good: 290, broken: 5, dirty: 10, why: 'Recount' });
    await moveEggs(manager.db, who(manager), { type: 'out', quantity: 100, destination: 'sold' });
    expect(await store(manager)).toBe(910);
    await manager.online();
    await until(async () => (await manager.waiting()) === 0, 'the queue is empty');
    await until(async () => (await manager.db.getAll(`SELECT 1 FROM egg_collections WHERE id = ? AND received_at IS NOT NULL`, [id])).length === 1, 'the collection came back');
    expect(await store(manager)).toBe(910);
    expect(rows(`select available from egg_store where farm_id = '${run.id('F1')}'`)).toEqual([{ available: 910 }]);
    expect(rows(`select size_grades from egg_collections where id = '${id}'`)).toEqual([{ size_grades: { large: 200 } }]);
  });
});
