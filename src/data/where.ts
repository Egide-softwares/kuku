import { COUNTED } from '@/domain/stock';

/** Which part of a list to read. Moments are UTC, see dayStart(). */
export interface Slice {
  since?: string | null;
  until?: string | null;
  limit?: number;
}

/** Builds only the conditions that are used, so that the database can follow an index instead of reading every row. */
export function where(...conditions: ([sql: string, ...args: unknown[]] | false | null | undefined | '')[]) {
  const used = conditions.filter((c) => !!c);
  return { sql: used.map(([sql]) => sql).join(' AND '), args: used.flatMap(([, ...args]) => args) };
}

/** The conditions of a slice on one column. */
export const during = (column: string, { since, until }: Slice) =>
  [since ? [`${column} >= ?`, since] as [string, string] : null, until ? [`${column} < ?`, until] as [string, string] : null] as const;

/** Rows somebody should look at: the server or the phone flagged them, and nobody has marked them as checked. */
export const flagged = (alias: string) =>
  `IFNULL(${alias}.review_flags, '[]') NOT IN ('[]', '{}') AND NOT EXISTS (SELECT 1 FROM record_reviews v WHERE v.record_id = ${alias}.id)`;

/** For stock records: a correction that waits for approval, or was refused, leaves the old one standing. */
export const notCorrected = (table: string, alias = 'm') =>
  `NOT EXISTS (SELECT 1 FROM ${table} c WHERE c.corrects_id = ${alias}.id AND ${COUNTED.replace('approval_status', 'c.approval_status')})`;
