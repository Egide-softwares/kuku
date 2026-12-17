import { useQuery } from '@powersync/react';
import { addDays } from '@/domain/dates';
import { cleaningState, type Cleaned, type CleaningState } from '@/domain/cleaning';
import { useFarm } from './farm';
import { useHouses, type HouseView } from './queries';
import type { CleaningRow, LitterRow, ManureRow, VisitorRow } from './schema';
import { during, flagged, where, type Slice } from './where';

interface CareRows {
  cleaning_records: CleaningRow;
  manure_records: ManureRow;
  litter_records: LitterRow;
  visitors: VisitorRow;
}
export type CareTable = keyof CareRows;
export type CareView<T extends CareTable> = CareRows[T] & { house: string | null; person: string | null; is_corrected: number };

/** Every record of one kind, newest first, corrected ones included. */
export function useCare<T extends CareTable>(table: T, filter: Slice & { houseId?: string; flagged?: boolean }) {
  const farm = useFarm();
  const visits = table === 'visitors';
  const only = where(['r.farm_id = ?', farm.id], ...during('r.recorded_at', filter),
    !!filter.houseId && [visits ? "IFNULL(r.house_ids, '') LIKE '%' || ? || '%'" : 'r.house_id = ?', filter.houseId],
    !!filter.flagged && [`${flagged('r')} AND NOT EXISTS (SELECT 1 FROM ${table} c WHERE c.corrects_id = r.id)`]);
  return useQuery<CareView<T>>(
    `SELECT r.*, ${visits ? 'NULL' : 'h.name'} AS house, p.full_name AS person, EXISTS (SELECT 1 FROM ${table} c WHERE c.corrects_id = r.id) AS is_corrected
     FROM ${table} r LEFT JOIN profiles p ON p.id = r.created_by ${visits ? '' : 'LEFT JOIN houses h ON h.id = r.house_id'}
     WHERE ${only.sql} ORDER BY r.recorded_at DESC LIMIT ?`,
    [...only.args, filter.limit ?? -1],
  );
}

/** The bags and kilograms of manure removed in the last 7 days, whatever the list below them shows. */
export function useManureWeek(houseId?: string) {
  const farm = useFarm();
  const only = where(['r.farm_id = ?', farm.id], ['r.removed_on > ?', addDays(farm.today, -7)], !!houseId && ['r.house_id = ?', houseId],
    ['IFNULL(r.cancelled, 0) = 0 AND NOT EXISTS (SELECT 1 FROM manure_records c WHERE c.corrects_id = r.id)']);
  return useQuery<{ unit: string; n: number }>(`SELECT r.unit, SUM(r.quantity) AS n FROM manure_records r WHERE ${only.sql} GROUP BY r.unit ORDER BY r.unit`, only.args).data.filter((m) => m.n > 0);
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
