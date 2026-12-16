import { addDays, ageOf } from './dates';

/**
 * Whether eggs of this batch and day are held: from the first day of medicine through the end of the
 * withdrawal period. app.egg_held() in the database holds the same rule. `e` is an egg_collections row and
 * `zone.shift` the farm's distance from UTC.
 */
export const EGGS_HELD_SQL = `(
  EXISTS (SELECT 1 FROM treatments t WHERE t.batch_id = e.batch_id AND t.status <> 'cancelled' AND t.egg_withdrawal_days > 0
            AND date(e.collected_at, zone.shift) BETWEEN t.start_date AND t.egg_withdrawal_end)
  OR EXISTS (SELECT 1 FROM treatment_doses d WHERE d.batch_id = e.batch_id AND d.birds_treated > 0
            AND NOT EXISTS (SELECT 1 FROM treatment_doses c WHERE c.corrects_id = d.id)
            AND d.egg_withdrawal_end > date(d.given_at, zone.shift)
            AND date(e.collected_at, zone.shift) BETWEEN date(d.given_at, zone.shift) AND d.egg_withdrawal_end))`;

/** Last treatment date + withdrawal days. */
export const withdrawalEnd = (lastDay: string, days: number) => addDays(lastDay, days);

export interface Target {
  age_week: number | null;
  feed_g_min: number | null;
  feed_g_max: number | null;
  weight_g_min: number | null;
  weight_g_max: number | null;
  laying_pct: number | null;
}
type Measure = Exclude<keyof Target, 'age_week'>;

/** The breed's value at an age. Between two weeks of the guide it is a straight line, outside them nothing. */
export function targetAt(targets: Target[], measure: Measure, ageDays: number): number | null {
  const known = targets.filter((t) => t[measure] !== null && t.age_week !== null).sort((a, b) => a.age_week! - b.age_week!);
  const week = ageDays / 7;
  const after = known.find((t) => t.age_week! >= week);
  const before = known.filter((t) => t.age_week! <= week).at(-1);
  if (!after || !before) return null;
  if (after === before) return after[measure];
  const share = (week - before.age_week!) / (after.age_week! - before.age_week!);
  return before[measure]! + (after[measure]! - before[measure]!) * share;
}

/** How far a weight lies below the lower target, in percent. Zero when it is on target or above. */
export function belowTarget(grams: number, targets: Target[], hatchDate: string, on: string): number | null {
  const least = targetAt(targets, 'weight_g_min', ageOf(hatchDate, on).days);
  return least ? Math.max(0, (1 - grams / least) * 100) : null;
}
