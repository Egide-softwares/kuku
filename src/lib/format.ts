import { useTranslation } from 'react-i18next';
import { useFarm } from '@/data/farm';
import { addDays, farmDate } from '@/domain/dates';

export function useFormat() {
  const { t, i18n } = useTranslation();
  const farm = useFarm();
  const lang = i18n.language;
  const number = (n: number) => new Intl.NumberFormat(lang).format(n);
  /** Always the same number of decimals, for columns and charts. */
  const fixed = (n: number, digits: number) => new Intl.NumberFormat(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
  const range = (from: number, to: number, unit: string) => `${number(from)}${to > from ? `–${number(to)}` : ''} ${unit}`;
  /** A calendar date that has no time, such as a hatch date. */
  const date = (d: string | null | undefined) =>
    d ? new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`)) : '—';
  const shortDate = (d: string) =>
    new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
  const time = (at: string | Date) =>
    new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit', timeZone: farm.time_zone }).format(new Date(at));
  const day = (at: string | Date) => {
    const d = farmDate(at, farm.time_zone);
    if (d === farm.today) return t('common.today');
    if (d === addDays(farm.today, -1)) return t('common.yesterday');
    return d.slice(0, 4) === farm.today.slice(0, 4) ? shortDate(d) : date(d);
  };
  return { number, fixed, range, date, shortDate, time, day };
}

/** Turns a server error into words. Our own rules have codes starting with PF. */
export function errorText(t: (key: string) => string, error: unknown): string {
  const e = error as { code?: string; message?: string };
  const code = e.code ?? /^(\w{5}):/.exec(e.message ?? '')?.[1];
  const key = `errors.${code}`;
  const text = code ? t(key) : key;
  if (text !== key) return text;
  if (!navigator.onLine || /fetch/i.test(e.message ?? '')) return t('errors.offline');
  return t('errors.unknown');
}
