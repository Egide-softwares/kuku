import { expect, test, type Browser, type Page } from '@playwright/test';
import { createFarm as createFixture, psql, type Run } from '../tests/fixture.mjs';

/** One phone: its own browser storage, its own connection. */
export async function phone(browser: Browser) {
  const context = await browser.newContext();
  return context.newPage();
}

/** Switches every phone off. With RECORD=1 (pnpm test:e2e:show) the report keeps a last picture of each, next to the replay. */
export async function closePhones({ browser }: { browser: Browser }) {
  const pages = browser.contexts().flatMap((c) => c.pages());
  if (process.env.RECORD) {
    for (const [i, page] of pages.entries()) {
      await test.info().attach(`Phone ${i + 1}, at the end`, { body: await page.screenshot(), contentType: 'image/png' });
    }
  }
  await Promise.all(browser.contexts().map((c) => c.close()));
}

/** The shared fixture has open rejections, which managers rightly see as "Needs attention". */
export function createFarm() {
  const run = createFixture();
  psql(`update sync_rejections set resolved_at = now(), resolved_by = '${run.id('O')}', resolution = 'Fixture' where farm_id = '${run.id('F1')}'`);
  return run;
}

export async function signIn(page: Page, run: Run, user: string) {
  await page.goto('/');
  await fillSignIn(page, run.email(user), run.password);
  await expect(page.getByTestId('farm-live')).toBeVisible();
  // Everything the app needs offline is cached once the service worker is active.
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
}

export async function fillSignIn(page: Page, email: string, password: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

export const offline = (page: Page) => page.context().setOffline(true);
export const online = (page: Page) => page.context().setOffline(false);

export const state = (page: Page, value: string) =>
  expect(page.locator('[data-testid=sync-status]:visible')).toHaveAttribute('data-state', value, { timeout: 45_000 });

export async function goHome(page: Page) {
  await page.getByRole('link', { name: /Test farm|Home/ }).first().click();
}

/** Records deaths or culls the way a worker does: Record, house, number, Save. */
export async function record(page: Page, house: string, quantity: number, type: 'Died' | 'Culled' = 'Died') {
  await goHome(page);
  await page.getByRole('navigation').getByRole('link', { name: 'Record' }).click();
  await page.waitForURL(/\/record/);
  await page.getByTestId('house-card').filter({ hasText: house }).getByRole('link', { name: 'Deaths' }).click();
  await page.getByRole('radio', { name: type }).click();
  for (const digit of String(quantity)) await page.getByRole('button', { name: digit, exact: true }).click();
  await page.getByRole('button', { name: `Save ${quantity} bird` }).click();
  await expect(page.getByText('Saved on this device')).toBeVisible();
  await page.getByRole('link', { name: 'Done' }).click();
}

export const liveIn = (page: Page, house: string) =>
  page.getByTestId('house-card').filter({ hasText: house }).getByTestId('live-count');

export const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), page.url()).toBe(0);

/** Opens one of the things to record from the house's card. */
export const openFrom = (page: Page, house: string, what: string | RegExp) =>
  page.getByTestId('house-card').filter({ hasText: house }).getByRole('link', { name: what }).click();
