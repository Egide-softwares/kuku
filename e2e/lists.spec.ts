import { expect, test, type Page } from '@playwright/test';
import { addYears, rows } from '../tests/fixture.mjs';
import { closePhones, createFarm, offline, online, phone, signIn, state } from './phone';

// Three years of records on one farm: lists open with a short part, and filters reach the rest.

test.afterEach(closePhones);

const one = <T>(sql: string) => Object.values(rows<Record<string, T>>(sql)[0]!)[0]!;
const filters = (page: Page, list: string) => page.getByRole('group', { name: `Filter: ${list}` });
const pick = (page: Page, list: string, what: string, value: string) => filters(page, list).getByLabel(what).selectOption(value);
const open = (page: Page, path: string) => page.evaluate((to) => { history.pushState({}, '', to); dispatchEvent(new PopStateEvent('popstate')); }, path);

/** The years come in one piece, some time after the farm itself. */
const arrived = async (page: Page) => {
  await expect(page.getByTestId('house-card').filter({ hasText: 'Long 1' })).toBeVisible({ timeout: 90_000 });
  await state(page, 'ok');
};

test('long lists open with a part, and filters by period, house and kind reach the rest', async ({ browser }) => {
  test.setTimeout(150_000);
  const run = createFarm();
  addYears(run);
  const F1 = run.id('F1');
  const long1 = one<string>(`select id from houses where farm_id = '${F1}' and name = 'Long 1'`);
  const owner = await phone(browser);
  await signIn(owner, run, 'O');
  await arrived(owner);

  await test.step('eggs: 7 days, then one house, then 30 days in parts', async () => {
    await open(owner, '/eggs');
    const eggs = owner.getByTestId('egg-collection');
    await expect(eggs).toHaveCount(30);
    await pick(owner, 'Collections', 'House', 'Long 1');
    await expect(eggs.filter({ hasText: 'Long 2' })).toHaveCount(0);
    await expect(eggs.filter({ hasText: 'Long 1' })).not.toHaveCount(0);
    await pick(owner, 'Collections', 'Period', 'Last 30 days');
    const all = one<number>(`select count(*)::int from egg_collections where house_id = '${long1}' and app.farm_date(farm_id, collected_at) > current_date - 30`);
    expect(all).toBeGreaterThan(30);
    await expect(eggs).toHaveCount(30);
    const card = owner.locator('section, div').filter({ has: filters(owner, 'Collections') }).last();
    for (let size = 60; size < all + 30; size += 30) {
      await card.getByRole('button', { name: 'Show more' }).click();
      await expect(eggs).toHaveCount(Math.min(size, all));
    }
    await expect(card.getByRole('button', { name: 'Show more' })).toHaveCount(0);
    await expect(eggs).toHaveCount(all);
  });

  await test.step('the choice is still there after looking at something else', async () => {
    await owner.reload();
    await expect(filters(owner, 'Collections').getByLabel('House')).toHaveValue(long1);
    await expect(filters(owner, 'Collections').getByLabel('Period')).toHaveValue('30');
  });

  await test.step('the egg store: only what left, in the last 30 days', async () => {
    await pick(owner, 'Store history', 'Kind', 'Out');
    await pick(owner, 'Store history', 'Period', 'Last 30 days');
    const out = one<number>(`select count(*)::int from egg_movements where farm_id = '${F1}' and type = 'out' and app.farm_date(farm_id, recorded_at) > current_date - 30`);
    await expect(owner.getByTestId('egg-movement')).toHaveCount(out);
  });

  await test.step('older months of the store come from the server when the period reaches back', async () => {
    await pick(owner, 'Store history', 'Period', 'Last 365 days');
    const out = one<number>(`select count(*)::int from egg_movements where farm_id = '${F1}' and type = 'out' and moved_on > current_date - 365`);
    expect(out).toBeGreaterThan(40);
    await expect(owner.getByTestId('egg-movement')).toHaveCount(20);
    const card = owner.locator('section, div').filter({ has: filters(owner, 'Store history') }).last();
    // The months arrive one after another: keep asking for more until all of them are there.
    await expect.poll(async () => {
      const more = card.getByRole('button', { name: 'Show more' });
      if (await more.count()) await more.click();
      return owner.getByTestId('egg-movement').count();
    }, { timeout: 60_000 }).toBe(out);
    await expect(owner.getByTestId('closed-records')).toHaveCount(0);
    // Years of records wait for a tap.
    await pick(owner, 'Store history', 'Period', 'All time');
    await expect(card.getByTestId('older-records')).toBeVisible();
  });

  await test.step('a period that holds nothing says so, and one press brings the list back', async () => {
    await open(owner, '/care?tab=manure');
    const recent = one<number>(`select count(*)::int from manure_records where farm_id = '${F1}' and app.farm_date(farm_id, recorded_at) > app.farm_date(farm_id) - 30`);
    await expect(owner.getByTestId('manure')).toHaveCount(recent);
    await pick(owner, 'History', 'Period', 'Choose dates');
    await filters(owner, 'History').getByLabel('From').fill('2020-01-01');
    await filters(owner, 'History').getByLabel('To', { exact: true }).fill('2020-01-31');
    await expect(owner.getByText('No records match this choice.')).toBeVisible();
    await owner.getByRole('button', { name: 'Clear filters' }).click();
    await expect(owner.getByTestId('manure')).toHaveCount(recent);
  });

  await test.step('closed batches have a list of their own', async () => {
    await open(owner, '/batches');
    await expect(owner.getByRole('link', { name: /Closed/ })).toHaveCount(0);
    await owner.getByRole('radio', { name: 'Closed' }).click();
    await expect(owner.getByRole('link', { name: /Closed/ })).toHaveCount(one<number>(`select count(*)::int from batches where farm_id = '${F1}' and status = 'closed'`));
    await pick(owner, 'Batches', 'Period', 'Last 90 days');
    await expect(owner.getByRole('link', { name: /Closed/ })).toHaveCount(one<number>(`select count(*)::int from batches where farm_id = '${F1}' and closed_date > current_date - 90`));
  });

  await test.step('treatments of one batch, alerts of one kind, the change log of one week', async () => {
    await open(owner, '/health');
    await expect(owner.getByTestId('treatment')).toHaveCount(30);
    await pick(owner, 'Treatments', 'Batch', 'B1');
    await expect(owner.getByTestId('treatment')).toHaveCount(1);
    await open(owner, '/alerts');
    await expect(owner.getByTestId('alert').filter({ hasText: 'Less water used' })).not.toHaveCount(0);
    await pick(owner, 'Earlier', 'Kind', 'Many deaths in a day');
    await expect(owner.getByText('No records match this choice.')).toBeVisible();
    await open(owner, '/history');
    await expect(owner.getByTestId('history-entry')).toHaveCount(50);
    await owner.getByRole('button', { name: 'Show more' }).click();
    await expect(owner.getByTestId('history-entry')).toHaveCount(100);
  });

  await test.step('days of a closed batch come from the server, and the page says so offline', async () => {
    const [old] = rows<{ from: string; to: string; n: number }>(`select (closed_date - 9)::text as "from", closed_date::text as "to",
      (select count(*)::int from daily_checks c where c.batch_id = b.id and check_date >= closed_date - 9) as n
      from batches b where farm_id = '${F1}' and code = 'L1-1'`);
    await offline(owner);
    await open(owner, `/houses/${long1}?period=own&from=${old!.from}&to=${old!.to}`);
    await expect(owner.getByText('Connect to the internet to see them.')).toBeVisible();
    await expect(owner.getByTestId('daily-check')).toHaveCount(0);
    await online(owner);
    await expect(owner.getByTestId('daily-check')).toHaveCount(old!.n);
    await expect(owner.getByTestId('closed-records')).toHaveCount(0);
  });
});

test('a worker chooses from the two weeks that the phone keeps, also offline', async ({ browser }) => {
  test.setTimeout(150_000);
  const run = createFarm();
  addYears(run, 400);
  const worker = await phone(browser);
  await signIn(worker, run, 'W1');
  await arrived(worker);
  await offline(worker);
  await worker.getByRole('navigation').getByRole('link', { name: 'Eggs' }).click();
  const period = filters(worker, 'Collections').getByLabel('Period');
  await expect(period.locator('option')).toHaveText(['Last 7 days', 'Last 14 days']);
  const rowsIn = (days: number) => one<number>(`select count(*)::int from egg_collections e join houses h on h.id = e.house_id where h.farm_id = '${run.id('F1')}' and h.name in ('House 1', 'Long 1') and app.farm_date(e.farm_id, collected_at) > current_date - ${days}`);
  await expect(worker.getByTestId('egg-collection')).toHaveCount(rowsIn(7));
  await period.selectOption('14');
  await expect(worker.getByTestId('egg-collection')).toHaveCount(rowsIn(14));
});
