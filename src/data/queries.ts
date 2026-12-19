import { useQuery, useStatus } from '@powersync/react';
import { useMemo, useSyncExternalStore } from 'react';
import { addDays, ageOf, dayStart, farmDate, utcShift } from '@/domain/dates';
import { LIVE_COUNTS_SQL } from '@/domain/live-count';
import { useFarm } from './farm';
import { EGG_STORE_SQL } from '@/domain/eggs';
import type { ApprovalRow, AttachmentRow, BatchRow, CheckRow, CollectionRow, EggMovementRow, HouseRow, MovementRow, PlacementRow, RejectionRow, TaskRow } from './schema';
import { useSession } from './session';
import { during, flagged, notCorrected, where, type Slice } from './where';

const EFFECTIVE = 'NOT EXISTS (SELECT 1 FROM bird_movements c WHERE c.corrects_id = m.id)';

/** Corrections replace the record they point at. */
const current = (table: string, alias: string) =>
  `NOT EXISTS (SELECT 1 FROM ${table} c WHERE c.corrects_id = ${alias}.id)`;

export interface HouseView extends HouseRow {
  batch_id: string | null;
  batch_code: string | null;
  batch_status: string | null;
  hatch_date: string | null;
  breed_id: string | null;
  /** Of the breed inside: 'eggs' or 'meat', and the week its first eggs come. */
  purpose: string | null;
  lay_start_week: number | null;
  placement_id: string | null;
  placed_on: string | null;
  /** When the last batch left, and which one. Null with birds inside, or when nobody used the house yet. */
  empty_day: string | null;
  last_batch: string | null;
  live: number;
  /** One for each batch inside. Only an isolation house holds more than one; the house itself shows the first. */
  batches: HouseView[];
}

/** Houses with the batch now inside and its live count, all from the device. */
export function useHouses() {
  const farm = useFarm();
  const { data, ...rest } = useHouseSlots(farm.id);
  return { ...rest, data: useMemo(() => byHouse(data), [data]) };
}

/** An isolation house with several batches: one house, with the birds of all of them. */
function byHouse(slots: HouseView[]): HouseView[] {
  const houses = new Map<string, HouseView>();
  for (const row of slots) {
    const slot = { ...row, batches: [] };
    const house = houses.get(slot.id);
    if (!house) houses.set(slot.id, { ...slot, batches: slot.batch_id ? [slot] : [] });
    else {
      house.batches.push(slot);
      house.live += slot.live;
    }
  }
  return [...houses.values()];
}

/** The batch chosen in a house that holds several, or its only one. */
export const slotOf = (house: HouseView, batchId: string | null) => house.batches.find((b) => b.batch_id === batchId) ?? house.batches[0] ?? house;

function useHouseSlots(farmId: string) {
  // The server's answer is for workers, whose phones hold no past placements. The placements are ahead of it offline.
  const last = (column: string) => `(SELECT ${column} FROM batch_placements x WHERE x.house_id = h.id ORDER BY end_date DESC, start_date DESC LIMIT 1)`;
  return useQuery<HouseView>(
    `SELECT h.*, p.id AS placement_id, p.start_date AS placed_on, b.id AS batch_id, b.code AS batch_code, b.status AS batch_status, b.hatch_date, b.breed_id, br.purpose, br.lay_start_week,
            CASE WHEN p.id IS NULL THEN IFNULL(${last('end_date')}, h.empty_since) END AS empty_day,
            CASE WHEN p.id IS NULL THEN IFNULL(${last('batch_id')}, h.last_batch_id) END AS last_batch,
            IFNULL(l.live, 0) AS live
     FROM houses h
     LEFT JOIN batch_placements p ON p.house_id = h.id AND p.end_date IS NULL
     LEFT JOIN batches b ON b.id = p.batch_id
     LEFT JOIN breeds br ON br.id = b.breed_id
     LEFT JOIN (${LIVE_COUNTS_SQL}) l ON l.house_id = h.id AND l.batch_id = b.id
     WHERE h.farm_id = ? ORDER BY h.name, p.start_date, b.code`,
    [farmId],
  );
}

