import { expect, type Browser, type Page } from '@playwright/test';
import type { Run } from '../tests/fixture.mjs';

/** One phone: its own browser storage, its own connection. */
export async function phone(browser: Browser) {
  const context = await browser.newContext();
  return context.newPage();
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
  const choice = page.getByRole('main').getByRole('link', { name: new RegExp(house) });
  const keypad = page.getByTestId('quantity');
  await expect(page.getByRole('heading', { name: 'Which house?' }).or(keypad)).toBeVisible();
  await expect(choice.or(keypad)).toBeVisible();
  if (await choice.isVisible()) await choice.click();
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
