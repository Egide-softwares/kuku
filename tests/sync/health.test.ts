// A treatment in a house without internet: eggs are held at once on the device, and the server agrees later.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { moveEggs, recordEggs } from '@/data/actions';
import { correctDose, endTreatment, giveDose, recordAdvice, recordWeight, startTreatment } from '@/data/health-actions';
import type { ConsultationRow, DoseRow, MedicineRow, TaskRow, TreatmentRow } from '@/data/schema';
import { farmDate } from '@/domain/dates';
import { EGG_STORE_SQL } from '@/domain/eggs';
import { createFarm, rows, type Run } from '../fixture.mjs';
import { Device, until } from './device';

let run: Run;
let worker: Device;
let manager: Device;
const today = farmDate(new Date(), 'Africa/Kigali');
const who = (d: Device) => ({ farmId: run.id('F1'), userId: d.userId, today });
const store = (d: Device) => d.db.get<{ available: number; on_hold: number }>(EGG_STORE_SQL, ['+120 minutes', run.id('F1')]);
const onServer = () => rows<{ available: number; on_hold: number }>(`select available, on_hold from egg_store where farm_id = '${run.id('F1')}'`)[0];
const house = () => ({ batch_id: run.id('B1'), house_id: run.id('H1') });
const one = <T>(d: Device, table: string, id: string) => d.db.get<T>(`SELECT * FROM ${table} WHERE id = ?`, [id]);
const sent = (d: Device) => until(async () => (await d.waiting()) === 0, 'the queue is empty');

beforeAll(async () => {
  run = createFarm();
  [worker, manager] = await Promise.all([Device.signIn(run, 'W1'), Device.signIn(run, 'M')]);
});
afterAll(() => Promise.all([worker?.close(), manager?.close()]));

describe('a treatment offline', () => {
  let treatment: string;

  it('holds the eggs on the device before the server knows, and gives the same answer after', async () => {
    const before = await store(manager);
    await manager.offline();
    await recordEggs(manager.db, who(manager), { ...house(), good: 100, broken: 0, dirty: 0, sizes: {} });
    const advice = await recordAdvice(manager.db, who(manager), {
      vet_id: run.id('VET'), batch_id: run.id('B1'), consulted_on: today, channel: 'phone', advice: 'Three days', medicine_id: run.id('ANT'),
      dose: '1 g per litre', duration_days: 3, egg_withdrawal_days: 9, meat_withdrawal_days: 5,
    }, []);
    treatment = await startTreatment(manager.db, who(manager), {
      batch_id: run.id('B1'), medicine: await one<MedicineRow>(manager, 'medicines', run.id('ANT')), advice: await one<ConsultationRow>(manager, 'vet_consultations', advice),
      reason: 'Coughing', dose: '1 g per litre', route: 'water', start_date: today, end_date: today,
    });
    expect(await store(manager)).toEqual({ available: before.available, on_hold: 100 });
    const local = await one<TreatmentRow>(manager, 'treatments', treatment);
    await manager.online();
    await sent(manager);
    await until(async () => (await one<TreatmentRow>(manager, 'treatments', treatment)).received_at !== null, 'the treatment came back');
    const final = await one<TreatmentRow>(manager, 'treatments', treatment);
    // The vet's nine days for eggs, the label's ten for meat.
    expect([final.egg_withdrawal_days, final.meat_withdrawal_days]).toEqual([9, 10]);
    expect([final.egg_withdrawal_end, final.meat_withdrawal_end]).toEqual([local.egg_withdrawal_end, local.meat_withdrawal_end]);
    expect(await store(manager)).toEqual({ available: before.available, on_hold: 100 });
    expect(onServer()).toEqual({ available: before.available, on_hold: 100 });
  });

  it("brings the day's dose to the worker, who gives it offline", async () => {
    const tasks = () => worker.db.getAll<TaskRow>('SELECT * FROM tasks WHERE treatment_id = ?', [treatment]);
    await until(async () => (await tasks()).length === 1, 'the task arrived');
    const [task] = await tasks();
    await worker.offline();
    await giveDose(worker.db, who(worker), task!, await one<MedicineRow>(worker, 'medicines', run.id('ANT')), {
      birds_treated: 1000, lot_id: run.id('LA'), quantity: 120, given_by: worker.userId, given_at: new Date().toISOString(),
    }, today);
    await recordEggs(worker.db, who(worker), { ...house(), good: 50, broken: 0, dirty: 0, sizes: {} });
    await worker.online();
    await sent(worker);
    expect(rows(`select status from tasks where id = '${task!.id}'`)).toEqual([{ status: 'done' }]);
    expect(rows(`select available::int from medicine_stock where lot_id = '${run.id('LA')}'`)).toEqual([{ available: 880 }]);
    await until(async () => (await store(manager)).on_hold === 150, 'the new eggs are held for the manager');
  });

  it('puts the task back when the dose is corrected to nothing', async () => {
    const dose = () => manager.db.getAll<DoseRow>('SELECT * FROM treatment_doses WHERE treatment_id = ?', [treatment]);
    await until(async () => (await dose()).length === 1, 'the dose arrived');
    await correctDose(manager.db, who(manager), (await dose())[0]!, { birds_treated: 0, quantity: 0, why: 'Wrong house' });
    await sent(manager);
    expect(rows(`select status from tasks where treatment_id = '${treatment}'`)).toEqual([{ status: 'open' }]);
    expect(rows(`select available::int from medicine_stock where lot_id = '${run.id('LA')}'`)).toEqual([{ available: 1000 }]);
  });

  it('frees the eggs when the treatment turns out never to have been given', async () => {
    const free = (await store(manager)).available;
    await endTreatment(manager.db, await one<TreatmentRow>(manager, 'treatments', treatment), { status: 'cancelled', end_date: today, why: 'Wrong batch' });
    expect(await store(manager)).toEqual({ available: free + 150, on_hold: 0 });
    await sent(manager);
    expect(onServer()).toEqual({ available: free + 150, on_hold: 0 });
  });

  it('keeps eggs that were thrown away out of the store', async () => {
    await moveEggs(manager.db, who(manager), { type: 'discarded', quantity: 5 });
    await sent(manager);
    expect(onServer()).toEqual(await store(manager));
  });

  it('sends a weighing with its batch and house', async () => {
    await recordWeight(worker.db, who(worker), { ...house(), birds_weighed: 20, average_g: 640.5 });
    await sent(worker);
    expect(rows(`select average_g::float, birds_weighed, sample_date::text from weight_samples where created_by = '${worker.userId}' and average_g = 640.5`))
      .toEqual([{ average_g: 640.5, birds_weighed: 20, sample_date: today }]);
  });
});
