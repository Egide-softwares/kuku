import type { FarmSettings } from './settings';

/** A change that waits for the owner, or was refused, does not count. The stock views on the server hold the same rule. */
export const COUNTED = `IFNULL(approval_status, 'none') IN ('none', 'approved')`;

export const isCounted = (status: string | null) => status !== 'pending' && status !== 'rejected';

/**
 * Whether a change by someone who is not the owner waits for approval. Mirrors app.needs_approval(), so the
 * person sees it before saving. `fixed` is the farm's fixed limit, or null when only the percentage counts.
 */
export function needsApproval(change: number, have: number, fixed: number | null, settings: FarmSettings, always = false): boolean {
  const limit = Math.min((Math.max(have, 0) * settings.stock_adjust_pct) / 100, fixed ?? Infinity);
  return change > 0 && (always || change > limit);
}
