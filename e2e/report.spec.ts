// Stage 6 in a real browser: reports and their files, the change log, two-step login, and how the phones do.
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { rows } from '../tests/fixture.mjs';
import { totp } from '../tests/totp';
import { closePhones, createFarm, fillSignIn, fits, goHome, offline, online, phone, record, signIn, state } from './phone';

test.afterEach(closePhones);

const dialog = (page: Page) => page.getByRole('dialog');
/** What the browser saved, and shows it in the recording. */
async function download(page: Page, click: () => Promise<void>) {
  const [file] = await Promise.all([page.waitForEvent('download'), click()]);
  return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) };
}
const openReports = async (page: Page) => {
  await page.goto('/settings');
  await page.getByRole('main').getByRole('link', { name: 'Reports' }).click();
};

test('reports show what was recorded, and go out as CSV and PDF', async ({ browser }) => {
  const run = createFarm();
  const [worker, manager] = [await phone(browser), await phone(browser)];
  await signIn(worker, run, 'W1');
  await signIn(manager, run, 'M');
  await record(worker, 'House 1', 7);
  await state(worker, 'ok');

  await openReports(manager);
  const day = rows<{ d: string }>(`select app.farm_date('${run.id('F1')}')::text d`)[0]!.d;
  await manager.getByLabel('Period').selectOption({ label: 'Choose dates' });
  await manager.getByLabel('To', { exact: true }).fill(day);
  const facts = manager.getByTestId('report-figures');
  await expect(facts).toContainText('Died11'); // 7 today in House 1, 4 before in House 2
  await expect(facts).toContainText('Eggs1,017'); // 615 and 402 yesterday

  // One house at a time.
  await manager.getByLabel('House', { exact: true }).selectOption({ label: 'House 1' });
  await expect(facts).toContainText('Died7');
  await expect(facts).toContainText('Eggs615');
  await expect(facts).toContainText('Laying %61.5%');
  await fits(manager);

  const csv = await download(manager, () => manager.getByRole('button', { name: 'Download for Excel: Day by day' }).click());
  expect(csv.name).toMatch(/^Day-by-day_.*\.csv$/);
  const lines = csv.bytes.toString('utf8').trim().split('\r\n');
  expect(lines[0]).toContain('Date,Birds,Died,Culled,Good');
  expect(lines.at(-1)).toMatch(new RegExp(`^${day},993,7,0,`));

  await manager.getByRole('radio', { name: 'Batches' }).click();
  await expect(manager.getByTestId('table-batches')).toContainText('Mortality % from week 5');
  await manager.getByRole('radio', { name: 'Work' }).click();
  await expect(manager.getByTestId('table-manure')).toContainText('12');
  await manager.reload(); // the choices are in the address
  await expect(facts).toContainText('Died7');
  await expect(manager.getByTestId('table-manure')).toBeVisible();

  const pdf = await download(manager, () => manager.getByRole('button', { name: 'PDF', exact: true }).click());
  expect(pdf.name).toMatch(/Reports.*\.pdf$/);
  expect(pdf.bytes.subarray(0, 5).toString()).toBe('%PDF-');

  await manager.getByRole('button', { name: 'Paper sheet' }).click();
  const sheet = await download(manager, () => dialog(manager).getByRole('button', { name: 'Make the sheet' }).click());
  expect(sheet.bytes.subarray(0, 5).toString()).toBe('%PDF-');
  await expect(dialog(manager)).toHaveCount(0);

  // Without internet it says so, and comes back by a tap.
  await offline(manager);
  await manager.getByLabel('Period').selectOption({ label: 'Last 30 days' });
  await expect(manager.getByText('Reports are worked out on the server, so they need internet.')).toBeVisible();
  await online(manager);
  await manager.getByRole('button', { name: 'Try again' }).click();
  await expect(facts).toBeVisible();

  // A worker has no reports.
  await worker.goto('/settings');
  await expect(worker.getByRole('main').getByRole('link', { name: 'Reports' })).toHaveCount(0);
  await worker.goto('/reports');
  await expect(worker).toHaveURL(/:\d+\/$/);
});

test('the vet gets the health of a batch as a PDF', async ({ browser }) => {
  const run = createFarm();
  const page = await phone(browser);
  await signIn(page, run, 'V');
  await page.goto(`/batches/${run.id('B1')}?tab=health`);
  const pdf = await download(page, () => page.getByRole('button', { name: 'Summary for the vet' }).click());
  expect(pdf.name).toMatch(/^B1_health_.*\.pdf$/);
  expect(pdf.bytes.subarray(0, 5).toString()).toBe('%PDF-');
  await expect(page.getByText('Saved to your downloads')).toBeVisible();
});

