// Stage 1 in a real browser: the two acceptance tests, and what a phone must survive.
import { expect, test } from '@playwright/test';
import { psql, rows } from '../tests/fixture.mjs';
import { closePhones, createFarm, fillSignIn, fits, goHome, liveIn, offline, online, phone, record, signIn, state } from './phone';

test.afterEach(closePhones);

test('acceptance 1: two offline phones converge on the right live count', async ({ browser }) => {
  const run = createFarm();
  const [worker, manager] = [await phone(browser), await phone(browser)];
  await signIn(worker, run, 'W1');
  await signIn(manager, run, 'M');
  await expect(liveIn(worker, 'House 1')).toHaveText('1,000');

  await offline(worker);
  await offline(manager);
  await state(manager, 'offline');
  await record(worker, 'House 1', 5);
  await expect(liveIn(worker, 'House 1')).toHaveText('995');
  await record(manager, 'House 1', 3);
  await record(manager, 'House 1', 2, 'Culled');
  await expect(liveIn(manager, 'House 1')).toHaveText('995');

  // The phone is closed and opened again in the house, still without internet.
  await worker.reload();
  await expect(liveIn(worker, 'House 1')).toHaveText('995');
  await record(worker, 'House 1', 1);
  await expect(liveIn(worker, 'House 1')).toHaveText('994');
  const sent = () => rows(`select id from bird_movements where batch_id = '${run.id('B1')}' and type <> 'placed'`).length;
  expect(sent()).toBe(0);

  await online(worker);
  await online(manager);
  for (const page of [worker, manager]) {
    await state(page, 'ok');
    await expect(liveIn(page, 'House 1')).toHaveText('989', { timeout: 45_000 });
  }
  expect(sent()).toBe(4);
});

test('acceptance 2: a worker sees only assigned houses, and removal clears the phone', async ({ browser }) => {
  const run = createFarm();
  const [worker, owner] = [await phone(browser), await phone(browser)];
  await signIn(worker, run, 'W1');
  await signIn(owner, run, 'O');
  await expect(worker.getByTestId('house-card')).toHaveCount(1);

  // The owner assigns House 2 and takes House 1 away, on a phone.
  await owner.getByRole('navigation').getByRole('link', { name: 'Settings' }).click();
  await owner.getByRole('link', { name: 'People' }).click();
  await owner.getByLabel('Assign a house: Wanda One').selectOption({ label: 'House 2' });
  await expect(worker.getByTestId('house-card')).toHaveCount(2);
  psql(`update house_assignments set end_date = current_date where id = '${run.id('A1')}'`);
  await expect(worker.getByTestId('house-card')).toHaveCount(1);
  await expect(worker.getByTestId('house-card')).toContainText('House 2');

  // Typing the address of a page or house that is not theirs shows nothing of it.
  await worker.goto('/people');
  await expect(worker.getByTestId('farm-live')).toBeVisible();
  await worker.goto(`/houses/${run.id('H3')}`);
  await expect(worker.getByText('House 3')).toHaveCount(0);

  await owner.getByRole('button', { name: 'Remove', exact: false }).filter({ visible: true }).and(owner.getByLabel(/Wanda One/)).click();
  await owner.getByRole('dialog').getByRole('button', { name: /Remove/ }).click();
  await expect(worker.getByText('You are no longer in this farm')).toBeVisible({ timeout: 45_000 });
  expect(await worker.evaluate(() => localStorage.getItem('pf.accounts'))).toBe('[]');
});

test('a batch opened offline can be recorded against at once', async ({ browser }) => {
  const run = createFarm();
  const manager = await phone(browser);
  await signIn(manager, run, 'M');
  await offline(manager);
  await manager.getByRole('navigation').getByRole('link', { name: 'Settings' }).click();
  await manager.getByRole('main').getByRole('link', { name: 'Batches' }).click();
  await manager.getByRole('link', { name: 'Open a batch' }).click();
  await manager.getByLabel('Batch code').fill('NEW-1');
  await manager.getByLabel('Chick supplier').fill('Hatchery');
  await manager.getByLabel('Birds received').fill('100');
  await manager.getByLabel('House', { exact: true }).selectOption({ label: 'House 4 (100)' });
  await manager.getByRole('button', { name: 'Open a batch' }).click();
  await expect(manager.getByRole('heading', { name: /NEW-1/ })).toBeVisible();
  await record(manager, 'House 4', 5);
  await expect(liveIn(manager, 'House 4')).toHaveText('95');
  await online(manager);
  await state(manager, 'ok');
  expect(rows<{ live: number }>(
    `select sum(l.live_birds)::int as live from house_live_counts l join batches b on b.id = l.batch_id
     where b.code = 'NEW-1' and b.farm_id = '${run.id('F1')}'`,
  )[0]?.live).toBe(95);
});

