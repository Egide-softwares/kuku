import type { CommonPowerSyncDatabase } from '@powersync/common';
import { useQuery } from '@powersync/react';
import { readParams, type AlertParams } from '@/domain/alert-text';
import { update } from './actions';
import { useFarm } from './farm';
import type { AlertRuleRow } from './schema';
import { during, where, type Slice } from './where';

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

/** What the farm was alerted to: what still needs somebody, or what is over. Workers hold only the messages sent to them. */
export function useAlerts(filter: Slice & { open: boolean; metric?: string }) {
  const farm = useFarm();
  const all = farm.can('house.all');
  const only = all
    ? where(['a.farm_id = ?', farm.id], [filter.open ? 'a.resolved_at IS NULL AND a.acted_at IS NULL' : '(a.resolved_at IS NOT NULL OR a.acted_at IS NOT NULL)'],
      // The tasks of the day are news only to the person who has to do them.
      ["(a.metric <> 'task_due' OR EXISTS (SELECT 1 FROM notifications n WHERE n.alert_id = a.id AND n.user_id = ?))", farm.userId],
      !!filter.metric && ['a.metric = ?', filter.metric], ...during('a.raised_at', filter))
    : where(['n.farm_id = ?', farm.id], ["n.kind <> 'test'"], [filter.open ? 'n.closed_at IS NULL' : 'n.closed_at IS NOT NULL'],
      ["(n.metric <> 'task_due' OR n.user_id = ?)", farm.userId], !!filter.metric && ['n.metric = ?', filter.metric], ...during('n.created_at', filter));
  const { data, isLoading } = useQuery<Omit<AlertItem, 'params' | 'open'> & { params: string }>(
    all
      ? `SELECT a.*, p.full_name AS acted_name, EXISTS (SELECT 1 FROM notifications n WHERE n.alert_id = a.id AND n.user_id = ?) AS mine
         FROM alerts a LEFT JOIN profiles p ON p.id = a.acted_by WHERE ${only.sql} ORDER BY a.raised_at DESC LIMIT ?`
      : `SELECT n.id, n.metric, n.params, n.house_id, NULL AS batch_id, n.created_at AS raised_at, NULL AS escalated_at, NULL AS acted_at, NULL AS acted_name, n.user_id = ? AS mine
         FROM notifications n WHERE ${only.sql} ORDER BY n.created_at DESC LIMIT ?`,
    [farm.userId, ...only.args, filter.limit ?? -1],
  );
  return { isLoading, data: data.map((a): AlertItem => ({ ...a, params: readParams(a.params), open: filter.open })) };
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
