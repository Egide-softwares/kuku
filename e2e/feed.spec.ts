// Stage 4 in a real browser: a missed vaccination, feed stock, the owner's approval, and push messages.
import { expect, test, type Page } from '@playwright/test';
import { psql, rows, type Run } from '../tests/fixture.mjs';
import { closePhones, createFarm, goHome, offline, online, openFrom, phone, signIn, state } from './phone';

test.afterEach(closePhones);

const dialog = (page: Page) => page.getByRole('dialog');
const save = (page: Page) => dialog(page).getByRole('button', { name: 'Save', exact: true }).click();
/** Feed, Alerts and Approvals stand under Settings on a phone. */
async function open(page: Page, name: 'Feed' | 'Alerts' | 'Approvals') {
  await page.getByRole('navigation').getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('main').getByRole('link', { name, exact: true }).click();
}
/** Runs the server's check of the farm as if it were that many days from now, at that hour on the farm. */
const check = (run: Run, days: number, hour: number) =>
  psql(`select app.check_farm('${run.id('F1')}', (app.farm_date('${run.id('F1')}') + ${days} + interval '${hour} hours') at time zone 'Africa/Kigali')`);

test('acceptance: a missed vaccination reaches the manager, then the owner', async ({ browser }) => {
  const run = createFarm();
  const [manager, owner] = [await phone(browser), await phone(browser)];
  await signIn(manager, run, 'M');
  await signIn(owner, run, 'O');
  const missed = (title: string) => `insert into tasks (id, farm_id, batch_id, house_id, medicine_id, type, title, due_date, window_end, assigned_to, created_by)
    values (gen_random_uuid(), '${run.id('F1')}', '${run.id('B1')}', '${run.id('H1')}', '${run.id('VAC')}', 'vaccination', '${title}',
            app.farm_date('${run.id('F1')}'), app.farm_date('${run.id('F1')}'), '${run.id('W1')}', '${run.id('M')}');`;
  psql(missed('Fowl pox') + missed('Newcastle'));
  const late = (page: Page, title: string) => page.getByTestId('alert').and(page.locator('[data-metric=medicine_late]')).filter({ hasText: title });

  // The evening of the last day: the manager is told, the owner is not.
  check(run, 0, 18);
  await expect(late(manager, 'Fowl pox')).toBeVisible({ timeout: 45_000 });
  await expect(manager.getByTestId('bell')).toHaveAccessibleName(/\d/);
  await expect(late(manager, 'Fowl pox')).toContainText('House 1');
  await expect(owner.getByTestId('home-alerts')).not.toContainText('Fowl pox');
  // The manager takes one on, and leaves the other.
  await manager.getByTestId('bell').click();
  await late(manager, 'Newcastle').getByRole('button', { name: 'I will take care of it' }).click();
  await state(manager, 'ok');
  expect(rows(`select count(*)::int as n from notifications n join alerts a on a.id = n.alert_id where a.farm_id = '${run.id('F1')}' and n.metric = 'medicine_late' and n.kind = 'escalation'`)).toEqual([{ n: 0 }]);

  // The next morning it goes to the owner.
  check(run, 1, 6);
  await goHome(owner);
  await expect(owner.getByTestId('home-alerts')).toContainText('Fowl pox', { timeout: 45_000 });
  await expect(late(owner, 'Fowl pox')).toContainText('Passed on to the owner');
  await expect(owner.getByTestId('home-alerts')).not.toContainText('Newcastle');
  await owner.getByTestId('bell').click();
  await expect(late(owner, 'Newcastle')).toContainText('Mugabo Manager');
  expect(rows(`select p.full_name as who, n.kind, n.params ->> 'title' as title from notifications n join profiles p on p.id = n.user_id
    where n.farm_id = '${run.id('F1')}' and n.metric = 'medicine_late' order by 2, 3`)).toEqual([
    { who: 'Mugabo Manager', kind: 'alert', title: 'Fowl pox' }, { who: 'Mugabo Manager', kind: 'alert', title: 'Newcastle' },
    { who: 'Olive Owner', kind: 'escalation', title: 'Fowl pox' }]);
});

