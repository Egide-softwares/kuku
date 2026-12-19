import type { TFunction } from 'i18next';

// The words of an alert, for the app and for push messages: push/sender.ts runs this same file on the server.
// Keep its imports to types.

const RW_MONTHS = ['Mutarama', 'Gashyantare', 'Werurwe', 'Mata', 'Gicurasi', 'Kamena', 'Nyakanga', 'Kanama', 'Nzeri', 'Ukwakira', 'Ugushyingo', 'Ukuboza'];
const RW_SHORT = ['Mut', 'Gas', 'Wer', 'Mata', 'Gic', 'Kam', 'Nya', 'Kan', 'Nze', 'Ukw', 'Ugu', 'Uku'];

/** For numbers and times. Most browsers do not know Kinyarwanda and would use the phone's own habits instead. */
export const intlLocale = (lang: string) => (lang === 'rw' ? 'en-GB' : lang);

/** A date such as 2026-12-17 in words. Browsers write Kinyarwanda dates back to front, or in English. */
export function dateWords(lang: string, iso: string, year = false) {
  const date = new Date(`${iso}T00:00:00Z`);
  if (lang === 'rw') return `${date.getUTCDate()} ${year ? `${RW_MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}` : RW_SHORT[date.getUTCMonth()]}`;
  return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', ...(year && { year: 'numeric' }), timeZone: 'UTC' }).format(date);
}

const RW_DAYS = ['Cyu', 'Mbe', 'Kab', 'Gtu', 'Kan', 'Gnu', 'Gnd'];
export function weekdayWord(lang: string, iso: string) {
  const date = new Date(`${iso}T00:00:00Z`);
  return lang === 'rw' ? RW_DAYS[date.getUTCDay()]! : new Intl.DateTimeFormat(lang, { weekday: 'short', timeZone: 'UTC' }).format(date);
}

export interface AlertParams {
  title?: string;
  house?: string;
  batch?: string;
  date?: string;
  count?: number;
  before?: number;
  now?: number;
  percent?: number;
  points?: number;
  grams?: number;
  days?: number;
  left?: number;
  unit?: string;
  lot?: string;
  what?: 'eggs' | 'meat';
  action?: string;
  reason?: string;
  person?: string;
  item?: string | null;
  type?: string;
  quantity?: number;
  corrects?: string | null;
  eggs?: number;
  deaths?: number;
  feed?: number;
  missed?: number;
  open?: number;
}

export function readParams(json: string | null | undefined): AlertParams {
  return JSON.parse(json || '{}') as AlertParams;
}

/** What happened, the details, and what to do about it. Never a medicine or a dose: that is the vet's. */
export function alertText(t: TFunction, lang: string, metric: string, params: AlertParams) {
  const number = (n: number | undefined) => (n === undefined ? '' : new Intl.NumberFormat(intlLocale(lang)).format(n));
  const variant = metric === 'approval_needed' ? (params.action === 'stock.adjust' ? '_stock' : '_close')
    : metric === 'withdrawal_ended' ? `_${params.what}`
    : metric === 'weekly_summary' ? (params.percent === undefined ? '_noLaying' : '') : '';
  const values = {
    ...params,
    count: params.count ?? 0,
    title: params.title ?? '',
    where: [params.house, params.batch].filter(Boolean).join(', '),
    date: params.date ? dateWords(lang, params.date) : '',
    before: number(params.before),
    now: number(params.now),
    left: number(params.left),
    eggs: number(params.eggs),
    deaths: number(params.deaths),
    feed: number(params.feed),
    missed: params.missed ?? 0,
    open: params.open ?? 0,
    grams: number(params.grams),
    change: stockChange(t, lang, params),
  };
  const advice = t(`alerts.${metric}.do`, { defaultValue: '' });
  return { title: t(`alerts.${metric}.title`, values), text: t(`alerts.${metric}.text${variant}`, values), advice };
}

/** "Layer mash: −60 kg". A correction gives the right amount instead of the difference. */
export function stockChange(t: TFunction, lang: string, p: AlertParams) {
  if (p.quantity === undefined) return '';
  const amount = new Intl.NumberFormat(intlLocale(lang), { signDisplay: p.corrects ? 'auto' : 'always' }).format(p.type === 'adjusted_down' && !p.corrects ? -p.quantity : p.quantity);
  const unit = p.unit === 'eggs' ? t('nav.eggs').toLowerCase() : p.unit;
  return `${p.item ? `${p.item}: ` : ''}${p.corrects ? `${t('movement.correction')} ` : ''}${amount} ${unit}`;
}