test('signing out waits until every record is sent', async ({ browser }) => {
  const run = createFarm();
  const worker = await phone(browser);
  await signIn(worker, run, 'W1');
  await offline(worker);
  await record(worker, 'House 1', 1);
  await worker.getByRole('navigation').getByRole('link', { name: 'Settings' }).click();
  await worker.getByRole('button', { name: 'Sign out' }).click();
  const confirm = worker.getByRole('dialog').getByRole('button', { name: 'Sign out' });
  await expect(confirm).toBeDisabled();
  await online(worker);
  await expect(confirm).toBeEnabled({ timeout: 45_000 });
  await confirm.click();
  await expect(worker.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  expect(rows(`select 1 from bird_movements where created_by = '${run.id('W1')}' and type = 'died'`)).toHaveLength(1);
});

test('two people share a phone, each behind a PIN and under their own name', async ({ browser }) => {
  const run = createFarm();
  const page = await phone(browser);
  await signIn(page, run, 'W1');
  const setPin = async (pin: string) => {
    await page.getByRole('navigation').getByRole('link', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Set PIN' }).click();
    await page.getByRole('dialog').getByRole('textbox').fill(pin);
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.getByRole('button', { name: 'Switch person' }).click();
  };
  const enter = async (name: string, pin: string) => {
    await page.getByRole('button', { name: new RegExp(name) }).click();
    for (const digit of pin) await page.getByRole('button', { name: digit, exact: true }).click();
    await page.getByRole('button', { name: 'Sign in' }).click();
  };
  await setPin('1234');
  await page.getByRole('button', { name: 'Someone else' }).click();
  await fillSignIn(page, run.email('W2'), run.password);
  await expect(page.getByTestId('house-card')).toContainText('House 2');
  await setPin('5678');

  await offline(page);
  await enter('Wanda One', '5678');
  await expect(page.getByText(/Wrong PIN/)).toBeVisible();
  for (const digit of '1234') await page.getByRole('button', { name: digit, exact: true }).click();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await goHome(page);
  await record(page, 'House 1', 2);
  await online(page);
  await state(page, 'ok');
  expect(rows(`select 1 from bird_movements where created_by = '${run.id('W1')}' and house_id = '${run.id('H1')}' and type = 'died'`)).toHaveLength(1);
});

test('an invited person signs up by email and joins the farm', async ({ browser, request }) => {
  const run = createFarm();
  const email = `new-${run.run}@example.test`;
  const owner = await phone(browser);
  await signIn(owner, run, 'O');
  await owner.goto('/people');
  await owner.getByRole('button', { name: 'Invite' }).click();
  const sheet = owner.getByRole('dialog');
  await sheet.getByLabel('Email').fill(email);
  await sheet.locator('button[type=submit]').click();
  await expect(sheet).toHaveCount(0);

  await expect(owner.getByText(email, { exact: true })).toBeVisible();
  await fits(owner);

  const page = await phone(browser);
  await page.goto('/');
  await page.getByRole('button', { name: 'New here? Create account' }).click();
  await page.getByLabel('Full name').fill('Nina New');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(run.password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('Check your email')).toBeVisible();

  const mail = 'http://localhost:54324/api/v1';
  let link = '';
  await expect(async () => {
    const { messages } = await (await request.get(`${mail}/search?query=to:${email}`)).json();
    const { HTML } = await (await request.get(`${mail}/message/${messages[0].ID}`)).json();
    link = /href="([^"]+)"/.exec(HTML)![1]!.replaceAll('&amp;', '&');
  }).toPass();
  await page.goto(link);
  await page.getByRole('button', { name: 'Join' }).click();
  await expect(page.getByTestId('farm-live')).toBeVisible({ timeout: 45_000 });
  await expect(page.getByText('No house assigned yet')).toBeVisible();
});

for (const language of ['en', 'rw', 'fr']) test(`no page is wider than a small phone: ${language}`, async ({ browser }) => {
  test.setTimeout(240_000); // 40 pages, one after the other
  const run = createFarm();
  psql(`update profiles set language = '${language}' where id = '${run.id('O')}'`);
  const page = await phone(browser);
  await page.setViewportSize({ width: 320, height: 640 });
  await signIn(page, run, 'O');
  await expect(page.locator('html')).toHaveAttribute('lang', language);
  for (const path of ['', 'houses', `houses/${run.id('H1')}`, 'batches', 'batches/new', `batches/${run.id('B1')}`,
    'record', `record/${run.id('H1')}`, `record/${run.id('H1')}/day`, `record/${run.id('H1')}/eggs`, 'eggs', 'health', 'health?tab=medicines', 'health?tab=vet', 'plans', `plans/${run.id('PT1')}`, `batches/${run.id('B1')}?tab=plan`,
    `batches/${run.id('B1')}?tab=health`, 'people', 'approvals', 'sync', 'settings', 'feed', 'alerts', 'alerts/settings', 'reports', 'reports?period=30&tab=batches', 'reports?tab=health', 'reports?tab=work', 'history', 'care', 'care?tab=manure', 'care?tab=litter', 'care?tab=visitors',
    // With every filter open.
    'eggs?period=own&store-period=own', `houses/${run.id('H1')}?view=birds&period=own`, 'care?tab=manure&period=own', 'feed?period=own', 'health?period=own', 'alerts?period=own', 'batches?view=closed&period=own', 'history?period=own']) {
    await page.goto(`/${path}`);
    await expect(page.getByRole('main').getByRole('heading').first()).toBeVisible();
    expect(page.url().replace(/^.*?:\d+/, '')).toBe(`/${path}`); // the page survives a reload
    await fits(page);
  }
});
