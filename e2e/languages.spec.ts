// The device's language and each person's own.
import { expect, test, type Page } from '@playwright/test';
import { psql, rows } from '../tests/fixture.mjs';
import { closePhones, createFarm, fits, offline, online, phone } from './phone';

test.afterEach(closePhones);

const pick = (page: Page, name: string) => page.getByRole('button', { name }).click();
const speaks = (page: Page, lang: string) => expect(page.locator('html')).toHaveAttribute('lang', lang);

test('the language of the device and of the person are separate', async ({ browser }) => {
  const run = createFarm();
  const profile = () => JSON.stringify(rows(`select language from profiles where id = '${run.id('W1')}'`));
  const signInFrench = async (page: Page) => {
    await page.goto('/');
    await pick(page, 'Français');
    await page.getByLabel('E-mail').fill(run.email('W1'));
    await page.getByLabel('Mot de passe').fill(run.password);
    await page.getByRole('button', { name: 'Se connecter' }).click();
    await expect(page.getByTestId('farm-live')).toBeVisible();
  };
  const [page, second] = [await phone(browser), await phone(browser)];
  await signInFrench(page);
  await signInFrench(second);
  await speaks(page, 'en'); // what the profile says
  await expect(page.getByText('Eggs today')).toBeVisible();

  await pick(page, 'Ikinyarwanda');
  await expect(page.getByText("Amagi y'uyu munsi")).toBeVisible();
  await expect.poll(profile).toContain('rw');
  await speaks(second, 'rw'); // the person's other phone follows

  // Switching person shows the device's language again, and coming back the person's.
  await page.goto('/settings');
  await speaks(page, 'rw');
  await page.getByRole('button', { name: 'Hindura umuntu' }).click();
  await expect(page.getByText('Qui utilise ce téléphone ?')).toBeVisible();
  await page.reload();
  await speaks(page, 'fr');
  await page.getByRole('button', { name: /Wanda One/ }).click();
  await expect(page.getByText("Amagi y'uyu munsi")).toBeVisible();

  // Without internet the choice is kept, and sent later.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await offline(page);
  await pick(page, 'English');
  await page.reload();
  await expect(page.getByText('Eggs today')).toBeVisible();
  expect(profile()).toContain('rw');
  await online(page);
  await expect.poll(profile, { timeout: 45_000 }).toContain('en');
  await speaks(page, 'en');
});

test('somebody who signs up in Kinyarwanda keeps it', async ({ browser }) => {
  const run = createFarm();
  // Invited, because sign-up may be closed to others.
  psql(`insert into farm_invites (farm_id, email, role_code, created_by) values ('${run.id('F1')}', 'rw-${run.run}@example.test', 'worker', '${run.id('O')}')`);
  const page = await phone(browser);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/');
  await page.getByRole('button', { name: /Create account/ }).click();
  for (const name of ['Français', 'English', 'Ikinyarwanda']) {
    await pick(page, name);
    await fits(page);
  }
  await page.reload();
  await speaks(page, 'rw');
  await page.getByRole('button', { name: /Fungura konti/ }).click();
  const email = `rw-${run.run}@example.test`;
  await page.getByLabel('Amazina yombi').fill('Keza Mushya');
  await page.getByLabel('Imeyili').fill(email);
  await page.getByLabel("Ijambo ry'ibanga").fill(run.password);
  await page.getByRole('button', { name: 'Fungura konti' }).click();
  await expect(page.getByText('Reba imeyili yawe')).toBeVisible();
  expect(JSON.stringify(rows(`select p.language from profiles p join auth.users u on u.id = p.id where u.email = '${email}'`))).toContain('rw');
});
