export const MOVEMENT_TYPES = [
  'placed',
  'transfer',
  'died',
  'culled',
  'removed',
  'adjusted_up',
  'adjusted_down',
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

export interface Movement {
  id: string;
  house_id: string | null;
  to_house_id: string | null;
  type: string | null;
  quantity: number | null;
  corrects_id: string | null;
}

/** A correction replaces the record it points at. Quantity 0 cancels it. */
export function effective<T extends Pick<Movement, 'id' | 'corrects_id'>>(movements: T[]): T[] {
  const corrected = new Set(movements.map((m) => m.corrects_id).filter(Boolean));
  return movements.filter((m) => !corrected.has(m.id));
}

/** What one movement adds to a house, or to the whole batch when no house is given. */
export function delta(m: Omit<Movement, 'id' | 'corrects_id'>, houseId?: string): number {
  const quantity = m.quantity ?? 0;
  if (m.type === 'transfer') {
    if (!houseId) return 0;
    return (m.to_house_id === houseId ? quantity : 0) - (m.house_id === houseId ? quantity : 0);
  }
  if (houseId && m.house_id !== houseId) return 0;
  return m.type === 'placed' || m.type === 'adjusted_up' ? quantity : -quantity;
}

/** placed + transfers in − transfers out − deaths − culls − removals ± adjustments */
export function liveCount(movements: Movement[], houseId?: string): number {
  return effective(movements).reduce((sum, m) => sum + delta(m, houseId), 0);
}

/** The same rule for the device database, matching the house_live_counts view on the server. */
export const LIVE_COUNTS_SQL = `
  SELECT batch_id, house_id, SUM(delta) AS live FROM (
    SELECT batch_id, house_id,
           CASE WHEN type IN ('placed', 'adjusted_up') THEN quantity ELSE -quantity END AS delta
    FROM bird_movements m
    WHERE NOT EXISTS (SELECT 1 FROM bird_movements c WHERE c.corrects_id = m.id)
    UNION ALL
    SELECT batch_id, to_house_id AS house_id, quantity AS delta
    FROM bird_movements m
    WHERE type = 'transfer' AND NOT EXISTS (SELECT 1 FROM bird_movements c WHERE c.corrects_id = m.id)
  ) GROUP BY batch_id, house_id`;
