// Farm care between phones: cleaning offline, the refused batch, and who may read about visitors.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { openBatch, transferBirds } from '@/data/actions';
import { recordCleaning, recordLitter, recordManure, recordVisitor } from '@/data/care-actions';
import type { ManureRow } from '@/data/schema';
import { CLEANING_STEPS } from '@/domain/cleaning';
import { createFarm, rows, type Run } from '../fixture.mjs';
import { Device, until } from './device';

let run: Run;
let worker: Device;
let manager: Device;
let viewer: Device;
const today = new Date(Date.now() + 2 * 3600_000).toISOString().slice(0, 10); // the farm's date
const who = (d: Device) => ({ farmId: run.id('F1'), userId: d.userId, today });
const sent = (d: Device) => until(async () => (await d.waiting()) === 0, 'everything is sent');
const status = (house: string) => rows<{ status: string }>(`select status from houses where id = '${run.id(house)}'`)[0]!.status;
const cleaned = (d: Device, steps: string[]) =>
  recordCleaning(d.db, who(d), { house_id: run.id('H3'), steps, product: 'Virkon', dilution: '1:100', done_by: d.userId });

beforeAll(async () => {
  run = createFarm();
  [worker, manager, viewer] = await Promise.all(['W1', 'M', 'V'].map((u) => Device.signIn(run, u))) as [Device, Device, Device];
});
afterAll(() => Promise.all([worker, manager, viewer].map((d) => d?.close())));

it('acceptance: the server refuses a batch in a house that was not cleaned, and says so on the phone', async () => {
  await manager.offline();
  // House 4 was never used, so it takes the birds without cleaning. That empties House 3.
  await transferBirds(manager.db, who(manager), { batchId: run.id('B3'), fromPlacementId: run.id('P3'), fromHouseId: run.id('H3'), toHouseId: run.id('H4'), quantity: 300, live: 300, reason: 'One night' });
  await cleaned(manager, CLEANING_STEPS.slice(0, 3));
  // The screens do not offer this: another phone may have taken a cleaning back.
  const batch = { breed_id: run.id('BREED1'), source: 'Hatchery', arrival_type: 'day_old' as const, hatch_date: today, hatch_date_estimated: 0, arrival_date: today, opening_count: 50 };
  const early = await openBatch(manager.db, who(manager), { ...batch, code: 'EARLY' }, { houseId: run.id('H3'), quantity: 50 });
  await manager.online();
  await sent(manager);
  await until(async () => (await manager.ids(`SELECT id FROM sync_rejections WHERE error LIKE 'PF025%'`)).length === 1, 'the refusal comes back');
  expect(status('H3')).toBe('cleaning');
  await until(async () => (await manager.ids(`SELECT id FROM batch_placements WHERE batch_id = '${early}'`)).length === 0, 'the phone drops the placement');

  await manager.offline();
  await cleaned(manager, CLEANING_STEPS.slice(3));
  const next = await openBatch(manager.db, who(manager), { ...batch, code: 'NEXT' }, { houseId: run.id('H3'), quantity: 50 });
  await manager.online();
  await sent(manager);
  expect(rows(`select house_id from batch_placements where batch_id = '${next}'`)).toEqual([{ house_id: run.id('H3') }]);
  expect(status('H3')).toBe('occupied');
});

it('brings a worker\'s offline farm care to the manager', async () => {
  await worker.offline();
  const manure = await recordManure(worker.db, who(worker), { house_id: run.id('H1'), removed_on: today, quantity: 12.5, unit: 'bags', destination: 'own_crops' });
  const row = await worker.db.get<ManureRow>('SELECT * FROM manure_records WHERE id = ?', [manure]);
  const back = await recordManure(worker.db, who(worker), { house_id: run.id('H1'), removed_on: today, quantity: 12.5, unit: 'bags' }, { original: row, why: 'Not today', cancel: true });
  const litter = await recordLitter(worker.db, who(worker), { house_id: run.id('H1'), action: 'checked', condition: 'wet' });
  await worker.online();
  await sent(worker);
  expect(await worker.ids('SELECT id FROM sync_rejections')).toEqual([run.id('R1')]);
  await until(async () => (await manager.ids(`SELECT id FROM manure_records WHERE id = '${back}' AND cancelled = 1 AND corrects_id = '${manure}'`)).length === 1, 'the manager sees it taken back');
  await until(async () => (await manager.ids(`SELECT id FROM litter_records WHERE id = '${litter}' AND review_flags LIKE '%wet_litter%'`)).length === 1, 'and the wet litter');
});

it('shows visitors to managers and to whoever wrote them down, never to the viewer', async () => {
  const visit = await recordVisitor(worker.db, who(worker), { name: 'Egg buyer', purpose: 'Buys eggs', contact: true, houses: [run.id('H1')], entered_at: new Date().toISOString() });
  await sent(worker);
  await until(async () => (await manager.ids(`SELECT id FROM visitors WHERE id = '${visit}' AND house_ids LIKE '%${run.id('H1')}%'`)).length === 1, 'the manager reads the visit');
  expect(await worker.ids('SELECT id FROM visitors')).toEqual([visit, run.id('VSW')].sort());
  expect(await viewer.ids('SELECT id FROM visitors')).toEqual([]);
});
