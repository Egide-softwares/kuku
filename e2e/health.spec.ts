// Stage 3 in a real browser: plans, vet advice, a treatment, and the eggs that must be kept apart.
import { expect, test, type Page } from '@playwright/test';
import { rows } from '../tests/fixture.mjs';
import { closePhones, createFarm, goHome, offline, online, openFrom, phone, signIn, state } from './phone';

test.afterEach(closePhones);

const dialog = (page: Page) => page.getByRole('dialog');
const save = (page: Page, name = 'Save') => dialog(page).getByRole('button', { name, exact: true }).click();
/** Health and Plans stand under Settings on a phone. */
async function open(page: Page, name: 'Health' | 'Plans' | 'Batches') {
  await page.getByRole('navigation').getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('main').getByRole('link', { name }).click();
}

async function advise(page: Page, a: { channel: 'Visit' | 'Phone'; eggs: string; photo?: boolean }) {
  await page.getByRole('radio', { name: 'Vet advice' }).click();
  await page.getByRole('button', { name: 'Record advice' }).click();
  const sheet = dialog(page);
  await sheet.getByRole('radio', { name: a.channel }).click();
  await sheet.getByLabel('About').selectOption({ label: 'B1' });
  await sheet.getByLabel('Medicine').selectOption({ label: 'Antibiotic A' });
  await sheet.getByLabel('What did the vet say?').fill('Three days in the water');
  await sheet.getByLabel('Dose').fill('1 g per litre');
  await sheet.getByLabel('For how many days?').fill('3');
  await sheet.getByLabel('Egg withdrawal, days').fill(a.eggs);
  await sheet.getByLabel('Meat withdrawal, days').fill('10');
  if (a.photo) await sheet.locator('input[type=file]').setInputFiles('docs/preview.png');
  await save(page);
  await expect(sheet).toHaveCount(0);
}

test('acceptance: eggs go on hold during a withdrawal period', async ({ browser }) => {
  const run = createFarm();
  const [worker, owner] = [await phone(browser), await phone(browser)];
  await signIn(worker, run, 'W1');
  await signIn(owner, run, 'O');

  // No antibiotic without the vet.
  await open(owner, 'Health');
  const start = async () => {
    await owner.getByRole('radio', { name: 'Treatments' }).click();
    await owner.getByRole('button', { name: 'Start treatment' }).click();
    await dialog(owner).getByLabel('Batch').selectOption({ label: 'B1 · House 1' });
    await dialog(owner).getByLabel('Medicine').selectOption({ label: 'Antibiotic A' });
  };
  await start();
  await expect(dialog(owner).getByRole('alert')).toContainText('An antibiotic needs vet advice');
  await expect(dialog(owner).getByRole('button', { name: 'Start treatment' })).toBeDisabled();
  await dialog(owner).getByRole('button', { name: 'Close' }).click();

  // A phone call is enough to start, and its photo puts it on file.
  await advise(owner, { channel: 'Phone', eggs: '7', photo: true });
  await expect(owner.getByTestId('advice').first()).toContainText('On file', { timeout: 45_000 });
  await expect(owner.getByTestId('advice').first().getByTestId('photo')).toBeVisible();
  await start();
  await expect(dialog(owner).getByLabel('Dose')).toHaveValue('1 g per litre');
  await expect(dialog(owner).getByTestId('withdrawal')).toContainText('Eggs on hold through');
  await dialog(owner).getByLabel('Why is it given?').fill('Coughing');
  await save(owner, 'Start treatment');
  await expect(owner.getByTestId('treatment').filter({ hasText: 'Antibiotic A' })).toContainText('Eggs held through');

  // The worker gives today's dose and collects eggs without internet.
  const give = worker.getByRole('button', { name: 'Record as given: Antibiotic A' });
  await expect(give).toBeVisible({ timeout: 45_000 });
  await expect(worker.getByTestId('hold-badge')).toBeVisible();
  await offline(worker);
  await give.click();
  await expect(dialog(worker).getByLabel('Birds treated', { exact: true })).toHaveValue('1000');
  await dialog(worker).getByLabel(/Amount used/).fill('120');
  await save(worker, 'Save dose');
  await openFrom(worker, 'House 1', /Collect eggs|eggs/);
  await expect(worker.getByTestId('hold-warning')).toContainText('not for eating or selling');
  await worker.getByLabel('Full trays').fill('10');
  await worker.getByRole('button', { name: 'Save 300 eggs' }).click();
  await expect(worker.getByTestId('hold-warning')).toBeVisible();
  await online(worker);
  await state(worker, 'ok');

  // They are in the store, apart from the eggs that may be sold.
  await owner.getByRole('navigation').getByRole('link', { name: 'Eggs' }).click();
  await expect(owner.getByTestId('eggs-on-hold')).toContainText('300 more eggs are on hold', { timeout: 45_000 });
  await expect(owner.getByTestId('egg-store')).toHaveText('710');
  await owner.getByRole('button', { name: 'Throw away held eggs' }).click();
  await dialog(owner).getByLabel('Full trays').fill('10');
  await save(owner);
  await expect(owner.getByTestId('eggs-on-hold')).toHaveCount(0);

  // Only newer advice on file shortens the period.
  await open(owner, 'Health');
  await owner.getByRole('button', { name: 'Shorten the withdrawal' }).click();
  await expect(dialog(owner)).toContainText('There is no newer advice on file');
  await dialog(owner).getByRole('button', { name: 'Close' }).click();
  await advise(owner, { channel: 'Visit', eggs: '4' });
  await state(owner, 'ok');
  await owner.getByRole('radio', { name: 'Treatments' }).click();
  await owner.getByRole('button', { name: 'Shorten the withdrawal' }).click();
  await save(owner, 'Use this advice');
  await expect(dialog(owner)).toHaveCount(0);
  expect(rows(`select egg_withdrawal_days as days from treatments where farm_id = '${run.id('F1')}' and medicine_id = '${run.id('ANT')}'`)).toEqual([{ days: 4 }]);
});

