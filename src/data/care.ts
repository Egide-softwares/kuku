import { useQuery } from '@powersync/react';
import { addDays } from '@/domain/dates';
import { cleaningState, type Cleaned, type CleaningState } from '@/domain/cleaning';
import { useFarm } from './farm';
import { useHouses, type HouseView } from './queries';
import type { CleaningRow, LitterRow, ManureRow, VisitorRow } from './schema';

interface CareRows {
  cleaning_records: CleaningRow;
  manure_records: ManureRow;
  litter_records: LitterRow;
  visitors: VisitorRow;
}
export type CareTable = keyof CareRows;
export type CareView<T extends CareTable> = CareRows[T] & { house: string | null; person: string | null; is_corrected: number };

/** Every record of one kind, newest first, corrected ones included. */
export function useCare<T extends CareTable>(table: T, houseId?: string) {
  const farm = useFarm();
  const visits = table === 'visitors';
  return useQuery<CareView<T>>(
    `SELECT r.*, ${visits ? 'NULL' : 'h.name'} AS house, p.full_name AS person, EXISTS (SELECT 1 FROM ${table} c WHERE c.corrects_id = r.id) AS is_corrected
     FROM ${table} r LEFT JOIN profiles p ON p.id = r.created_by ${visits ? '' : 'LEFT JOIN houses h ON h.id = r.house_id'}
     WHERE r.farm_id = ? AND (? IS NULL OR ${visits ? "IFNULL(r.house_ids, '') LIKE '%' || ? || '%'" : 'r.house_id = ?'})
     ORDER BY r.recorded_at DESC LIMIT 100`,
    [farm.id, houseId ?? null, houseId ?? null],
  );
}

/** Per house: what was cleaned since the last batch left. A house that was never used, or has birds inside, is not in it. */
export function useCleaning(): Map<string, CleaningState> {
  const farm = useFarm();
  const { data: houses } = useHouses();
  const { data } = useQuery<Cleaned>(
    `SELECT house_id, cleaned_on, checklist, cancelled FROM cleaning_records r
     WHERE farm_id = ? AND NOT EXISTS (SELECT 1 FROM cleaning_records c WHERE c.corrects_id = r.id)`, [farm.id]);
  return new Map(houses.flatMap((h) => {
    const state = cleaningState(h, data, farm.today);
    return state ? [[h.id, state] as const] : [];
  }));
}

/** The status to show. "Ready" and "cleaning" follow the checklist, also before it has synced. */
export const statusOf = (house: HouseView, state: CleaningState | undefined) =>
  house.batch_id ? 'occupied' : house.status === 'out_of_use' ? 'out_of_use' : state ? (state.complete ? 'ready' : 'cleaning') : house.status === 'occupied' ? 'empty' : house.status!;

/** Flagged farm care of the last 7 days, per kind. */
export function useCareFlags() {
  const farm = useFarm();
  const tables = ['manure_records', 'litter_records', 'visitors'] as const;
  const { data } = useQuery<{ kind: (typeof tables)[number]; n: number }>(
    tables.map((t) => `SELECT '${t}' AS kind, COUNT(*) AS n FROM ${t} r WHERE farm_id = ?1 AND recorded_at >= ?2
      AND IFNULL(review_flags, '[]') NOT IN ('[]', '{}') AND NOT EXISTS (SELECT 1 FROM ${t} c WHERE c.corrects_id = r.id)`).join(' UNION ALL '),
    [farm.id, `${addDays(farm.today, -6)}T00:00:00Z`]);
  return data.filter((d) => d.n > 0);
}