test('feed leaves the stock with the daily record, also offline, and a large change waits for the owner', async ({ browser }) => {
  const run = createFarm();
  const [manager, owner] = [await phone(browser), await phone(browser)];
  await signIn(manager, run, 'M');
  await signIn(owner, run, 'O');
  const stock = (page: Page) => page.getByTestId('feed').filter({ hasText: 'Layer mash' });

  await open(manager, 'Feed');
  await expect(stock(manager)).toContainText('2,000 kg');
  await stock(manager).getByRole('button', { name: 'Receive feed' }).click();
  await dialog(manager).getByLabel('How many bags?').fill('10');
  await expect(dialog(manager).getByLabel('Total weight')).toHaveValue('500');
  await save(manager);
  await expect(stock(manager)).toContainText('2,500 kg');

  await offline(manager);
  await goHome(manager);
  await openFrom(manager, 'House 1', 'Daily record');
  await manager.getByRole('button', { name: 'No deaths today' }).click();
  await manager.getByLabel('Feed given').fill('100');
  await manager.getByLabel('Which feed?').selectOption({ label: 'Layer mash' });
  await manager.getByRole('button', { name: 'Save daily record' }).click();
  await manager.getByRole('link', { name: 'Done' }).click();
  await open(manager, 'Feed');
  await expect(stock(manager)).toContainText('2,400 kg');

  // Counted 200 kg less: more than 50 kg, so it waits.
  await stock(manager).getByRole('button', { name: 'Change stock' }).click();
  await dialog(manager).getByLabel('How much is there?').fill('2360');
  await expect(dialog(manager).getByTestId('needs-approval')).toHaveCount(0);
  await dialog(manager).getByLabel('How much is there?').fill('2200');
  await expect(dialog(manager).getByTestId('needs-approval')).toBeVisible();
  await dialog(manager).getByLabel('Reason').fill('Wet bags');
  await save(manager);
  await expect(manager.getByText('Waits for the owner')).toBeVisible();
  await expect(stock(manager)).toContainText('2,400 kg');
  await online(manager);
  await state(manager, 'ok');
  await expect(stock(manager)).toContainText('2,400 kg');

  await open(owner, 'Approvals');
  const request = owner.getByTestId('approval').filter({ hasText: 'Wet bags' });
  await expect(request).toBeVisible({ timeout: 45_000 });
  await expect(request).toContainText('Layer mash: -200 kg');
  await request.getByRole('button', { name: 'Approve' }).click();
  await expect(stock(manager)).toContainText('2,200 kg', { timeout: 45_000 });
  await open(owner, 'Feed');
  await expect(stock(owner)).toContainText('2,200 kg');
  expect(rows(`select available_kg::int as kg from feed_stock where feed_type_id = '${run.id('FT1')}'`)).toEqual([{ kg: 2200 }]);
});

test('the owner sets who is told, and a phone shows push messages', async ({ browser }) => {
  const run = createFarm();
  const owner = await phone(browser);
  // The browser maker's push service is left out: this address is the test's own.
  const address = `http://127.0.0.1:54399/${run.run}`;
  await owner.addInitScript((endpoint) => {
    let on = false;
    const subscription = { endpoint, unsubscribe: async () => true, toJSON: () => ({ endpoint, keys: {
      p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM', auth: 'tBHItJI5svbpez7KI4CCXg' } }) };
    PushManager.prototype.getSubscription = async () => (on ? subscription : null) as unknown as PushSubscription;
    PushManager.prototype.subscribe = async () => { on = true; return subscription as unknown as PushSubscription; };
  }, address);
  await owner.context().grantPermissions(['notifications'], { origin: 'http://localhost:4173' });
  await signIn(owner, run, 'O');

  await open(owner, 'Alerts');
  await owner.getByRole('link', { name: 'Alert settings' }).click();
  const rule = owner.getByTestId('alert-rule').and(owner.locator('[data-metric=feed_low]'));
  await rule.getByRole('spinbutton').fill('10');
  await rule.getByRole('spinbutton').blur();
  await rule.getByRole('button', { name: 'Owner' }).click();
  await expect(rule.getByRole('button', { name: 'Owner' })).toHaveAttribute('aria-pressed', 'true');
  await state(owner, 'ok');
  await expect.poll(() => rows(`select threshold::int as days, recipients from alert_rules where farm_id = '${run.id('F1')}' and metric = 'feed_low'`))
    .toEqual([{ days: 10, recipients: ['manager', 'owner'] }]);

  await owner.getByRole('navigation').getByRole('link', { name: 'Settings' }).click();
  const push = owner.getByTestId('push');
  await push.getByRole('button', { name: 'Turn on' }).click();
  await expect(push).toHaveAttribute('data-state', 'on');
  expect(rows(`select user_id from push_subscriptions where endpoint = '${address}'`)).toEqual([{ user_id: run.id('O') }]);

  // A message arrives while the app is in the background.
  const cdp = await owner.context().newCDPSession(owner);
  // The browser may also list registrations of phones from tests before this one.
  const registrations = new Set<string>();
  cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => e.registrations.forEach((r) => registrations[r.isDeleted ? 'delete' : 'add'](r.registrationId)));
  await cdp.send('ServiceWorker.enable');
  const data = JSON.stringify({ title: 'Many deaths in House 1', body: '12 birds died today.', url: '/alerts', tag: 'x' });
  await expect.poll(async () => {
    for (const registrationId of registrations) await cdp.send('ServiceWorker.deliverPushMessage', { origin: 'http://localhost:4173', registrationId, data });
    return owner.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.body, n.data.url]));
  }).toEqual([['Many deaths in House 1', '12 birds died today.', '/alerts']]);

  await push.getByRole('button', { name: 'Turn off' }).click();
  await expect(push).toHaveAttribute('data-state', 'off');
  expect(rows(`select 1 from push_subscriptions where endpoint = '${address}'`)).toEqual([]);
});
