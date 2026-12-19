/** Calendar dates are 'YYYY-MM-DD' strings in the farm's time zone, never the phone's. */

export function farmDate(at: Date | string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(at));
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** The moment a farm day begins, in UTC and without seconds, to compare with the times in records. */
export function dayStart(date: string, timeZone: string): string {
  const midnight = Date.parse(`${date}T00:00:00Z`);
  const ahead = parseInt(utcShift(timeZone, new Date(midnight)), 10);
  return new Date(midnight - ahead * 60_000).toISOString().slice(0, 16);
}

/** Age counts from the hatch date. */
export function ageOf(hatchDate: string, today: string) {
  const days = Math.max(0, daysBetween(hatchDate, today));
  return { days, weeks: Math.floor(days / 7) };
}

/** The moment a clock on the farm shows this time on this day. */
export function momentOn(date: string, clock: string, timeZone: string): string {
  const asUtc = Date.parse(`${date}T${clock}:00Z`);
  return new Date(asUtc - parseInt(utcShift(timeZone, new Date(asUtc)), 10) * 60_000).toISOString();
}

/** The time on the farm's clock, as "09:30". */
export const clockOf = (at: string, timeZone: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at));

export const isToCome = (at: string) => Date.parse(at) > Date.now();

/** Stands in for the time of something that is written down on a later day, when nobody gave one. */
export const NOON = '12:00';

/** The farm's distance from UTC now, the way SQLite wants it: '+120 minutes'. */
export function utcShift(timeZone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
  const minutes = Math.round(local / 60_000) - Math.floor(now.getTime() / 60_000);
  return `${minutes < 0 ? '-' : '+'}${Math.abs(minutes)} minutes`;
}

/**
 * The months, as YYYY-MM, of a period from `from` to `to` (or today) that fall before the last `phoneDays` days,
 * which every phone holds anyway. The month where those days start is included.
 */
export function olderMonths(from: string, to: string | null, today: string, phoneDays: number): string[] {
  const last = [to ?? today, addDays(today, -phoneDays)].sort()[0]!.slice(0, 7);
  const months: string[] = [];
  let [year, month] = from.slice(0, 7).split('-').map(Number) as [number, number];
  for (let m = `${year}-${String(month).padStart(2, '0')}`; m <= last; m = `${year}-${String(month).padStart(2, '0')}`) {
    months.push(m);
    [year, month] = month === 12 ? [year + 1, 1] : [year, month + 1];
  }
  return months;
}
