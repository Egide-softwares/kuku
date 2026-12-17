import { HELD_DAYS_SQL } from './health';
import { COUNTED } from './stock';

export const TRAY = 30;

export const toTrays = (eggs: number) => ({ trays: Math.trunc(eggs / TRAY), single: eggs % TRAY });

/** Eggs of any kind that day for every 100 live hens. */
export const layingPercent = (eggs: number, hens: number) => (hens > 0 ? (eggs / hens) * 100 : null);

export const brokenPercent = (broken: number, all: number) => (all > 0 ? (broken / all) * 100 : null);

/**
 * What is in the egg store. The server adds one 'in' row per collection, with the same id. Collections on this
 * device are counted from the collection itself, so eggs that are still waiting to sync count once, and eggs
 * held because of a treatment recorded here a minute ago are held at once. The egg_store view on the server
 * holds the same rule. Takes the farm's distance from UTC (utcShift) and the farm.
 */
export const EGG_STORE_SQL = `
  WITH zone AS (SELECT ? AS shift),
  held AS MATERIALIZED (${HELD_DAYS_SQL}),
  moves AS MATERIALIZED (
    SELECT id, farm_id, type, quantity, IFNULL(hold_status, CASE WHEN type = 'discarded' THEN 'on_hold' ELSE 'free' END) AS hold_status, corrects_id
    FROM egg_movements m WHERE ${COUNTED} AND (type <> 'in' OR NOT EXISTS (SELECT 1 FROM egg_collections c WHERE c.id = m.id))
    UNION ALL
    SELECT e.id, e.farm_id, 'in', e.good + e.dirty, CASE WHEN EXISTS (SELECT 1 FROM held h WHERE h.batch_id = e.batch_id AND date(e.collected_at, zone.shift) BETWEEN h.first AND h.last) THEN 'on_hold' ELSE 'free' END, e.corrects_id
    FROM egg_collections e, zone
  )
  SELECT IFNULL(SUM(CASE WHEN hold_status <> 'free' THEN 0
                         WHEN type IN ('in', 'adjusted_up') THEN quantity ELSE -quantity END), 0) AS available,
         IFNULL(SUM(CASE WHEN hold_status = 'free' THEN 0 WHEN type = 'in' THEN quantity ELSE -quantity END), 0) AS on_hold
  FROM moves m WHERE farm_id = ? AND NOT EXISTS (SELECT 1 FROM moves c WHERE c.corrects_id = m.id)`;
