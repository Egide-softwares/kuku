// Feed stock, approvals and alerts between phones, and a push message from the database to a phone.
import { createDecipheriv, createECDH, hkdfSync, randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { correctDay, recordDay, recordMovement } from '@/data/actions';
import { moveFeed } from '@/data/feed-actions';
import type { CheckRow } from '@/data/schema';
import { FEED_STOCK_SQL } from '@/domain/feed';
import { createFarm, rows, type Run } from '../fixture.mjs';
import { Device, until } from './device';

let run: Run;
let worker: Device;
let manager: Device;
let owner: Device;
const today = new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 10); // the farm's date
const who = (d: Device) => ({ farmId: run.id('F1'), userId: d.userId, today });

beforeAll(async () => {
  run = createFarm();
  [worker, manager, owner] = await Promise.all(['W1', 'M', 'O'].map((u) => Device.signIn(run, u))) as [Device, Device, Device];
});
afterAll(() => Promise.all([worker, manager, owner].map((d) => d?.close())));

const stock = async (d: Device, feed = 'FT1') =>
  (await d.db.getAll<{ id: string; available: number }>(FEED_STOCK_SQL, [today, today, run.id('F1')])).find((f) => f.id === run.id(feed))!.available;
const serverStock = (feed = 'FT1') => Number(rows<{ kg: number }>(`select available_kg as kg from feed_stock where feed_type_id = '${run.id(feed)}'`)[0]?.kg ?? 0);
const day = { batch_id: '', house_id: '', died: 0, culled: 0, photos: [] as string[] };

it('takes the feed of an offline record from the stock once, before and after syncing', async () => {
  const at = { batch_id: run.id('B1'), house_id: run.id('H1') };
  await manager.offline();
  expect(await stock(manager)).toBe(2000);
  const id = await recordDay(manager.db, who(manager), { ...day, ...at, feed_kg: 110, feed_type_id: run.id('FT1') });
  expect(await stock(manager)).toBe(1890);
  const original = (await manager.db.get<CheckRow>('SELECT * FROM daily_checks WHERE id = ?', [id]));
  await correctDay(manager.db, who(manager), original, { feed_kg: 100, feed_type_id: run.id('FT2'), why: 'Other bag' });
  expect([await stock(manager), await stock(manager, 'FT2')]).toEqual([2000, -100]);
  await manager.online();
  await until(async () => (await owner.ids(`SELECT id FROM feed_movements WHERE corrects_id = '${id}'`)).length === 1, 'the owner has both feed rows');
  await until(async () => (await manager.ids(`SELECT id FROM feed_movements WHERE corrects_id = '${id}'`)).length === 1, 'the manager has them too');
  expect([serverStock(), serverStock('FT2')]).toEqual([2000, -100]);
  for (const d of [manager, owner]) expect([await stock(d), await stock(d, 'FT2')]).toEqual([2000, -100]);
});

it('lets a large change wait for the owner on every phone', async () => {
  await moveFeed(manager.db, who(manager), { feed_type_id: run.id('FT1'), type: 'adjusted_down', kg: 300, reason: 'Counted', waits: true });
  expect(await stock(manager)).toBe(2000);
  await until(async () => (await owner.ids(`SELECT id FROM approvals WHERE action_type = 'stock.adjust' AND status = 'pending'`)).length === 1, 'the owner sees the request');
  expect([await stock(owner), serverStock()]).toEqual([2000, 2000]);
  const [request] = await owner.ids(`SELECT id FROM approvals WHERE action_type = 'stock.adjust'`);
  const { error } = await owner.client.rpc('decide_approval', { p_approval: request, p_approve: true });
  expect(error).toBeNull();
  await until(async () => (await stock(manager)) === 1700, 'the manager sees the new stock');
  expect(serverStock()).toBe(1700);
});

it('tells the manager and the owner about many deaths once the phone syncs', async () => {
  await worker.offline();
  await recordMovement(worker.db, who(worker), { batch_id: run.id('B1'), house_id: run.id('H1'), type: 'died', quantity: 12 });
  expect(rows(`select 1 from alerts where metric = 'high_deaths' and house_id = '${run.id('H1')}'`)).toEqual([]);
  await worker.online();
  for (const d of [manager, owner])
    await until(async () => (await d.ids(`SELECT id FROM notifications WHERE metric = 'high_deaths' AND house_id = '${run.id('H1')}' AND user_id = '${d.userId}'`)).length === 1, 'the message is on the phone');
  expect(await worker.ids(`SELECT id FROM notifications WHERE metric = 'high_deaths'`)).toEqual([]);
  // Taking it on reaches the other phone.
  const [alert] = await manager.ids(`SELECT id FROM alerts WHERE metric = 'high_deaths' AND house_id = '${run.id('H1')}'`);
  await manager.db.execute('UPDATE alerts SET acted_at = ?, acted_by = ? WHERE id = ?', [new Date().toISOString(), manager.userId, alert]);
  await until(async () => (await owner.ids(`SELECT id FROM alerts WHERE id = '${alert}' AND acted_by = '${manager.userId}'`)).length === 1, 'the owner sees who acts');
});

