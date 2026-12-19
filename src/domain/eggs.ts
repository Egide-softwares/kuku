import { HELD_DAYS_SQL } from './health';
import { COUNTED } from './stock';

export const TRAY = 30;

export const toTrays = (eggs: number) => ({ trays: Math.trunc(eggs / TRAY), single: eggs % TRAY });

/** Eggs of any kind that day for every 100 live hens. */
export const layingPercent = (eggs: number, hens: number) => (hens > 0 ? (eggs / hens) * 100 : null);

export const brokenPercent = (broken: number, all: number) => (all > 0 ? (broken / all) * 100 : null);

/**
 * What is in the egg store: the server's balance, plus what this device recorded and has not uploaded yet
 * (no received_at). The server adds one 'in' row per collection, with the same id, so a collection counts from
 * the collection itself until that row arrives. A correction recorded here takes the record it corrects out
 * again. Eggs the server counted are held or freed as the treatments on this device say, so a treatment
 * recorded or cancelled here acts at once. The phone holds only the last 30 days of movements; the balance
 * covers the rest. Mirrors the egg_store view on the server. Takes the farm's distance from UTC (utcShift) and
 * the farm.
 */
export const EGG_STORE_SQL = `
  WITH zone AS (SELECT ? AS shift, ? AS farm),
  held AS MATERIALIZED (${HELD_DAYS_SQL}),
  rows AS MATERIALIZED (
    SELECT m.id, type, quantity, IFNULL(hold_status, CASE WHEN type = 'discarded' THEN 'on_hold' ELSE 'free' END) AS hold_status,
           corrects_id, received_at IS NULL AS fresh
    FROM egg_movements m, zone WHERE m.farm_id = zone.farm AND ${COUNTED}
    UNION ALL
    SELECT e.id, 'in', e.good + e.dirty,
           CASE WHEN EXISTS (SELECT 1 FROM held h WHERE h.batch_id = e.batch_id AND date(e.collected_at, zone.shift) BETWEEN h.first AND h.last) THEN 'on_hold' ELSE 'free' END,
           e.corrects_id, e.received_at IS NULL
    FROM egg_collections e, zone WHERE e.farm_id = zone.farm AND NOT EXISTS (SELECT 1 FROM egg_movements m WHERE m.id = e.id)
  ),
  worth AS MATERIALIZED (
    SELECT id, corrects_id, fresh,
           CASE WHEN hold_status <> 'free' THEN 0 WHEN type IN ('in', 'adjusted_up') THEN quantity ELSE -quantity END AS free,
           CASE WHEN hold_status = 'free' THEN 0 WHEN type = 'in' THEN quantity ELSE -quantity END AS hold
    FROM rows
  ),
  change AS (
    SELECT free, hold FROM worth WHERE fresh
    UNION ALL
    SELECT -c.free, -c.hold FROM worth r JOIN worth c ON c.id = r.corrects_id WHERE r.fresh
    UNION ALL
    -- Eggs the server counted, held or not as the treatments on this device say now.
    SELECT CASE WHEN held THEN -quantity ELSE quantity END, CASE WHEN held THEN quantity ELSE -quantity END FROM (
      SELECT m.quantity, m.hold_status,
             EXISTS (SELECT 1 FROM held h WHERE h.batch_id = e.batch_id AND date(e.collected_at, zone.shift) BETWEEN h.first AND h.last) AS held
      FROM egg_movements m JOIN egg_collections e ON e.id = m.id, zone
      WHERE m.farm_id = zone.farm AND m.type = 'in' AND m.received_at IS NOT NULL AND ${COUNTED}
        AND NOT EXISTS (SELECT 1 FROM rows c WHERE c.corrects_id = m.id))
    WHERE held <> (hold_status = 'on_hold')
  )
  SELECT IFNULL(b.available, 0) + IFNULL((SELECT SUM(free) FROM change), 0) AS available,
         IFNULL(b.on_hold, 0) + IFNULL((SELECT SUM(hold) FROM change), 0) AS on_hold
  FROM zone LEFT JOIN stock_balances b ON b.id = 'eggs:' || zone.farm`;