test('acceptance: new batches get their dates from the hatch date, and nothing is overdue from before they came', async ({ browser }) => {
  const run = createFarm();
  const owner = await phone(browser);
  await signIn(owner, run, 'O');
  await open(owner, 'Plans');
  await owner.getByRole('link', { name: 'Continue the draft' }).click();
  const add = async (title: string, day: string) => {
    await owner.getByRole('button', { name: 'Add item' }).click();
    await dialog(owner).getByLabel('What happens?').fill(title);
    await dialog(owner).getByLabel('Medicine or vaccine').selectOption({ label: 'Pox vaccine' });
    await dialog(owner).getByLabel('Age in days').fill(day);
    await save(owner);
    await expect(owner.getByTestId('plan-rule').filter({ hasText: title })).toContainText(`Day ${day}`);
  };
  await add('First dose', '10');
  await add('Second dose', '33');
  await state(owner, 'ok');
  await owner.getByRole('button', { name: 'Activate plan' }).click();
  await save(owner, 'Activate plan');
  await expect(owner.getByText('This version is frozen.', { exact: false })).toBeVisible();

  const openBatch = async (code: string, kind: string, house?: string) => {
    await open(owner, 'Batches');
    await owner.getByRole('link', { name: 'Open a batch' }).click();
    await owner.getByRole('radio', { name: kind }).click();
    await owner.getByLabel('Batch code').fill(code);
    await owner.getByLabel('Chick supplier').fill('Hatchery');
    await owner.getByLabel('Birds received').fill('90');
    if (house) await owner.getByLabel('House', { exact: true }).selectOption({ label: house });
    await owner.getByRole('button', { name: 'Open a batch' }).click();
    await owner.getByRole('radio', { name: 'Plan' }).click();
  };
  const item = (title: string) => owner.getByTestId('plan-item').filter({ hasText: title });
  await openBatch('CHICKS', 'Day-old chicks');
  await expect(item('First dose')).toHaveAttribute('data-status', 'scheduled', { timeout: 45_000 });
  await openBatch('MONTH', 'Month-old chicks', 'House 4 (100)');
  await expect(item('First dose')).toHaveAttribute('data-status', 'supplier_to_confirm', { timeout: 45_000 });
  await expect(item('Second dose')).toHaveAttribute('data-status', 'scheduled');
  expect(rows(`select b.code, r.copied_rule ->> 'title' as title, r.due_date - b.hatch_date as day from batch_plan_rules r join batches b on b.id = r.batch_id
    where b.farm_id = '${run.id('F1')}' and b.code in ('CHICKS', 'MONTH') and r.due_date - b.hatch_date < 100 order by 1, 3`)).toEqual([
    { code: 'CHICKS', title: 'First dose', day: 10 }, { code: 'CHICKS', title: 'Second dose', day: 33 },
    { code: 'MONTH', title: 'First dose', day: 10 }, { code: 'MONTH', title: 'Second dose', day: 33 }]);

  // The supplier's card shows the first dose.
  await item('First dose').getByRole('button').click();
  await save(owner, 'Yes, it was given');
  await expect(item('First dose')).toHaveAttribute('data-status', 'done');
  // One item of one batch moves, with a reason.
  await item('Second dose').getByRole('button').click();
  await expect(dialog(owner).getByRole('button', { name: 'Change date' })).toBeDisabled();
  await dialog(owner).getByLabel('Why?').fill('Vet: wait a day');
  await save(owner, 'Change date');
  await expect(item('Second dose')).toContainText('Vet: wait a day');
  await goHome(owner);
  const task = owner.getByTestId('task').filter({ hasText: 'House 4' });
  await expect(task).toContainText('Second dose', { timeout: 45_000 });
  await expect(task).toHaveCount(1);
  await expect(task).not.toContainText('Late');
});

