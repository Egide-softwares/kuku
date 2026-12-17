import type { CommonPowerSyncDatabase } from '@powersync/common';
import type { SupabaseClient } from '@supabase/supabase-js';

export interface WaitingMark { id: number; since: string }

/** The oldest waiting record, and when this device first saw it waiting. A queue that moves is not stuck. */
export async function oldestWaiting(db: CommonPowerSyncDatabase, before: WaitingMark | null, now = new Date()): Promise<{ waiting: number; mark: WaitingMark | null }> {
  const row = await db.get<{ n: number; id: number | null }>('SELECT COUNT(DISTINCT tx_id) AS n, MIN(id) AS id FROM ps_crud');
  if (!row.n || row.id === null) return { waiting: 0, mark: null };
  return { waiting: row.n, mark: before?.id === row.id ? before : { id: row.id, since: now.toISOString() } };
}

export interface DeviceReport { device: string; label: string; version: string; errors: object[] }
export async function reportDevice(client: SupabaseClient, me: DeviceReport, state: { waiting: number; mark: WaitingMark | null }) {
  const { error } = await client.rpc('report_device', {
    p_device: me.device, p_label: me.label, p_version: me.version, p_waiting: state.waiting, p_waiting_since: state.mark?.since ?? null, p_errors: me.errors,
  });
  return !error;
}
