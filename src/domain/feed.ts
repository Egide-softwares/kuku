import { ageOf } from './dates';
import { targetAt, type Target } from './health';
import { COUNTED } from './stock';

/**
 * The feed movements on this device. The server books the feed of a daily record as a 'used' row with the same
 * id. Records on this device are counted from the record itself, so one that still waits to sync counts once.
 * `fresh`: recorded here and not uploaded yet.
 */
const MOVES = `
  SELECT id, farm_id, feed_type_id, type, kg, move_date, corrects_id, received_at IS NULL AS fresh FROM feed_movements m
  WHERE ${COUNTED} AND (type <> 'used' OR NOT EXISTS (SELECT 1 FROM daily_checks d WHERE d.id = m.id))
  UNION ALL
  SELECT id, farm_id, feed_type_id, 'used', IFNULL(feed_kg, 0), check_date, corrects_id, received_at IS NULL FROM daily_checks`;

/**
 * Stock and the use of the last 7 full days, for each feed. Stock is the server's balance plus what this device
 * recorded and has not uploaded yet; a correction recorded here takes the record it corrects out again. The
 * phone holds only 30 days of movements, so it never adds up the rest. Mirrors the feed_stock view. Takes the
 * farm's today twice, then the farm.
 */
export const FEED_STOCK_SQL = `
  WITH moves AS MATERIALIZED (${MOVES}),
  counted AS (SELECT * FROM moves m WHERE feed_type_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM moves c WHERE c.corrects_id = m.id)),
  worth AS MATERIALIZED (SELECT id, feed_type_id, corrects_id, fresh, CASE WHEN type IN ('received', 'adjusted_up') THEN kg ELSE -kg END AS kg FROM moves),
  change AS (
    SELECT feed_type_id, kg FROM worth WHERE fresh
    UNION ALL SELECT c.feed_type_id, -c.kg FROM worth r JOIN worth c ON c.id = r.corrects_id WHERE r.fresh)
  SELECT f.*,
    IFNULL(b.available, 0) + IFNULL((SELECT SUM(kg) FROM change c WHERE c.feed_type_id = f.id), 0) AS available,
    u.kg AS used_kg, u.since
  FROM feed_types f LEFT JOIN stock_balances b ON b.id = 'feed:' || f.id LEFT JOIN (
    SELECT feed_type_id, SUM(kg) AS kg, MIN(move_date) AS since FROM counted
    WHERE type = 'used' AND kg > 0 AND move_date >= date(?, '-7 days') AND move_date < ? GROUP BY feed_type_id) u ON u.feed_type_id = f.id
  WHERE f.farm_id = ? ORDER BY CASE f.stage WHEN 'layer' THEN 0 WHEN 'pre_lay' THEN 1 WHEN 'pullet' THEN 2 WHEN 'grower' THEN 3 ELSE 4 END, f.name`;

/** Stock ÷ average daily use. Null when nothing was used. */
export function daysOfFeed(available: number, usedKg: number | null, usedDays: number): number | null {
  return usedKg && usedKg > 0 ? Math.max(0, Math.floor(available / (usedKg / Math.max(1, usedDays)))) : null;
}

/** The day's feed for a house: live birds × the guide's grams ÷ 1000. */
export function feedTarget(targets: Target[], hatchDate: string, day: string, live: number) {
  const age = ageOf(hatchDate, day).days;
  const least = targetAt(targets, 'feed_g_min', age);
  if (least === null || live <= 0) return null;
  const most = targetAt(targets, 'feed_g_max', age) ?? least;
  return { from: Math.round((live * least) / 1000), to: Math.round((live * most) / 1000), least: (live * least) / 1000 };
}

/** Mirrors the low_feed flag in app.check_daily_check(). */
export const isLittleFeed = (kg: number, least: number, lowPct: number) => kg < least * (1 - lowPct / 100);
