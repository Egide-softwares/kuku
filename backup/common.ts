import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { promisify } from 'node:util';

export const FOLDER = process.env.BACKUP_FOLDER ?? '/backups';
export const NAME = /^\d{4}-\d\d-\d\dT\d{6}Z$/;

export interface Photo { bucket: string; name: string; type: string; size: number; etag: string; sha256: string }
export interface Manifest {
  made_at: string;
  /** The newest migration. A restore needs a database at exactly this point. */
  version: string;
  /** Rows in each table, counted in the saved file itself. */
  tables: Record<string, number>;
  records: number;
  photos: Photo[];
  sha256: string;
}

export const need = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is missing`);
  return value;
};
const exec = promisify(execFile);
// The password goes in through the environment: arguments can be seen by other programs on the machine.
export function database() {
  const url = new URL(need('BACKUP_DB_URL'));
  return {
    ...process.env, PGHOST: url.hostname, PGPORT: url.port || '5432', PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: url.pathname.slice(1) || 'postgres', ...(url.searchParams.get('sslmode') && { PGSSLMODE: url.searchParams.get('sslmode')! }),
  };
}
export async function run(program: string, args: string[], env: NodeJS.ProcessEnv = database()) {
  return (await exec(program, args, { env, maxBuffer: 256 * 1024 * 1024 })).stdout;
}
export const query = async (sql: string) => (await run('psql', ['-XAt', '-v', 'ON_ERROR_STOP=1', '-c', sql])).trim();

const key = () => need('SUPABASE_SERVICE_KEY');
export const call = (path: string, init: RequestInit = {}) =>
  fetch(`${need('SUPABASE_URL')}${path}`, { ...init, headers: { apikey: key(), Authorization: `Bearer ${key()}`, ...init.headers }, signal: AbortSignal.timeout(60_000) });
export const photoPath = (p: { bucket: string; name: string }) => `${p.bucket}/${p.name.split('/').map(encodeURIComponent).join('/')}`;

export async function sha256(file: string) {
  const hash = createHash('sha256');
  for await (const part of createReadStream(file)) hash.update(part as Buffer);
  return hash.digest('hex');
}

/** Finished backups, the newest first. One that broke off has no manifest. */
export async function backups() {
  const found: { name: string; manifest: Manifest }[] = [];
  for (const name of (await readdir(FOLDER)).filter((n) => NAME.test(n)).sort().reverse()) {
    const text = await readFile(`${FOLDER}/${name}/manifest.json`, 'utf8').catch(() => null);
    if (text) found.push({ name, manifest: JSON.parse(text) as Manifest });
  }
  return found;
}
