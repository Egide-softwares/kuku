// Stage 5 in a real browser: cleaning between batches, manure, litter and visitors.
import { expect, test, type Page } from '@playwright/test';
import { rows } from '../tests/fixture.mjs';
import { closePhones, createFarm, goHome, offline, online, openFrom, phone, signIn, state } from './phone';

test.afterEach(closePhones);

const dialog = (page: Page) => page.getByRole('dialog');
const save = (page: Page) => dialog(page).getByRole('button', { name: 'Save', exact: true }).click();
const tab = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'Farm care' }).getByRole('radio', { name });
/** Farm care stands under Record, for everyone who records. */
async function openCare(page: Page) {
  await page.getByRole('navigation').getByRole('link', { name: 'Record' }).click();
  await page.getByRole('main').getByRole('link', { name: 'Farm care' }).click();
}

test('acceptance: a house that has not been cleaned refuses a new batch', async ({ browser }) => {
  const run = createFarm();
  const [manager, worker] = [await phone(browser), await phone(browser)];
  await signIn(manager, run, 'M');
  await signIn(worker, run, 'W2');

  // Every bird leaves House 2.
  await manager.goto(`/batches/${run.id('B2')}`);
  await manager.getByRole('button', { name: 'Move birds' }).click();
  await dialog(manager).getByRole('button', { name: /^All/ }).click();
  await dialog(manager).getByLabel('Why go over capacity?').fill('Only for a few days');
  await dialog(manager).getByRole('button', { name: 'Move birds' }).click();
  await expect(dialog(manager)).toHaveCount(0);
  await state(manager, 'ok');

  const openForm = () => manager.goto('/batches/new');
  const house2 = manager.getByLabel('House', { exact: true }).locator('option', { hasText: 'House 2' });
  await openForm();
  await expect(house2).toBeDisabled();
  await expect(house2).toContainText('not cleaned');
  await expect(manager.getByTestId('clean-first')).toContainText('Not cleaned yet: House 2');

  // The worker sees it on their own phone, and does half of the work without internet.
  await expect(worker.getByTestId('house-card').filter({ hasText: 'House 2' })).toContainText('0/6', { timeout: 45_000 });
  await offline(worker);
  await openFrom(worker, 'House 2', /Clean this house/);
  await worker.getByTestId('cleaning-house').getByRole('button', { name: 'Clean this house' }).click();
  for (const step of ['Litter and manure out', 'Walls, floor and equipment washed', 'Feeders and water lines cleaned']) await dialog(worker).getByLabel(step).check();
  await save(worker);
  await expect(worker.getByTestId('cleaning-house')).toContainText('3 of 6 steps');
  await state(worker, 'waiting');
  await online(worker);
  await state(worker, 'ok');

  // Half is not enough. The manager does the rest.
  await manager.getByTestId('clean-first').getByRole('link', { name: /Clean this house/ }).click();
  const card = manager.getByTestId('cleaning-house');
  await expect(card).toContainText('3 of 6 steps', { timeout: 45_000 });
  await openForm();
  await expect(house2).toBeDisabled();
  await manager.getByTestId('clean-first').getByRole('link', { name: /Clean this house/ }).click();
  await card.getByRole('button', { name: 'Clean this house' }).click();
  for (const step of ['Repairs done', 'Disinfected', 'Dry, with fresh litter in']) await dialog(manager).getByLabel(step).check();
  await expect(dialog(manager).getByRole('button', { name: 'Save', exact: true })).toBeDisabled(); // with what?
  await dialog(manager).getByLabel('Disinfectant').fill('Virkon S');
  await dialog(manager).getByLabel('Mixed how?').fill('1:100');
  await dialog(manager).getByLabel('Who did it?').selectOption({ label: 'Wilson Two' });
  await save(manager);
  await expect(card).toContainText('Clean and ready for a new batch');

  // Now it takes the batch, with a word about the short rest.
  await openForm();
  await expect(manager.getByTestId('clean-first')).toHaveCount(0);
  await manager.getByLabel('Batch code').fill('NEXT');
  await manager.getByLabel('Chick supplier').fill('Hatchery');
  await manager.getByLabel('Birds received').fill('500');
  await manager.getByLabel('House', { exact: true }).selectOption({ label: 'House 2 (1000)' });
  await expect(manager.getByTestId('short-rest')).toContainText('emptied today');
  await manager.getByRole('button', { name: 'Open a batch' }).click();
  await expect(manager.getByRole('heading', { name: 'NEXT' })).toBeVisible();
  await state(manager, 'ok');
  expect(rows(`select h.status, b.code from houses h join batch_placements p on p.house_id = h.id and p.end_date is null join batches b on b.id = p.batch_id
    where h.id = '${run.id('H2')}'`)).toEqual([{ status: 'occupied', code: 'NEXT' }]);
});