test('weights are compared with the breed, and medicine stock goes down with each dose', async ({ browser }) => {
  const run = createFarm();
  const manager = await phone(browser);
  await signIn(manager, run, 'M');
  await manager.goto(`/houses/${run.id('H1')}`);
  await manager.getByRole('button', { name: 'Weigh birds' }).click();
  await dialog(manager).getByLabel('Average weight').fill('500');
  await save(manager);
  await expect(dialog(manager)).toHaveCount(0);
  await manager.goto(`/batches/${run.id('B1')}?tab=health`);
  await expect(manager.getByTestId('weight').first()).toContainText('500 g');

  await open(manager, 'Health');
  await manager.getByRole('radio', { name: 'Medicines' }).click();
  const card = manager.getByTestId('medicine').filter({ hasText: 'Vitamin V' });
  await card.getByRole('button', { name: 'Receive stock' }).click();
  await dialog(manager).getByLabel('Lot number').fill('VIT-9');
  await dialog(manager).getByLabel('Expiry date').fill(`${new Date().getFullYear() + 1}-12-31`);
  await dialog(manager).getByLabel('Quantity').fill('250');
  await save(manager);
  await expect(card).toContainText('250 g');
  await card.getByRole('button', { name: 'Change stock of VIT-9' }).click();
  await dialog(manager).getByLabel('Quantity').fill('50');
  await dialog(manager).getByLabel('Reason').fill('Wet bag');
  await save(manager);
  await expect(card).toContainText('200 g');
  await state(manager, 'ok');
  expect(rows(`select available::int from medicine_stock s join medicine_lots l on l.id = s.lot_id where l.farm_id = '${run.id('F1')}' and l.lot_number = 'VIT-9'`)).toEqual([{ available: 200 }]);
});

test('the egg button follows the breed and the age of the birds, not only the house', async ({ browser }) => {
  const run = createFarm();
  const owner = await phone(browser);
  await signIn(owner, run, 'O');
  const house1 = owner.getByTestId('house-card').filter({ hasText: 'House 1' });
  const breed = async (change: (sheet: ReturnType<typeof dialog>) => Promise<void>) => {
    await owner.goto('/plans');
    await owner.getByTestId('breed-info').getByRole('button', { name: 'Edit' }).click();
    await change(dialog(owner));
    await save(owner);
    await owner.goto('/record');
  };

  await owner.goto('/record'); // B1 is 8 weeks old, and the test breed lays from week 8
  await expect(house1.getByRole('link', { name: 'Collect eggs' })).toBeVisible();

  await breed((sheet) => sheet.getByLabel('First eggs in week').fill('20'));
  await expect(house1.getByTestId('house-mismatch')).toHaveText('Too young to lay: eggs from week 20');
  await expect(house1.getByRole('link', { name: 'Collect eggs' })).toHaveCount(0);

  await breed((sheet) => sheet.getByRole('radio', { name: 'Meat' }).click());
  await expect(house1.getByTestId('house-mismatch')).toHaveText('Meat breed in a laying house');
  await expect(house1.getByRole('link', { name: 'Collect eggs' })).toHaveCount(0);
  await state(owner, 'ok'); // the server took both changes
  expect(rows(`select purpose, lay_start_week from breeds where id = '${run.id('BREED1')}'`)).toEqual([{ purpose: 'meat', lay_start_week: null }]);
});
