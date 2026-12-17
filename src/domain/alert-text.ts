import type { TFunction } from 'i18next';

// The words of an alert, for the app and for push messages: push/sender.ts runs this same file on the server.
// Keep its imports to types.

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
}

export function readParams(json: string | null | undefined): AlertParams {
  return JSON.parse(json || '{}') as AlertParams;
}

/** What happened, the details, and what to do about it. Never a medicine or a dose: that is the vet's. */
export function alertText(t: TFunction, lang: string, metric: string, params: AlertParams) {
  const number = (n: number | undefined) => (n === undefined ? '' : new Intl.NumberFormat(lang).format(n));
  const variant = metric === 'approval_needed' ? (params.action === 'stock.adjust' ? '_stock' : '_close')
    : metric === 'withdrawal_ended' ? `_${params.what}` : '';
  const values = {
    ...params,
    count: params.count ?? 0,
    title: params.title ?? '',
    where: [params.house, params.batch].filter(Boolean).join(', '),
    date: params.date ? new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${params.date}T00:00:00Z`)) : '',
    before: number(params.before),
    now: number(params.now),
    left: number(params.left),
    grams: number(params.grams),
    change: stockChange(t, lang, params),
  };
  const advice = t(`alerts.${metric}.do`, { defaultValue: '' });
  return { title: t(`alerts.${metric}.title`, values), text: t(`alerts.${metric}.text${variant}`, values), advice };
}

/** "Layer mash: −60 kg". A correction gives the right amount instead of the difference. */
export function stockChange(t: TFunction, lang: string, p: AlertParams) {
  if (p.quantity === undefined) return '';
  const amount = new Intl.NumberFormat(lang, { signDisplay: p.corrects ? 'auto' : 'always' }).format(p.type === 'adjusted_down' && !p.corrects ? -p.quantity : p.quantity);
  const unit = p.unit === 'eggs' ? t('nav.eggs').toLowerCase() : p.unit;
  return `${p.item ? `${p.item}: ` : ''}${p.corrects ? `${t('movement.correction')} ` : ''}${amount} ${unit}`;
}
