// Fills supabase/tests/fixture.sql with UUIDs and runs SQL inside the local database container.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

export function makeRun() {
  const run = randomBytes(4).toString('hex');
  const id = (name) => {
    const h = createHash('sha256').update(`${run}:${name}`).digest('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
  };
  const password = `test-${run}`;
  const fill = (sql) =>
    sql.replace(/\{\{(\w+)\}\}/g, (_, name) =>
      name === 'RUN' ? run : name === 'PASSWORD' ? password : id(name),
    );
  return { run, id, password, fill, email: (user) => `${user.toLowerCase()}-${run}@example.test` };
}

/** In the farm's time zone, so that current_date is the farm's day also between midnight and 2 am. */
export function psql(sql, args = []) {
  const result = spawnSync(
    'docker',
    ['compose', 'exec', '-T', '-e', 'PGTZ=Africa/Kigali', 'db', 'psql', '-U', 'postgres', '-X', '-q', '-v', 'ON_ERROR_STOP=1', ...args],
    { input: sql, encoding: 'utf8', maxBuffer: 1e8 },
  );
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || String(result.error));
  return result.stdout;
}

export function rows(sql) {
  const out = psql(`select coalesce(json_agg(t), '[]') from (${sql}) t;`, ['-tA']);
  return JSON.parse(out);
}

export function createFarm() {
  const run = makeRun();
  psql(run.fill(readFileSync('supabase/tests/fixture.sql', 'utf8')), ['--single-transaction']);
  return run;
}

/** Gives the test farm years of records, as if the app had been in use for long. */
export function addYears(run, days = 1100) {
  psql(run.fill(readFileSync('supabase/tests/years.sql', 'utf8').replaceAll('{{DAYS}}', String(days))), ['--single-transaction']);
}

/** Reads one JSON value as a given user, with RLS in force. */
export function readAs(userId, sql) {
  const claims = JSON.stringify({ sub: userId, role: 'authenticated' });
  const out = psql(
    `begin; set local role authenticated;
     set local request.jwt.claims to '${claims}';
     select to_json(x) from (${sql}) as q (x); rollback;`,
    ['-tA'],
  );
  return JSON.parse(out.trim() || 'null');
}