export interface BatchView extends BatchRow {
  breed: string | null;
  purpose: string | null;
  market_weight_g: number | null;
  live: number;
  placed: number;
  died: number;
  houses: string | null;
}

export function useBatches() {
  const farm = useFarm();
  return useQuery<BatchView>(
    `SELECT b.*, br.name AS breed, br.purpose, br.market_weight_g,
       IFNULL((SELECT SUM(live) FROM (${LIVE_COUNTS_SQL}) l WHERE l.batch_id = b.id), 0) AS live,
       IFNULL((SELECT SUM(quantity) FROM bird_movements m WHERE m.batch_id = b.id AND type = 'placed' AND ${EFFECTIVE}), 0) AS placed,
       IFNULL((SELECT SUM(quantity) FROM bird_movements m WHERE m.batch_id = b.id AND type = 'died' AND ${EFFECTIVE}), 0) AS died,
       (SELECT GROUP_CONCAT(h.name, ', ') FROM batch_placements p JOIN houses h ON h.id = p.house_id
        WHERE p.batch_id = b.id AND p.end_date IS NULL) AS houses
     FROM batches b LEFT JOIN breeds br ON br.id = b.breed_id
     WHERE b.farm_id = ? ORDER BY b.status = 'closed', b.arrival_date DESC`,
    [farm.id],
  );
}

export interface MovementView extends MovementRow {
  house: string | null;
  to_house: string | null;
  batch_code: string | null;
  person: string | null;
  is_corrected: number;
}

/** Every movement, corrected ones included: history always shows both. */
export function useMovements(filter: Slice & { batchId?: string; houseId?: string; type?: string; flagged?: boolean }) {
  const farm = useFarm();
  const only = where(
    ['m.farm_id = ?', farm.id],
    !!filter.batchId && ['m.batch_id = ?', filter.batchId],
    !!filter.houseId && ['(m.house_id = ? OR m.to_house_id = ?)', filter.houseId, filter.houseId],
    !!filter.type && ['m.type = ?', filter.type],
    !!filter.flagged && [`${flagged('m')} AND ${EFFECTIVE}`],
    ...during('m.recorded_at', filter),
  );
  return useQuery<MovementView>(
    `SELECT m.*, h.name AS house, t.name AS to_house, b.code AS batch_code, p.full_name AS person,
            EXISTS (SELECT 1 FROM bird_movements c WHERE c.corrects_id = m.id) AS is_corrected
     FROM bird_movements m
     LEFT JOIN houses h ON h.id = m.house_id LEFT JOIN houses t ON t.id = m.to_house_id
     LEFT JOIN batches b ON b.id = m.batch_id LEFT JOIN profiles p ON p.id = m.created_by
     WHERE ${only.sql} ORDER BY m.recorded_at DESC LIMIT ?`,
    [...only.args, filter.limit ?? 500],
  );
}

/** Deaths per farm day, oldest first, with empty days as zero. */
export function useDailyDeaths(days: number, filter: { houseId?: string; batchId?: string } = {}) {
  const farm = useFarm();
  const from = addDays(farm.today, -(days - 1));
  const only = where(['farm_id = ?', farm.id], ['event_at >= ?', dayStart(from, farm.time_zone)], [`type = 'died' AND ${EFFECTIVE}`],
    !!filter.houseId && ['house_id = ?', filter.houseId], !!filter.batchId && ['batch_id = ?', filter.batchId]);
  const { data } = useQuery<{ event_at: string; quantity: number }>(
    `SELECT event_at, quantity FROM bird_movements m WHERE ${only.sql}`, only.args);
  const totals = new Map<string, number>();
  for (const row of data) {
    const day = farmDate(row.event_at, farm.time_zone);
    totals.set(day, (totals.get(day) ?? 0) + row.quantity);
  }
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(from, i);
    return { date, value: totals.get(date) ?? 0 };
  });
}

export interface CheckView extends CheckRow {
  feed: string | null;
  house: string | null;
  person: string | null;
  died: number;
  culled: number;
}

