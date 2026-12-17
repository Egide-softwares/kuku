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

/** Minutes from a clock time today to now, by the farm's clock. Negative when that time is still to come. */
export function minutesSince(clock: string, timeZone: string, now = new Date()): number {
  const text = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
  const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
  return minutes(text) - minutes(clock);
}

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
