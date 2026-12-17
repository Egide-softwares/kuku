export interface Run {
  run: string;
  password: string;
  id(name: string): string;
  fill(sql: string): string;
  email(user: string): string;
}
export function makeRun(): Run;
export function createFarm(): Run;
export function addYears(run: Run, days?: number): void;
export function psql(sql: string, args?: string[]): string;
export function rows<T = Record<string, unknown>>(sql: string): T[];
export function readAs<T>(userId: string, sql: string): T | null;