/** Daily records as they now stand, newest first, with the deaths and culls of the whole day. */
export function useChecks(filter: { houseId?: string; from: string; to?: string | null; limit?: number }) {
  const farm = useFarm();
  const only = where(['d.farm_id = ?', farm.id], ['d.check_date >= ?', filter.from], !!filter.to && ['d.check_date <= ?', filter.to],
    !!filter.houseId && ['d.house_id = ?', filter.houseId], [current('daily_checks', 'd')]);
  const { data, isLoading } = useQuery<CheckView>(
    `SELECT d.*, h.name AS house, p.full_name AS person, f.name AS feed, 0 AS died, 0 AS culled
     FROM daily_checks d LEFT JOIN feed_types f ON f.id = d.feed_type_id LEFT JOIN houses h ON h.id = d.house_id LEFT JOIN profiles p ON p.id = d.created_by
     WHERE ${only.sql} ORDER BY d.check_date DESC, d.recorded_at DESC LIMIT ?`,
    [...only.args, filter.limit ?? -1],
  );
  // Only for the days that are shown.
  const lost = where(['farm_id = ?', farm.id], ['event_at >= ?', dayStart(data.at(-1)?.check_date ?? filter.from, farm.time_zone)],
    ['event_at < ?', dayStart(addDays(data[0]?.check_date ?? filter.from, 1), farm.time_zone)],
    !!filter.houseId && ['house_id = ?', filter.houseId], [`type IN ('died', 'culled') AND ${EFFECTIVE}`]);
  const { data: losses } = useQuery<{ house_id: string; type: string; quantity: number; event_at: string }>(
    `SELECT house_id, type, quantity, event_at FROM bird_movements m WHERE ${lost.sql}`, lost.args);
  const totals = new Map<string, number>();
  for (const l of losses) {
    const key = [l.type, l.house_id, farmDate(l.event_at, farm.time_zone)].join();
    totals.set(key, (totals.get(key) ?? 0) + l.quantity);
  }
  const total = (check: CheckView, type: string) => totals.get([type, check.house_id, check.check_date].join()) ?? 0;
  return { data: data.map((d) => ({ ...d, died: total(d, 'died'), culled: total(d, 'culled') })), isLoading };
}

export interface CollectionView extends CollectionRow {
  house: string | null;
  person: string | null;
  is_corrected: number;
}

/** Every collection since a farm day, corrected ones included. */
export function useCollections(filter: { houseId?: string; from: string; until?: string | null; flagged?: boolean; limit?: number }) {
  const farm = useFarm();
  const only = where(['e.farm_id = ?', farm.id], ...during('e.collected_at', { since: dayStart(filter.from, farm.time_zone), until: filter.until }),
    !!filter.houseId && ['e.house_id = ?', filter.houseId], !!filter.flagged && [`${flagged('e')} AND ${current('egg_collections', 'e')}`]);
  return useQuery<CollectionView>(
    `SELECT e.*, h.name AS house, p.full_name AS person, NOT (${current('egg_collections', 'e')}) AS is_corrected
     FROM egg_collections e LEFT JOIN houses h ON h.id = e.house_id LEFT JOIN profiles p ON p.id = e.created_by
     WHERE ${only.sql} ORDER BY e.collected_at DESC, e.recorded_at DESC LIMIT ?`,
    [...only.args, filter.limit ?? -1],
  );
}

export const eggsIn = (e: Pick<CollectionRow, 'good' | 'broken' | 'dirty'>) => (e.good ?? 0) + (e.broken ?? 0) + (e.dirty ?? 0);

/** Eggs collected per farm day, oldest first: good, broken and dirty together. */
export function useDailyEggs(days: number, houseId?: string) {
  const farm = useFarm();
  const from = addDays(farm.today, -(days - 1));
  const { data } = useCollections({ houseId, from });
  const totals = new Map<string, number>();
  for (const e of data) {
    if (e.is_corrected) continue;
    const day = farmDate(e.collected_at!, farm.time_zone);
    totals.set(day, (totals.get(day) ?? 0) + eggsIn(e));
  }
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(from, i);
    return { date, value: totals.get(date) ?? 0 };
  });
}

