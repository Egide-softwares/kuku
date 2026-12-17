import { addDays, ageOf } from './dates';

/**
 * The days on which a batch's eggs are held: from the first day of medicine through the end of the withdrawal
 * period. app.egg_held() in the database holds the same rule. `zone.shift` is the farm's distance from UTC.
 */
export const HELD_DAYS_SQL = `
  SELECT batch_id, start_date AS first, egg_withdrawal_end AS last FROM treatments WHERE status <> 'cancelled' AND egg_withdrawal_days > 0
  UNION ALL
  SELECT batch_id, date(given_at, zone.shift), egg_withdrawal_end FROM treatment_doses d, zone
  WHERE birds_treated > 0 AND egg_withdrawal_end > date(given_at, zone.shift)
    AND NOT EXISTS (SELECT 1 FROM treatment_doses c WHERE c.corrects_id = d.id)`;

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