it('changes a rule from the owner\'s phone', async () => {
  const [rule] = await owner.ids(`SELECT id FROM alert_rules WHERE metric = 'water_drop'`);
  await owner.db.execute('UPDATE alert_rules SET recipients = ?, is_on = 0 WHERE id = ?', ['["manager","owner"]', rule]);
  await until(() => rows<{ ok: boolean }>(`select recipients = '{manager,owner}' and not is_on as ok from alert_rules where id = '${rule}'`)[0]!.ok, 'the rule is saved');
});

it('delivers an encrypted push message that only this phone can read', async () => {
  const phone = createECDH('prime256v1');
  const publicKey = phone.generateKeys();
  const auth = randomBytes(16);
  // Stands in for the browser's push service, in the sender's own container. It prints what it gets.
  const received: { url: string; authorization: string; body: string }[] = [];
  const service = spawn('docker', ['compose', 'exec', '-T', 'push', 'node', '-e', `
    require('node:http').createServer((req, res) => {
      const parts = [];
      req.on('data', (part) => parts.push(part)).on('end', () => {
        console.log(JSON.stringify({ url: req.url, authorization: req.headers.authorization, body: Buffer.concat(parts).toString('base64') }));
        res.writeHead(req.url.endsWith('gone') ? 410 : 201).end();
      });
    }).listen(54399, '127.0.0.1', () => console.log('ready'));
    process.stdin.resume().on('end', () => process.exit());`]);
  let ready = false;
  createInterface(service.stdout).on('line', (line) => {
    if (line === 'ready') ready = true;
    else received.push(JSON.parse(line) as (typeof received)[number]);
  });
  try {
    await until(() => ready, 'the push service listens');
    const path = randomUUID();
    const save = (endpoint: string) => manager.client.rpc('save_push', {
      p_endpoint: `http://127.0.0.1:54399/${endpoint}`, p_p256dh: publicKey.toString('base64url'), p_auth: auth.toString('base64url'), p_label: 'Test phone' });
    expect((await save(path)).error).toBeNull();
    expect((await save(`${path}/gone`)).error).toBeNull();
    expect((await manager.client.rpc('test_push', { p_farm: run.id('F1') })).error).toBeNull();
    // Earlier messages of this farm arrive as well.
    const read = () => received.filter((r) => r.url === `/${path}`).map((r) => decrypt(Buffer.from(r.body, 'base64'), phone, publicKey, auth));
    await until(() => read().some((m) => m.title === 'Messages work'), 'the test message arrived');
    expect(read().map((m) => m.title)).toContain('Messages work');
    expect(read().find((m) => m.title === 'Messages work')!.url).toBe(`/alerts?farm=${run.id('F1')}`);
    expect(received[0]!.authorization).toMatch(/^vapid t=/);
    expect(Buffer.from(received[0]!.body, 'base64').includes('Messages work')).toBe(false);
    await until(() => rows(`select 1 from push_subscriptions where user_id = '${manager.userId}'`).length === 1, 'the phone that is gone was forgotten');
    expect(rows<{ sent: boolean }>(`select sent_at is not null as sent from notifications where kind = 'test' and user_id = '${manager.userId}'`)).toEqual([{ sent: true }]);
  } finally {
    service.stdin.end();
  }
});

/** What a browser does with a message: RFC 8291 and RFC 8188, one record. */
function decrypt(body: Buffer, phone: ReturnType<typeof createECDH>, publicKey: Buffer, auth: Buffer) {
  const salt = body.subarray(0, 16);
  const keyLength = body[20]!;
  const sender = body.subarray(21, 21 + keyLength);
  const derive = (secret: Buffer, from: Buffer, info: Buffer, length: number) => Buffer.from(hkdfSync('sha256', secret, from, info, length));
  const secret = derive(phone.computeSecret(sender), auth, Buffer.concat([Buffer.from('WebPush: info\0'), publicKey, sender]), 32);
  const key = derive(secret, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = derive(secret, salt, Buffer.from('Content-Encoding: nonce\0'), 12);
  const data = body.subarray(21 + keyLength);
  const cipher = createDecipheriv('aes-128-gcm', key, nonce);
  cipher.setAuthTag(data.subarray(-16));
  const padded = Buffer.concat([cipher.update(data.subarray(0, -16)), cipher.final()]);
  return JSON.parse(padded.subarray(0, padded.lastIndexOf(2)).toString('utf8')) as { title: string; body: string; url: string };
}