export function useEggStore() {
  const farm = useFarm();
  const { data } = useQuery<{ available: number; on_hold: number }>(EGG_STORE_SQL, [utcShift(farm.time_zone), farm.id]);
  return data[0] ?? { available: 0, on_hold: 0 };
}

export interface EggMovementView extends EggMovementRow {
  batch_code: string | null;
  person: string | null;
  is_corrected: number;
}

export function useEggMovements(filter: Slice & { type?: string; flagged?: boolean }) {
  const farm = useFarm();
  const only = where(['m.farm_id = ?', farm.id], ...during('m.recorded_at', filter), !!filter.type && ['m.type = ?', filter.type],
    !!filter.flagged && [`${flagged('m')} AND ${notCorrected('egg_movements')}`]);
  return useQuery<EggMovementView>(
    `SELECT m.*, b.code AS batch_code, p.full_name AS person, NOT (${notCorrected('egg_movements')}) AS is_corrected
     FROM egg_movements m LEFT JOIN batches b ON b.id = m.batch_id LEFT JOIN profiles p ON p.id = m.created_by
     WHERE ${only.sql} ORDER BY m.recorded_at DESC LIMIT ?`,
    [...only.args, filter.limit ?? -1],
  );
}

export interface TaskView extends TaskRow {
  house: string | null;
  person: string | null;
}

/** Open tasks up to a week ahead, and what was finished today. */
export function useTasks() {
  const farm = useFarm();
  const { data, isLoading } = useQuery<TaskView>(
    `SELECT t.*, h.name AS house, p.full_name AS person
     FROM tasks t LEFT JOIN houses h ON h.id = t.house_id LEFT JOIN profiles p ON p.id = t.assigned_to
     WHERE t.farm_id = ? AND ((t.status = 'open' AND t.due_date <= ?)
       OR (t.status = 'done' AND t.done_at >= ?) OR (t.status = 'skipped' AND t.due_date >= ?))
     ORDER BY t.status <> 'open', t.due_date, t.title`,
    [farm.id, addDays(farm.today, 7), `${addDays(farm.today, -1)}T00:00:00Z`, farm.today],
  );
  return { data: data.filter((t) => t.status !== 'done' || farmDate(t.done_at!, farm.time_zone) === farm.today), isLoading };
}

/** Photos stay with the first version of a daily record, however often it was corrected. */
export function usePhotosOf(checkId: string) {
  return useQuery<AttachmentRow>(
    `WITH RECURSIVE chain (id) AS (
       SELECT ? UNION SELECT d.corrects_id FROM daily_checks d JOIN chain ON d.id = chain.id WHERE d.corrects_id IS NOT NULL)
     SELECT * FROM attachments WHERE linked_id IN (SELECT id FROM chain) ORDER BY recorded_at`,
    [checkId],
  );
}

export function useOpenPlacements(batchId: string) {
  return useQuery<PlacementRow & { house: string; capacity: number; live: number }>(
    `SELECT p.*, h.name AS house, h.capacity, IFNULL(l.live, 0) AS live
     FROM batch_placements p JOIN houses h ON h.id = p.house_id
     LEFT JOIN (${LIVE_COUNTS_SQL}) l ON l.house_id = h.id AND l.batch_id = p.batch_id
     WHERE p.batch_id = ? AND p.end_date IS NULL ORDER BY h.name`,
    [batchId],
  );
}

export interface PersonView {
  user_id: string;
  full_name: string | null;
  role_code: string;
}

export function usePeople() {
  const farm = useFarm();
  return useQuery<PersonView>(
    `SELECT m.user_id, m.role_code, p.full_name FROM farm_members m LEFT JOIN profiles p ON p.id = m.user_id
     WHERE m.farm_id = ? AND m.status = 'active'
     ORDER BY CASE m.role_code WHEN 'owner' THEN 0 WHEN 'manager' THEN 1 WHEN 'worker' THEN 2 ELSE 3 END, p.full_name`,
    [farm.id],
  );
}

