// Puts a backup into a fresh stack: the same migrations, no farm yet.
//   node restore.ts latest
//   node restore.ts 2026-12-17T000000Z
import { readFile, rm } from 'node:fs/promises';
import { backups, call, FOLDER, photoPath, query, run, sha256 } from './common.ts';

const wanted = process.argv[2];
const all = await backups();
const found = wanted === 'latest' ? all[0] : all.find((b) => b.name === wanted);
if (!found) {
  console.error(`Say which one: latest, or ${all.map((b) => b.name).join(', ') || '(there is no backup)'}`);
  process.exit(1);
}
const { name, manifest } = found;
const file = `${FOLDER}/${name}/records.dump`;

const version = await query('select max(version) from supabase_migrations.schema_migrations');
if (version !== manifest.version) throw new Error(`This database is at version ${version}, the backup at ${manifest.version}. Use the app version of the backup, restore, then update.`);
// Never over somebody's records.
if ((await query('select (select count(*) from public.farms) + (select count(*) from auth.users)')) !== '0') throw new Error('This database is already in use. Restore into a fresh one.');
if ((await sha256(file)) !== manifest.sha256) throw new Error('The file has changed since it was made.');

console.log(`Restoring ${name}: ${manifest.records} records, ${manifest.photos.length} photos`);
// The migrations put roles and permissions in already. The backup brings its own.
const tables = Object.keys(manifest.tables).filter((t) => t.startsWith('public.'));
await query(`truncate ${tables.join(', ')} cascade`);
// Without triggers: the rows were checked when they were first entered, and derived rows are in the backup too.
const script = '/tmp/records.sql';
await run('pg_restore', ['--data-only', '--no-owner', '-f', script, file]);
await run('psql', ['-Xq', '-v', 'ON_ERROR_STOP=1', '--single-transaction', '-c', 'set session_replication_role = replica', '-f', script]);
await rm(script);

const counts = JSON.parse(await query(`select json_object_agg(t, n) from (${Object.keys(manifest.tables).map((t) => `select '${t}' t, (select count(*) from ${t}) n`).join(' union all ')}) x`)) as Record<string, number>;
const wrong = Object.entries(manifest.tables).filter(([t, n]) => counts[t] !== n);
if (wrong.length) throw new Error(`Not everything came back: ${wrong.map(([t, n]) => `${t} ${counts[t]} of ${n}`).join(', ')}`);

for (const photo of manifest.photos) {
  if ((await sha256(`${FOLDER}/photos/${photo.sha256}`)) !== photo.sha256) throw new Error(`Photo ${photo.name} is damaged`);
  const answer = await call(`/storage/v1/object/${photoPath(photo)}`, { method: 'POST', headers: { 'Content-Type': photo.type, 'x-upsert': 'true' }, body: await readFile(`${FOLDER}/photos/${photo.sha256}`) });
  if (!answer.ok) throw new Error(`Photo ${photo.name}: ${answer.status} ${await answer.text()}`);
}
console.log('Everything is back. People sign in again with their own passwords.');
