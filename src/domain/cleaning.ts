import { daysBetween } from './dates';

/** The steps between two batches: a guess, and the same list as app.cleaning_steps() in the database. */
export const CLEANING_STEPS = ['litter_out', 'washed', 'water_lines', 'repaired', 'disinfected', 'dried'];
/** Guess: how long a house usually stands empty between batches. Shorter only shows a warning. */
export const DOWNTIME_DAYS = 14;

export interface Cleaned {
  house_id: string | null;
  cleaned_on: string | null;
  checklist: string | null;
  cancelled: number | null;
}
export interface CleaningState {
  done: string[];
  complete: boolean;
  daysEmpty: number;
}

export function readList(json: string | null | undefined): string[] {
  try {
    const list: unknown = JSON.parse(json || '[]');
    return Array.isArray(list) ? (list as string[]) : [];
  } catch {
    return [];
  }
}

/**
 * Where a house stands since its last batch left. Null when birds are inside, or when nobody used it yet.
 * Mirrors app.cleaning_done(). Pass only records that were not corrected.
 */
export function cleaningState(house: { id: string; empty_day: string | null }, records: Cleaned[], today: string): CleaningState | null {
  const since = house.empty_day;
  if (!since) return null;
  const steps = new Set(records.filter((r) => r.house_id === house.id && !r.cancelled && r.cleaned_on! >= since).flatMap((r) => readList(r.checklist)));
  const done = CLEANING_STEPS.filter((s) => steps.has(s));
  return { done, complete: done.length === CLEANING_STEPS.length, daysEmpty: Math.max(0, daysBetween(since, today)) };
}

/** Whether a batch must wait outside. The batch that was inside last may come back. Mirrors app.needs_cleaning(). */
export const mustClean = (state: CleaningState | null | undefined, lastBatch: string | null, batch?: string) =>
  !!state && !state.complete && (!batch || lastBatch !== batch);