export function useAssignments() {
  const farm = useFarm();
  return useQuery<{ id: string; user_id: string; house_id: string; house: string | null }>(
    `SELECT a.id, a.user_id, a.house_id, h.name AS house FROM house_assignments a LEFT JOIN houses h ON h.id = a.house_id
     WHERE a.farm_id = ? AND (a.end_date IS NULL OR a.end_date > ?) ORDER BY h.name`,
    [farm.id, farm.today],
  );
}

export type ApprovalView = ApprovalRow & { batch_code: string | null; person: string | null };
/** Requests that wait, and those that were decided, newest first. */
export function useApprovals(filter: Slice & { pending: boolean; status?: string }) {
  const farm = useFarm();
  const only = where(['a.farm_id = ?', farm.id], [filter.pending ? "a.status = 'pending'" : "a.status <> 'pending'"],
    !!filter.status && ['a.status = ?', filter.status], ...during('a.requested_at', filter));
  return useQuery<ApprovalView>(
    `SELECT a.*, b.code AS batch_code, p.full_name AS person FROM approvals a
     LEFT JOIN batches b ON b.id = a.target_id LEFT JOIN profiles p ON p.id = a.requested_by
     WHERE ${only.sql} ORDER BY a.requested_at DESC LIMIT ?`,
    [...only.args, filter.limit ?? -1],
  );
}

/** Batches that ended in the period, in one house or in any. Their daily records are not kept on the device. */
export function useClosedBatches(filter: { houseId?: string; from: string; to: string }) {
  const farm = useFarm();
  const only = where(['p.farm_id = ?', farm.id], ['b.closed_date >= ?', filter.from], ['p.start_date <= ?', filter.to], !!filter.houseId && ['p.house_id = ?', filter.houseId]);
  return useQuery<{ id: string }>(`SELECT DISTINCT b.id FROM batch_placements p JOIN batches b ON b.id = p.batch_id WHERE ${only.sql} ORDER BY b.id`, only.args);
}

export function useRejections() {
  return useQuery<RejectionRow & { person: string | null; only_here: number }>(
    `SELECT r.*, p.full_name AS person, 0 AS only_here FROM sync_rejections r LEFT JOIN profiles p ON p.id = r.user_id
     WHERE r.resolved_at IS NULL
     UNION ALL SELECT r.*, NULL AS person, 1 AS only_here FROM local_rejections r
     ORDER BY rejected_at DESC`,
  );
}

export type SyncState = 'ok' | 'waiting' | 'offline' | 'attention';

function watchNetwork(changed: () => void) {
  window.addEventListener('online', changed);
  window.addEventListener('offline', changed);
  return () => {
    window.removeEventListener('online', changed);
    window.removeEventListener('offline', changed);
  };
}

export function useSync() {
  const status = useStatus();
  const { account, expired } = useSession();
  // The browser notices a lost network at once, the sync connection only when it times out.
  const connected = useSyncExternalStore(watchNetwork, () => navigator.onLine) && status.connected;
  const { data: queue } = useQuery<{ records: number }>('SELECT COUNT(DISTINCT tx_id) AS records FROM ps_crud');
  const { data: rejected } = useRejections();
  const { data: pictures } = useQuery<{ n: number }>(
    `SELECT COUNT(*) AS n FROM attachments WHERE created_by = ? AND upload_status = 'waiting'`, [account.userId]);
  const waiting = queue[0]?.records ?? 0;
  const state: SyncState =
    expired || rejected.length ? 'attention' : waiting ? 'waiting' : connected ? 'ok' : 'offline';
  return { state, waiting, photos: pictures[0]?.n ?? 0, rejected, expired, connected, lastSyncedAt: status.lastSyncedAt };
}

/** What decides whether the birds in a house lay. */
export const layingOf = (house: HouseView, today: string) => ({
  purpose: house.purpose,
  layStartWeek: house.lay_start_week,
  ageWeeks: house.hatch_date ? ageOf(house.hatch_date, today).weeks : 0,
});