test('the change log says who corrected what', async ({ browser }) => {
  const run = createFarm();
  const [worker, owner] = [await phone(browser), await phone(browser)];
  await signIn(worker, run, 'W1');
  await record(worker, 'House 1', 3);
  await state(worker, 'ok');
  await worker.goto('/history');
  await expect(worker).toHaveURL(/:\d+\/$/);

  await signIn(owner, run, 'O');
  await owner.goto('/settings');
  await owner.getByRole('main').getByRole('link', { name: 'Change log' }).first().click();
  await owner.getByLabel('Person').selectOption({ label: 'Wanda One' });
  const first = owner.getByTestId('history-entry').first();
  await expect(first).toContainText('Birds: added');
  await expect(first).toContainText('House 1');
  await expect(first).toContainText('Wanda One');
  await owner.getByLabel('Person').selectOption({ label: 'Everyone' });
  await owner.getByLabel('About').selectOption({ label: 'Daily work' });
  const fix = owner.getByTestId('history-entry').filter({ hasText: 'Counted twice' });
  await expect(fix).toContainText('Birds: corrected');
  await fits(owner);
});

test('acceptance: with two-step login on, a password alone opens nothing', async ({ browser }) => {
  const run = createFarm();
  const [owner, old, idle] = [await phone(browser), await phone(browser), await phone(browser)];
  await signIn(owner, run, 'O');
  await signIn(old, run, 'O');
  await signIn(idle, run, 'O');
  await offline(old);
  await record(old, 'House 1', 2); // waits on the other phone while the login changes

  await owner.getByTestId('two-step-nudge').click();
  const card = owner.getByTestId('two-step');
  await card.getByRole('button', { name: 'Turn on two-step login' }).click();
  await expect(dialog(owner).getByRole('img', { name: /Picture to scan/ })).toBeVisible();
  await dialog(owner).getByText('I cannot scan it').click();
  const key = await dialog(owner).getByTestId('two-step-key').innerText();
  const turnOn = async (code: string) => {
    await dialog(owner).getByLabel('6-digit code').fill(code);
    await dialog(owner).getByRole('button', { name: 'Turn on two-step login' }).click();
  };
  await turnOn('000000');
  await expect(dialog(owner)).toContainText('This code is not right');
  await turnOn(totp(key));
  await expect(dialog(owner)).toHaveCount(0);
  await expect(card).toHaveAttribute('data-state', 'on');
  await goHome(owner);
  await expect(owner.getByTestId('farm-live')).toBeVisible();
  await state(owner, 'ok');
  await expect(owner.getByTestId('two-step-nudge')).toHaveCount(0);

  // Every other phone has to sign in again.
  await expect(idle.getByText('Two-step login was turned on for this account')).toBeVisible({ timeout: 45_000 });
  // Nothing is lost on the one that still had a record.
  await online(old);
  await state(old, 'attention');
  await old.goto('/sync');
  await expect(old.getByText('Sign in again to keep syncing')).toBeVisible();
  expect(rows(`select 1 from bird_movements where farm_id = '${run.id('F1')}' and type = 'died' and quantity = 2`)).toEqual([]);

  // A stranger with the password gets as far as the code.
  const stranger = await phone(browser);
  await stranger.goto('/');
  await fillSignIn(stranger, run.email('O'), run.password);
  await expect(stranger.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
  await stranger.getByLabel('6-digit code').fill('123456');
  await stranger.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(stranger.getByText('This code is not right')).toBeVisible();
  await stranger.reload();
  await expect(stranger.getByLabel('Password')).toBeVisible();

  await old.getByRole('button', { name: 'Sign in', exact: true }).click();
  await fillSignIn(old, run.email('O'), run.password);
  await old.getByLabel('6-digit code').fill(totp(key, Date.now() + 30_000)); // a code works only once, so the next one
  await old.getByRole('button', { name: 'Sign in', exact: true }).click();
  await goHome(old);
  await expect(old.getByTestId('farm-live')).toBeVisible();
  await state(old, 'ok');
  await expect.poll(() => rows(`select 1 from bird_movements where farm_id = '${run.id('F1')}' and type = 'died' and quantity = 2`).length).toBe(1);
});

test('a manager sees how every phone is doing', async ({ browser }) => {
  const run = createFarm();
  const [worker, manager] = [await phone(browser), await phone(browser)];
  await signIn(worker, run, 'W1');
  await signIn(manager, run, 'M');
  await worker.evaluate(() => void setTimeout(() => { throw new Error('Test of the error report'); }));
  await worker.reload(); // it reports a few seconds after the start
  const told = () => rows(`select 1 from app_errors where user_id = '${run.id('W1')}' and message like '%Test of the error report%'`).length;
  await expect.poll(told, { timeout: 30_000 }).toBe(1);
  await worker.reload();
  await worker.waitForTimeout(7000);
  expect(told()).toBe(1); // once, not again with every report

  await manager.goto('/sync');
  await expect(manager.getByTestId('phones')).toContainText('Wanda One');
  await expect(manager.getByTestId('app-errors')).toContainText('Test of the error report');
  await expect(manager.getByTestId('backup')).toContainText('The last backup that worked');
  await fits(manager);
  await worker.goto('/sync');
  await expect(worker.getByRole('main').getByRole('heading').first()).toBeVisible();
  await expect(worker.getByTestId('phones')).toHaveCount(0);
});
