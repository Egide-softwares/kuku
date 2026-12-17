// The restore test: makes a backup, builds a second, empty backend beside the first, restores into it and
// compares. Only that second backend is removed at the end.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const PROJECT = 'kukurestore';
const ENV = '.env.restore.local';
const env = readFileSync('.env', 'utf8');
const value = (key) => new RegExp(`^${key}=(.*)$`, 'm').exec(env)?.[1] ?? '';
const ports = { API_PORT: 56321, DB_PORT: 56322, MAIL_PORT: 56324, POWERSYNC_PORT: 56325 };
const api = { old: value('VITE_SUPABASE_URL'), new: `http://localhost:${ports.API_PORT}` };

function docker(args, { input, quiet = false } = {}) {
  const result = spawnSync('docker', ['compose', ...args], { input, encoding: 'utf8', maxBuffer: 1e8, stdio: ['pipe', 'pipe', quiet ? 'pipe' : 'inherit'] });
  if (result.status !== 0) throw new Error(`docker compose ${args.join(' ')}\n${result.stderr ?? ''}${result.stdout}`);
  return result.stdout;
}
const second = (...args) => ['-p', PROJECT, '--env-file', ENV, ...args];
const sql = (which, text) => docker([...(which === 'new' ? second() : []), 'exec', '-T', 'db', 'psql', '-U', 'postgres', '-XqAt', '-v', 'ON_ERROR_STOP=1'], { input: text, quiet: true }).trim();

let failed = 0;
const check = (what, ok, detail = '') => {
  console.log(`${ok ? '✓' : '✗'} ${what}${!ok && detail ? `: ${detail}` : ''}`);
  if (!ok) failed += 1;
};

/** What the owner of each farm sees: the report of the last 30 days. */
const reports = (which) => JSON.parse(sql(which, `
  create temp table seen (farm uuid, report text);
  do $$ declare m record; v_today date; begin
    for m in select distinct on (x.farm_id) x.farm_id, x.user_id from public.farm_members x where x.role_code = 'owner' and x.status = 'active' and not x.two_step order by x.farm_id, x.user_id loop
      perform set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true);
      select (now() at time zone time_zone)::date into v_today from public.farms where id = m.farm_id;
      insert into seen values (m.farm_id, md5(public.farm_report(m.farm_id, v_today - 30, v_today)::text));
    end loop; end $$;
  select json_object_agg(farm, report) from seen;`));

try {
  console.log('Making a backup');
  console.log(docker(['run', '--rm', '-T', 'backup', 'node', 'backup.ts', '--now'], { quiet: true }).trim());
  const name = readdirSync('backups').filter((n) => /Z$/.test(n)).sort().at(-1);
  const manifest = JSON.parse(readFileSync(`backups/${name}/manifest.json`, 'utf8'));
  const before = reports('old');

  console.log('Starting an empty backend beside this one');
  const lines = { COMPOSE_PROJECT_NAME: PROJECT, ...ports };
  writeFileSync(ENV, env.replace(/^([A-Z_]+)=.*$/gm, (line, key) => (key in lines ? `${key}=${lines[key]}` : line)), { mode: 0o600 });
  docker(second('up', '-d', '--wait', 'db', 'auth', 'storage', 'mail'), { quiet: true });
  docker(second('up', 'migrate'), { quiet: true });
  docker(second('up', '-d', 'rest', 'gateway'), { quiet: true });

  const start = Date.now();
  console.log(docker(second('run', '--build', '--rm', '-T', 'backup', 'node', 'restore.ts', name), { quiet: true }).trim());
  check(`restored in ${Math.round((Date.now() - start) / 1000)} seconds`, true);

  const counts = JSON.parse(sql('new', `select json_object_agg(t, n) from (${Object.keys(manifest.tables).map((t) => `select '${t}' t, (select count(*) from ${t}) n`).join(' union all ')}) x;`));
  const differ = Object.entries(manifest.tables).filter(([t, n]) => counts[t] !== n).map(([t]) => t);
  check(`all ${manifest.records} records in ${Object.keys(manifest.tables).length} tables are back`, !differ.length, differ.join(', '));
  const after = reports('new');
  const changed = Object.keys(before).filter((farm) => after[farm] !== before[farm]);
  check(`every farm's report for the last 30 days is the same (${Object.keys(after).length} farms)`, !changed.length, `${changed.length} differ, such as ${changed[0]}`);

  // The fixed account of the demo farm, see supabase/seed.sql.
  const headers = { apikey: value('ANON_KEY'), 'Content-Type': 'application/json' };
  const login = await fetch(`${api.new}/auth/v1/token?grant_type=password`, { method: 'POST', headers, body: JSON.stringify({ email: 'owner@farm.test', password: /password: (\S+)/.exec(readFileSync('supabase/seed.sql', 'utf8'))[1] }) });
  const session = await login.json();
  check('the owner signs in with the same password', login.ok, JSON.stringify(session));
  const farms = await (await fetch(`${api.new}/rest/v1/farms?select=name`, { headers: { ...headers, Authorization: `Bearer ${session.access_token}` } })).json();
  check('the owner sees only the own farm', farms.length === 1, JSON.stringify(farms));

  let same = 0;
  for (const photo of manifest.photos) {
    const answer = await fetch(`${api.new}/storage/v1/object/${photo.bucket}/${photo.name}`, { headers: { Authorization: `Bearer ${value('SERVICE_ROLE_KEY')}` } });
    if (answer.ok && createHash('sha256').update(Buffer.from(await answer.arrayBuffer())).digest('hex') === photo.sha256) same += 1;
  }
  check(`${same} of ${manifest.photos.length} photos are back, byte for byte`, same === manifest.photos.length);

  // Work goes on after a restore: new records get new numbers, and the rules still apply.
  const added = sql('new', `begin; insert into public.audit_log (farm_id, action, table_name) select id, 'insert', 'farms' from public.farms limit 1 returning 'added'; rollback;`);
  check('new records can be added', added.includes('added'));
  const again = spawnSync('docker', ['compose', ...second('run', '--rm', '-T', 'backup', 'node', 'restore.ts', name)], { encoding: 'utf8' });
  check('a second restore over it is refused', again.status !== 0 && again.stderr.includes('already in use'));
} catch (error) {
  console.error(error.message);
  failed += 1;
} finally {
  if (process.argv.includes('--keep')) process.exit(1);
  console.log('Removing the second backend');
  try { docker(second('down', '-v', '--rmi', 'local'), { quiet: true }); } finally { rmSync(ENV, { force: true }); }
}
console.log(failed ? `${failed} failed` : 'The backup can be restored.');
process.exit(failed ? 1 : 0);
