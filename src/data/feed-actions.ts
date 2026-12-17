import type { CommonPowerSyncDatabase } from '@powersync/common';
import { insert, update, type Who } from './actions';
import type { FeedMovementRow } from './schema';

type Db = CommonPowerSyncDatabase;

export type FeedInput = { name: string; stage: string; bag_weight_kg: number };
export const saveFeed = (db: Db, who: Who, id: string | undefined, feed: FeedInput) =>
  id ? update(db, 'feed_types', id, feed) : insert(db, 'feed_types', who, feed);

/** `waits` only shows the change as waiting until the server has answered: the server decides. */
export const moveFeed = (db: Db, who: Who, m: {
  feed_type_id: string; type: 'received' | 'wasted' | 'adjusted_up' | 'adjusted_down'; kg: number; bags?: number; expiry_date?: string; reason?: string; waits?: boolean;
}) => {
  const { waits, ...values } = m;
  return insert(db, 'feed_movements', who, { ...values, approval_status: waits ? 'pending' : 'none', move_date: who.today, recorded_at: new Date().toISOString() });
};

export const correctFeed = (db: Db, who: Who, original: FeedMovementRow, change: { kg: number; why: string; waits?: boolean }) =>
  insert(db, 'feed_movements', who, {
    feed_type_id: original.feed_type_id, type: original.type, kg: change.kg, expiry_date: original.expiry_date, reason: original.reason,
    approval_status: change.waits ? 'pending' : 'none', move_date: original.move_date, recorded_at: new Date().toISOString(),
    corrects_id: original.id, correction_reason: change.why,
  });
