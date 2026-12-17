// Stage 2 in a real browser: a worker's day, offline, on a phone.
import { expect, test } from '@playwright/test';
import { rows } from '../tests/fixture.mjs';
import { closePhones, createFarm, goHome, liveIn, offline, online, openFrom, phone, signIn, state } from './phone';

test.afterEach(closePhones);

test('a worker records the day offline with a photo, and the manager sees it', async ({ browser }) => {
  const run = createFarm();
  const [worker, manager] = [await phone(browser), await phone(browser)];
  await signIn(worker, run, 'W1');
  await offline(worker);
  await state(worker, 'offline');

  await openFrom(worker, 'House 1', 'Daily record');
  await expect(worker.getByRole('button', { name: 'Enter deaths' })).toBeDisabled(); // nothing entered is not zero
  await worker.getByRole('button', { name: 'One more: Birds that died' }).click();
  await worker.getByLabel('Feed given').fill('112,5');
  await expect(worker.getByRole('button', { name: 'Choose the feed' })).toBeDisabled(); // the farm keeps two
  await worker.getByLabel('Which feed?').selectOption({ label: 'Layer mash' });
  await worker.getByLabel('Water used').fill('abc');
  await expect(worker.getByRole('button', { name: 'Check the numbers' })).toBeDisabled();
  await worker.getByLabel('Water used').fill('230');
  await worker.locator('input[type=file]').setInputFiles('docs/preview.png');
  await expect(worker.getByRole('button', { name: 'Remove photo' })).toBeVisible();
  await worker.getByRole('button', { name: 'Save daily record' }).click();
  await expect(worker.getByText('Saved on this device')).toBeVisible();

  // The app is closed and opened again, still offline: record and photo are there.
  await worker.reload();
  await expect(worker.getByText('1 died, 0 culled')).toBeVisible();
  await expect(worker.getByTestId('photo')).toBeVisible();
  await goHome(worker);
  await expect(liveIn(worker, 'House 1')).toHaveText('999');
  await expect(worker.getByRole('link', { name: 'Daily record done' })).toBeVisible();

  // Back online, the photo follows its record.
  await online(worker);
  await state(worker, 'ok');
  await expect(async () => {
    expect(rows(`select upload_status from attachments where created_by = '${run.id('W1')}' and id <> '${run.id('AT1')}'`)).toEqual([{ upload_status: 'uploaded' }]);
  }).toPass({ timeout: 45_000 });
  const [file] = rows<{ size: number; type: string }>(
    `select (metadata ->> 'size')::int as size, metadata ->> 'mimetype' as type from storage.objects where name like '${run.id('F1')}/%'`);
  expect(file!.type).toBe('image/jpeg');
  expect(file!.size).toBeLessThan(400_000);

  await signIn(manager, run, 'M');
  await manager.goto(`/houses/${run.id('H1')}`);
  const day = manager.getByTestId('daily-check').first();
  await expect(day).toContainText('Feed 112.5 kg');
  const picture = day.getByTestId('photo');
  await expect(picture).toBeVisible();
  expect(await picture.evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth))).toBeGreaterThan(100);
});

test('eggs go from the house to the store, and corrections follow', async ({ browser }) => {
  const run = createFarm();
  const manager = await phone(browser);
  await signIn(manager, run, 'M');
  const stored = manager.getByTestId('egg-store');
  const openEggs = () => manager.getByRole('navigation').getByRole('link', { name: 'Eggs' }).click();
  await openEggs();
  await expect(stored).toHaveText('710');
  await offline(manager);
  await goHome(manager);
  await openFrom(manager, 'House 1', 'Collect eggs');
  await manager.getByLabel('Full trays').fill('10');
  await manager.getByLabel('Loose eggs').fill('5');
  await manager.getByRole('button', { name: 'One more: Broken' }).click();
  await expect(manager.getByTestId('egg-total')).toHaveText('306');
  await manager.getByRole('button', { name: 'Save 306 eggs' }).click();
  await manager.getByRole('link', { name: 'Done' }).click();
  await openEggs();
  await expect(stored).toHaveText('1,015');

  await manager.getByRole('button', { name: 'Eggs out' }).click();
  await manager.getByRole('dialog').getByLabel('Full trays').fill('3');
  await manager.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(stored).toHaveText('925');

  await manager.getByTestId('egg-collection').first().getByRole('button', { name: 'Correct this record' }).click();
  await manager.getByRole('dialog').getByLabel('Good eggs').fill('300');
  await manager.getByRole('dialog').getByLabel('Why?').fill('Counted twice');
  await manager.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(stored).toHaveText('920');

  await online(manager);
  await state(manager, 'ok');
  await expect(stored).toHaveText('920');
  expect(rows(`select available from egg_store where farm_id = '${run.id('F1')}'`)).toEqual([{ available: 920 }]);
});

test('tasks reach the right person and end as done or skipped', async ({ browser }) => {
  const run = createFarm();
  const [worker, manager] = [await phone(browser), await phone(browser)];
  await signIn(worker, run, 'W1');
  await signIn(manager, run, 'M');
  await expect(worker.getByTestId('task')).toHaveCount(1);
  await expect(manager.getByTestId('task').filter({ hasText: 'Weigh 20 birds' })).toContainText('Late');

  await manager.getByRole('button', { name: 'Add task' }).click();
  const sheet = manager.getByRole('dialog');
  await sheet.getByLabel('What needs doing?').fill('Fix the lamp');
  await sheet.getByLabel(/House/).selectOption({ label: 'House 1' });
  await expect(sheet.getByLabel('Who does it?')).toHaveValue(run.id('W1'));
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(worker.getByTestId('task')).toHaveCount(2);

  await offline(worker);
  await worker.getByRole('button', { name: 'Done: Clean the drinkers' }).click();
  await worker.getByRole('button', { name: 'Skip: Fix the lamp' }).click();
  await expect(worker.getByRole('dialog').getByRole('button', { name: 'Skip this task' })).toBeDisabled();
  await worker.getByLabel('Why is it skipped?').fill('No spare lamp');
  await worker.getByRole('dialog').getByRole('button', { name: 'Skip this task' }).click();
  await online(worker);
  await expect(manager.getByTestId('task').filter({ hasText: 'Fix the lamp' })).toContainText('No spare lamp', { timeout: 45_000 });
  expect(rows(`select status, skip_reason from tasks where house_id = '${run.id('H1')}' and due_date = current_date order by status`)).toEqual([
    { status: 'done', skip_reason: null }, { status: 'skipped', skip_reason: 'No spare lamp' }]);
});
