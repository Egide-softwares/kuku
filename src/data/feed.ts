import { useQuery } from '@powersync/react';
import { daysBetween } from '@/domain/dates';
import { daysOfFeed, FEED_STOCK_SQL } from '@/domain/feed';
import { useFarm } from './farm';
import type { FeedMovementRow, FeedTypeRow } from './schema';
import { during, flagged, notCorrected, where, type Slice } from './where';

export interface FeedView extends FeedTypeRow {
  available: number;
  /** Average of the last 7 full days, or fewer when the feed is newer. */
  perDay: number | null;
  daysLeft: number | null;
}
export function useFeeds() {
  const farm = useFarm();
  const { data, isLoading } = useQuery<FeedTypeRow & { available: number; used_kg: number | null; since: string | null }>(FEED_STOCK_SQL, [farm.today, farm.today, farm.id]);
  return {
    isLoading,
    data: data.map((f): FeedView => {
      const days = f.since ? Math.max(1, daysBetween(f.since, farm.today)) : 1;
      return { ...f, perDay: f.used_kg ? f.used_kg / days : null, daysLeft: daysOfFeed(f.available, f.used_kg, days) };
    }),
  };
}

/** The feeds to choose from, without stock: workers do not hold that. */
export function useFeedTypes() {
  const farm = useFarm();
  return useQuery<FeedTypeRow>('SELECT * FROM feed_types WHERE farm_id = ? ORDER BY name', [farm.id]);
}

/** What this house ate last. */
export function useLastFeed(houseId: string) {
  const { data } = useQuery<{ feed_type_id: string }>(
    'SELECT feed_type_id FROM daily_checks WHERE house_id = ? AND feed_type_id IS NOT NULL ORDER BY check_date DESC, recorded_at DESC LIMIT 1', [houseId]);
  return data[0]?.feed_type_id;
}

export interface FeedMovementView extends FeedMovementRow {
  feed: string;
  house: string | null;
  person: string | null;
  is_corrected: number;
}
export function useFeedMovements(filter: Slice & { feedId?: string; type?: string; flagged?: boolean }) {
  const farm = useFarm();
  const only = where(['m.farm_id = ?', farm.id], ...during('m.recorded_at', filter), !!filter.feedId && ['m.feed_type_id = ?', filter.feedId],
    !!filter.type && ['m.type = ?', filter.type], !!filter.flagged && [`${flagged('m')} AND ${notCorrected('feed_movements')}`]);
  return useQuery<FeedMovementView>(
    `SELECT m.*, f.name AS feed, h.name AS house, p.full_name AS person,
            NOT (${notCorrected('feed_movements')}) AS is_corrected
     FROM feed_movements m JOIN feed_types f ON f.id = m.feed_type_id LEFT JOIN houses h ON h.id = m.house_id LEFT JOIN profiles p ON p.id = m.created_by
     WHERE ${only.sql} ORDER BY m.recorded_at DESC LIMIT ?`,
    [...only.args, filter.limit ?? -1],
  );
}