test('manure, litter and visitors are recorded offline, and the viewer never sees visitors', async ({ browser }) => {
  const run = createFarm();
  const [worker, manager, viewer] = [await phone(browser), await phone(browser), await phone(browser)];
  await signIn(worker, run, 'W1');
  await signIn(manager, run, 'M');
  await signIn(viewer, run, 'V');

  await offline(worker);
  await openCare(worker);
  await tab(worker, 'Manure').click();
  await worker.getByRole('button', { name: 'Record manure' }).click();
  await dialog(worker).getByLabel('How much?').fill('15');
  await dialog(worker).getByRole('button', { name: 'Our own crops' }).click();
  await save(worker);
  const manure = (page: Page, text: string) => page.getByTestId('manure').filter({ hasText: text });
  await expect(worker.getByTestId('manure-week')).toHaveText('27 bags'); // 12 were there
  await manure(worker, '15 bags').getByRole('button', { name: 'Correct this record' }).click();
  await dialog(worker).getByLabel('How much?').fill('10');
  await dialog(worker).getByLabel('Why?').fill('Five were feed bags');
  await save(worker);
  await expect(worker.getByTestId('manure-week')).toHaveText('22 bags');

  await tab(worker, 'Litter').click();
  await worker.getByRole('button', { name: 'Record litter' }).click();
  await dialog(worker).getByRole('button', { name: 'Checked' }).click();
  await dialog(worker).getByRole('button', { name: 'Wet' }).click();
  await expect(dialog(worker).getByRole('status')).toContainText('leaking drinker');
  await save(worker);

  await tab(worker, 'Visitors').click();
  await expect(worker.getByTestId('visitor')).toHaveCount(1); // their own from before, not the manager's
  await worker.getByRole('button', { name: 'Record a visitor' }).click();
  await dialog(worker).getByLabel('Name').fill('Egg buyer');
  await dialog(worker).getByLabel('Why did they come?').fill('Buys eggs');
  await dialog(worker).getByRole('radio', { name: 'Yes' }).click();
  await dialog(worker).getByRole('button', { name: 'House 1' }).click();
  await save(worker);
  await expect(worker.getByTestId('visitor')).toHaveCount(2);
  await online(worker);
  await state(worker, 'ok');

  // The manager finds what needs a look on the home page.
  await goHome(manager);
  await expect(manager.getByText('Wet litter: 1 record')).toBeVisible({ timeout: 45_000 });
  await manager.getByRole('link', { name: '1 visitor had contact with other poultry' }).click();
  const buyer = manager.getByTestId('visitor').filter({ hasText: 'Egg buyer' });
  await expect(buyer).toContainText('Contact with other poultry');
  await expect(buyer).toContainText('House 1');
  await expect(buyer).toContainText('Wanda One');
  await tab(manager, 'Manure').click();
  await expect(manure(manager, '10 bags')).toContainText('Five were feed bags');
  // A record made by mistake is taken back.
  await manure(manager, '10 bags').getByRole('button', { name: 'Correct this record' }).click();
  await dialog(manager).getByLabel('Why?').fill('Not from this house');
  await dialog(manager).getByRole('button', { name: 'Take this record back' }).click();
  await expect(manager.getByTestId('manure-week')).toHaveText('12 bags, 150 kg');
  await state(manager, 'ok');

  await viewer.goto('/care?tab=visitors');
  await expect(tab(viewer, 'Litter')).toBeVisible();
  await expect(tab(viewer, 'Visitors')).toHaveCount(0);
  await expect(viewer.getByRole('button', { name: /^Record/ })).toHaveCount(0);
  await expect(viewer.getByText('Egg buyer')).toHaveCount(0);

  // Viewing only: plans are visible, but nothing on them can be added or changed.
  await viewer.goto('/plans');
  await expect(viewer.getByRole('heading', { name: 'Plans' })).toBeVisible();
  await expect(viewer.getByRole('main').getByRole('button')).toHaveCount(0);
});
