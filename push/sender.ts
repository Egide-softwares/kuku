// Sends the waiting messages to the phones, every few seconds. The database decides who is told what and
// when. This only puts it into words, encrypts it and hands it to the push service of each phone's browser.
import { readFileSync } from 'node:fs';
import i18next from 'i18next';
import * as webpush from 'web-push';
import { alertText, type AlertParams } from '../src/domain/alert-text.ts';

interface Push {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  payload: { id: string; kind: 'alert' | 'escalation' | 'test'; metric: string; params: AlertParams; language: string | null; farm_id: string; /** Only for somebody with several farms. */ farm: string | null };
}

const need = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing`);
  return value;
};
const api = `${need('SUPABASE_URL')}/rest/v1/rpc`;
const key = need('SUPABASE_SERVICE_KEY');
webpush.setVapidDetails(need('VAPID_SUBJECT'), need('VITE_VAPID_PUBLIC_KEY'), need('VAPID_PRIVATE_KEY'));
// Addresses come from phones, so only the browsers' own push services are called, never a machine in our network.
const SERVICES = /^https:\/\/([\w-]+\.)*(googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)\//;
const testService = process.env.PUSH_TEST_URL; // the automated tests' own service, on this machine

const read = (lang: string) => JSON.parse(readFileSync(new URL(`../src/i18n/locales/${lang}.json`, import.meta.url), 'utf8')) as object;
await i18next.init({ lng: 'en', fallbackLng: 'en', interpolation: { escapeValue: false },
  resources: Object.fromEntries(['en', 'rw', 'fr'].map((lang) => [lang, { translation: read(lang) }])) });

async function call<T>(name: string, body: object): Promise<T> {
  const response = await fetch(`${api}/${name}`, {
    method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(20_000),
    headers: { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' },
  });
  if (!response.ok) throw new Error(`${name}: ${response.status} ${(await response.text()).slice(0, 300)}`);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

function message({ id, kind, metric, params, language, farm_id, farm }: Push['payload']) {
  const lang = language ?? 'en';
  const t = i18next.getFixedT(lang);
  if (kind === 'test') return { tag: id, title: t('push.testTitle'), body: t('push.testText'), url: `/alerts?farm=${farm_id}` };
  const { title, text } = alertText(t, lang, metric, params);
  const words = kind === 'escalation' ? t('alerts.escalated', { title }) : title;
  return { tag: id, title: farm ? `${farm}: ${words}` : words, body: text, url: `${metric === 'approval_needed' ? '/approvals' : '/alerts'}?farm=${farm_id}` };
}

async function deliver(push: Push): Promise<'sent' | 'gone' | 'later'> {
  if (!SERVICES.test(push.endpoint) && !(testService && push.endpoint.startsWith(testService))) return 'gone';
  let request;
  try {
    request = webpush.generateRequestDetails({ endpoint: push.endpoint, keys: { p256dh: push.p256dh, auth: push.auth } },
      JSON.stringify(message(push.payload)), { TTL: 12 * 3600, urgency: 'high', contentEncoding: 'aes128gcm' });
  } catch {
    return 'gone'; // keys that never worked
  }
  try {
    const { status } = await fetch(request.endpoint, {
      method: 'POST', headers: request.headers as Record<string, string>, body: new Uint8Array(request.body!), redirect: 'error', signal: AbortSignal.timeout(15_000),
    });
    return status < 300 ? 'sent' : status === 404 || status === 410 ? 'gone' : 'later';
  } catch {
    return 'later';
  }
}

async function round() {
  const waiting = await call<Push[]>('claim_pushes', {});
  if (!waiting.length) return;
  const results = await Promise.all(waiting.map(deliver));
  const which = (result: string) => waiting.filter((_, i) => results[i] === result);
  await call('finish_pushes', { p_sent: which('sent').map((p) => p.id), p_gone: which('gone').map((p) => p.endpoint) });
  console.log(new Date().toISOString(), `${which('sent').length} sent, ${which('gone').length} phones gone, ${which('later').length} to try again`);
}

let running = true;
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => (running = false));
console.log('Sending push messages');
let trouble = '';
while (running) {
  try {
    await round();
    trouble = '';
  } catch (error) {
    if (String(error) !== trouble) console.error((trouble = String(error))); // once, not every few seconds
  }
  await new Promise((done) => setTimeout(done, 3000));
}
