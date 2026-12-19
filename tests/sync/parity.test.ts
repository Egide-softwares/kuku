// Compares what reaches each person's device with what RLS lets them read. If a stream and a policy
// drift apart, this fails.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFarm, readAs, type Run } from '../fixture.mjs';
import { Device } from './device';

let run: Run;
beforeAll(() => {
  run = createFarm();
});

// The device holds less than RLS allows only for these documented reasons: workers keep their own houses, and
// every phone keeps 30 days of stock movements and farm care, and the open batches (powersync/sync-streams.yaml).
const FILTER: Record<string, { wide: string; worker: string }> = {
  farms: { wide: 'true', worker: 'true' },
  farm_members: { wide: 'true', worker: 'true' },
  breeds: { wide: 'true', worker: 'true' },
  record_reviews: { wide: 'true', worker: 'true' },
  profiles: { wide: 'true', worker: 'true' },
  houses: { wide: 'true', worker: 'true' },
  house_assignments: { wide: 'true', worker: 'true' },
  batches: { wide: 'true', worker: 'true' },
  batch_placements: { wide: 'true', worker: 'end_date is null' },
  bird_movements: {
    wide: 'batch_id in (select id from batches where closed_date is null)',
    worker: 'is_recent',
  },
  daily_checks: { wide: 'batch_id in (select id from batches where closed_date is null)', worker: 'is_recent' },
  egg_collections: { wide: 'batch_id in (select id from batches where closed_date is null)', worker: 'is_recent' },
  egg_movements: { wide: 'is_recent', worker: 'true' },
  tasks: { wide: 'is_recent', worker: 'is_recent' },
  attachments: { wide: 'is_recent', worker: 'is_recent' },
  breed_targets: { wide: 'true', worker: 'true' },
  medicines: { wide: 'true', worker: 'true' },
  medicine_lots: { wide: 'true', worker: 'true' },
  vet_contacts: { wide: 'true', worker: 'true' },
  vet_consultations: { wide: 'batch_id is null or batch_id in (select id from batches where closed_date is null)', worker: 'true' },
  plan_templates: { wide: 'true', worker: 'true' },
  plan_rules: { wide: 'true', worker: 'true' },
  batch_plans: { wide: 'batch_id in (select id from batches where closed_date is null)', worker: 'true' },
  batch_plan_rules: { wide: 'batch_id in (select id from batches where closed_date is null)', worker: 'true' },
  treatments: { wide: 'batch_id in (select id from batches where closed_date is null)', worker: 'true' },
  treatment_doses: { wide: 'batch_id in (select id from batches where closed_date is null)', worker: 'true' },
  medicine_movements: { wide: 'is_recent', worker: 'true' },
  prior_vaccinations: { wide: 'batch_id in (select id from batches where closed_date is null)', worker: 'true' },
  weight_samples: { wide: 'batch_id in (select id from batches where closed_date is null)', worker: 'is_recent' },
  feed_types: { wide: 'true', worker: 'true' },
  feed_movements: { wide: 'is_recent', worker: 'true' },
  alert_rules: { wide: 'true', worker: 'true' },
  alerts: { wide: 'is_recent', worker: 'is_recent' },
  notifications: { wide: 'is_recent', worker: 'is_recent' },
  cleaning_records: { wide: 'is_recent', worker: 'is_recent' },
  manure_records: { wide: 'is_recent', worker: 'is_recent' },
  litter_records: { wide: 'is_recent', worker: 'is_recent' },
  visitors: { wide: 'is_recent', worker: 'is_recent' },
  approvals: { wide: 'true', worker: 'true' },
  stock_balances: { wide: 'true', worker: 'true' },
  sync_rejections: { wide: 'true', worker: 'true' },
};

const PEOPLE = ['O', 'M', 'V', 'W1', 'W2', 'WX', 'O2'] as const;

describe.each(PEOPLE)('%s', (user) => {
  let device: Device;
  beforeAll(async () => {
    device = await Device.signIn(run, user);
  });
  afterAll(() => device?.close());

  it.each(Object.keys(FILTER))('holds exactly the %s RLS allows', async (table) => {
    const filter = FILTER[table]![user.startsWith('W') ? 'worker' : 'wide'];
    const local = () => device.ids(`SELECT id FROM ${table}`);
    // A removed person may read their own name, but no stream needs to send it.
    if (user === 'WX' && table === 'profiles') return expect(await local()).toEqual([]);
    // Alerts are raised every minute, so one may be on its way.
    await expect.poll(async () => {
      const here = await local();
      return { here, same: JSON.stringify(here) === JSON.stringify(readable(user, table, filter)) };
    }, { timeout: 10_000, interval: 500 }).toMatchObject({ same: true });
  });
});

function readable(user: string, table: string, filter: string): string[] {
  return (
    readAs<string[]>(run.id(user), `select array_agg(id::text order by id::text) from public.${table} where ${filter}`) ?? []
  );
}

describe('what must not be on a phone', () => {
  it('gives a worker only the assigned house', async () => {
    const device = await Device.signIn(run, 'W1');
    const other = `'${run.id('H1')}'`;
    for (const table of ['houses', 'batch_placements', 'bird_movements', 'daily_checks', 'egg_collections', 'attachments', 'weight_samples',
      'cleaning_records', 'manure_records', 'litter_records']) {
      const col = table === 'houses' ? 'id' : 'house_id';
      const extra = table === 'bird_movements' ? `AND IFNULL(to_house_id, '') <> ${other}` : '';
      expect(await device.ids(`SELECT id FROM ${table} WHERE ${col} <> ${other} ${extra}`), table).toEqual([]);
    }
    expect(await device.ids('SELECT id FROM batches')).toEqual([run.id('B1')]);
    expect(await device.ids('SELECT id FROM bird_movements')).toContain(run.id('MTRANSFER'));
    await device.close();
  });

  it('gives a closed batch on request, but never one of another farm', async () => {
    const device = await Device.signIn(run, 'O');
    const open = async (batch: string) => {
      const sub = await device.db.syncStream('batch_history', { batch_id: run.id(batch) }).subscribe();
      await sub.waitForFirstSync(AbortSignal.timeout(20_000));
      return device.ids(`SELECT id FROM bird_movements WHERE batch_id = '${run.id(batch)}'`);
    };
    expect(await open('B0')).toContain(run.id('MTRANSFER'));
    expect(await open('B9')).toEqual([]);
    await device.close();
  });
});
