import { useQuery, useStatus } from '@powersync/react';
import { useSyncExternalStore } from 'react';
import { farmDate, addDays } from '@/domain/dates';
import { LIVE_COUNTS_SQL } from '@/domain/live-count';
import { useFarm } from './farm';
import type { ApprovalRow, BatchRow, HouseRow, MovementRow, PlacementRow, RejectionRow } from './schema';
import { useSession } from './session';

const EFFECTIVE = 'NOT EXISTS (SELECT 1 FROM bird_movements c WHERE c.corrects_id = m.id)';

export interface HouseView extends HouseRow {
  batch_id: string | null;
  batch_code: string | null;
  batch_status: string | null;
  hatch_date: string | null;
  placement_id: string | null;
  live: number;
}

/** Houses with the batch now inside and its live count, all from the device. */
export function useHouses() {
  const farm = useFarm();
  return useQuery<HouseView>(
    `SELECT h.*, p.id AS placement_id, b.id AS batch_id, b.code AS batch_code, b.status AS batch_status, b.hatch_date,
            IFNULL(l.live, 0) AS live
     FROM houses h
     LEFT JOIN batch_placements p ON p.house_id = h.id AND p.end_date IS NULL
     LEFT JOIN batches b ON b.id = p.batch_id
     LEFT JOIN (${LIVE_COUNTS_SQL}) l ON l.house_id = h.id AND l.batch_id = b.id
     WHERE h.farm_id = ? ORDER BY h.name`,
    [farm.id],
  );
}

export interface BatchView extends BatchRow {
  breed: string | null;
  live: number;
  placed: number;
  died: number;
  houses: string | null;
}

export function useBatches() {
  const farm = useFarm();
  return useQuery<BatchView>(
    `SELECT b.*, br.name AS breed,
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
export function useMovements(filter: { batchId?: string; houseId?: string; flagged?: boolean; limit?: number }) {
  const farm = useFarm();
  const where = ['m.farm_id = ?'];
  const args: unknown[] = [farm.id];
  if (filter.batchId) {
    where.push('m.batch_id = ?');
    args.push(filter.batchId);
  }
  if (filter.houseId) {
    where.push('(m.house_id = ? OR m.to_house_id = ?)');
    args.push(filter.houseId, filter.houseId);
  }
  if (filter.flagged) {
    where.push(`IFNULL(m.review_flags, '[]') NOT IN ('[]', '{}') AND ${EFFECTIVE} AND m.event_at >= ?`);
    args.push(`${addDays(farm.today, -7)}T00:00:00Z`);
  }
  return useQuery<MovementView>(
    `SELECT m.*, h.name AS house, t.name AS to_house, b.code AS batch_code, p.full_name AS person,
            EXISTS (SELECT 1 FROM bird_movements c WHERE c.corrects_id = m.id) AS is_corrected
     FROM bird_movements m
     LEFT JOIN houses h ON h.id = m.house_id LEFT JOIN houses t ON t.id = m.to_house_id
     LEFT JOIN batches b ON b.id = m.batch_id LEFT JOIN profiles p ON p.id = m.created_by
     WHERE ${where.join(' AND ')} ORDER BY m.recorded_at DESC LIMIT ?`,
    [...args, filter.limit ?? 500],
  );
}

/** Deaths per farm day, oldest first, with empty days as zero. */
export function useDailyDeaths(days: number, filter: { houseId?: string; batchId?: string } = {}) {
  const farm = useFarm();
  const from = addDays(farm.today, -(days - 1));
  const { data } = useQuery<{ event_at: string; quantity: number }>(
    `SELECT event_at, quantity FROM bird_movements m
     WHERE farm_id = ? AND type = 'died' AND ${EFFECTIVE} AND event_at >= ?
       AND (? IS NULL OR house_id = ?) AND (? IS NULL OR batch_id = ?)`,
    [farm.id, `${addDays(from, -1)}T00:00:00Z`, filter.houseId ?? null, filter.houseId ?? null, filter.batchId ?? null, filter.batchId ?? null],
  );
  const totals = new Map<string, number>();
  for (const row of data) {
    const day = farmDate(row.event_at, farm.time_zone);
    totals.set(day, (totals.get(day) ?? 0) + row.quantity);
  }
  return Array.from({ length: days }, (_, i) => {
    const date = addDays(from, i);
    return { date, deaths: totals.get(date) ?? 0 };
  });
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

export function useApprovals() {
  const farm = useFarm();
  return useQuery<ApprovalRow & { batch_code: string | null; person: string | null }>(
    `SELECT a.*, b.code AS batch_code, p.full_name AS person FROM approvals a
     LEFT JOIN batches b ON b.id = a.target_id LEFT JOIN profiles p ON p.id = a.requested_by
     WHERE a.farm_id = ? ORDER BY a.status = 'pending' DESC, a.requested_at DESC`,
    [farm.id],
  );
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
  const { expired } = useSession();
  // The browser notices a lost network at once, the sync connection only when it times out.
  const connected = useSyncExternalStore(watchNetwork, () => navigator.onLine) && status.connected;
  const { data: queue } = useQuery<{ records: number }>('SELECT COUNT(DISTINCT tx_id) AS records FROM ps_crud');
  const { data: rejected } = useRejections();
  const waiting = queue[0]?.records ?? 0;
  const state: SyncState =
    expired || rejected.length ? 'attention' : waiting ? 'waiting' : connected ? 'ok' : 'offline';
  return { state, waiting, rejected, expired, connected, lastSyncedAt: status.lastSyncedAt };
}
