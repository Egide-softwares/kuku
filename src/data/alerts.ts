import type { CommonPowerSyncDatabase } from '@powersync/common';
import { useQuery } from '@powersync/react';
import { readParams, type AlertParams } from '@/domain/alert-text';
import { update } from './actions';
import { useFarm } from './farm';
import type { AlertRuleRow } from './schema';

type Db = CommonPowerSyncDatabase;

export interface AlertItem {
  id: string;
  metric: string;
  params: AlertParams;
  house_id: string | null;
  batch_id: string | null;
  raised_at: string;
  escalated_at: string | null;
  acted_at: string | null;
  acted_name: string | null;
  open: boolean;
  /** Whether this person was told. */
  mine: number;
}

/** Everything the farm was alerted to. Workers hold only the messages sent to them. */
export function useAlerts() {
  const farm = useFarm();
  const all = farm.can('house.all');
  const { data, isLoading } = useQuery<Omit<AlertItem, 'params' | 'open'> & { params: string; resolved_at: string | null }>(
    all
      ? `SELECT a.*, p.full_name AS acted_name, EXISTS (SELECT 1 FROM notifications n WHERE n.alert_id = a.id AND n.user_id = ?1) AS mine FROM alerts a LEFT JOIN profiles p ON p.id = a.acted_by WHERE a.farm_id = ?2 ORDER BY a.raised_at DESC LIMIT 200`
      : `SELECT n.id, n.metric, n.params, n.house_id, NULL AS batch_id, n.created_at AS raised_at, NULL AS escalated_at, NULL AS acted_at, NULL AS acted_name, n.closed_at AS resolved_at, n.user_id = ?1 AS mine
         FROM notifications n WHERE n.farm_id = ?2 AND n.kind <> 'test' ORDER BY n.created_at DESC LIMIT 200`,
    [farm.userId, farm.id],
  );
  // The tasks of the day are news only to the person who has to do them.
  return { isLoading, data: data.filter((a) => a.metric !== 'task_due' || a.mine).map((a): AlertItem => ({ ...a, params: readParams(a.params), open: !a.resolved_at && !a.acted_at })) };
}

/** Messages to me that I have not seen and that still matter. */
export function useUnread() {
  const farm = useFarm();
  const { data } = useQuery<{ id: string }>(
    `SELECT id FROM notifications WHERE farm_id = ? AND user_id = ? AND kind <> 'test' AND read_at IS NULL AND closed_at IS NULL`, [farm.id, farm.userId]);
  return data;
}

export const markRead = (db: Db, ids: string[]) =>
  db.writeTransaction(async (tx) => {
    for (const id of ids) await update(tx, 'notifications', id, { read_at: new Date().toISOString() });
  });

export const takeOn = (db: Db, id: string, userId: string) => update(db, 'alerts', id, { acted_at: new Date().toISOString(), acted_by: userId });

export function useAlertRules() {
  const farm = useFarm();
  return useQuery<AlertRuleRow>('SELECT * FROM alert_rules WHERE farm_id = ?', [farm.id]);
}
export const changeRule = (db: Db, id: string, change: { is_on?: number; threshold?: number; recipients?: string; escalate?: number }) =>
  update(db, 'alert_rules', id, change);
