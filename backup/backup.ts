// Saves the farm's records and photos every night, also from a hosted Supabase project, whose own backups
// leave the photos out. `node backup.ts --now` makes one backup and stops.
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { backups, call, database, FOLDER, NAME, need, photoPath, query, run, sha256, type Manifest, type Photo } from './common.ts';

const KEEP = Number(process.env.BACKUP_KEEP ?? 14);
const AT = process.env.BACKUP_AT ?? '02:00';
const ZONE = process.env.BACKUP_TIME_ZONE ?? 'Africa/Kigali';
const DAY = 24 * 3600_000;

/** Reads the saved file back and counts its rows, which also shows that it can be read. */
async function count(file: string) {
  const tables: Record<string, number> = {};
  const reader = spawn('pg_restore', ['--data-only', '-f', '-', file], { stdio: ['ignore', 'pipe', 'inherit'] });
  const done = new Promise<number | null>((resolve, reject) => reader.on('close', resolve).on('error', reject));
  let table = '';
  for await (const line of createInterface({ input: reader.stdout })) {
    if (table) {
      if (line === '\\.') table = '';
      else tables[table]! += 1;
    } else {
      const start = /^COPY (\S+) \(/.exec(line);
      if (start) tables[(table = start[1]!)] = 0;
    }
  }
  if ((await done) !== 0) throw new Error('The saved file cannot be read back');
  return tables;
}

async function savePhotos(known: Photo[]): Promise<Photo[]> {
  const list = JSON.parse(await query(`select coalesce(json_agg(json_build_object('bucket', bucket_id, 'name', name,
    'type', metadata->>'mimetype', 'size', (metadata->>'size')::bigint, 'etag', metadata->>'eTag')), '[]') from storage.objects where metadata is not null`)) as Photo[];
  const before = new Map(known.map((p) => [`${p.bucket}/${p.name}/${p.etag}`, p.sha256]));
  await mkdir(`${FOLDER}/photos`, { recursive: true });
  const saved: Photo[] = [];
  for (const photo of list) {
    const old = before.get(`${photo.bucket}/${photo.name}/${photo.etag}`);
    if (old && (await stat(`${FOLDER}/photos/${old}`).catch(() => null))?.size === photo.size) {
      saved.push({ ...photo, sha256: old });
      continue;
    }
    const answer = await call(`/storage/v1/object/${photoPath(photo)}`);
    if (!answer.ok) throw new Error(`Photo ${photo.name}: ${answer.status}`);
    const bytes = Buffer.from(await answer.arrayBuffer());
    if (bytes.length !== photo.size) throw new Error(`Photo ${photo.name} came through incomplete`);
    const hash = createHash('sha256').update(bytes).digest('hex');
    await writeFile(`${FOLDER}/photos/${hash}.part`, bytes);
    await rename(`${FOLDER}/photos/${hash}.part`, `${FOLDER}/photos/${hash}`);
    saved.push({ ...photo, sha256: hash });
  }
  return saved;
}

async function tidy() {
  // The last one of each day.
  const all = (await backups()).map((b, i, list) => ({ ...b, spare: list[i - 1]?.name.slice(0, 10) === b.name.slice(0, 10) }));
  const keep = all.filter((b) => !b.spare).slice(0, KEEP);
  for (const old of all.filter((b) => !keep.includes(b))) await rm(`${FOLDER}/${old.name}`, { recursive: true });
  const used = new Set(keep.flatMap((b) => b.manifest.photos.map((p) => p.sha256)));
  for (const file of await readdir(`${FOLDER}/photos`)) if (!used.has(file)) await rm(`${FOLDER}/photos/${file}`);
  for (const name of await readdir(FOLDER)) if (name.endsWith('.part') && NAME.test(name.slice(0, -5))) await rm(`${FOLDER}/${name}`, { recursive: true });
}

async function backup() {
  const started = new Date();
  const name = `${started.toISOString().slice(0, 19).replaceAll(':', '')}Z`;
  const work = `${FOLDER}/${name}.part`;
  try {
    // A fresh stack, maybe one that is about to be restored: an empty backup would become the latest, and old ones would be tidied away.
    if ((await query('select (select count(*) from public.farms) + (select count(*) from auth.users)')) === '0') {
      console.log('The database is empty, so there is nothing to back up yet. Existing backups stay as they are.');
      return true;
    }
    await mkdir(work, { recursive: true });
    const version = await query('select max(version) from supabase_migrations.schema_migrations');
    // Records, accounts and second steps. Logins are left out: everyone signs in again after a restore.
    await run('pg_dump', ['--data-only', '--format=custom', '--no-owner', '--no-privileges', '-t', 'public.*', '-t', 'auth.users', '-t', 'auth.identities', '-t', 'auth.mfa_factors', '-f', `${work}/records.dump`], database());
    const tables = await count(`${work}/records.dump`);
    // After the records, so that every photo they mention is there.
    const photos = await savePhotos((await backups())[0]?.manifest.photos ?? []);
    const manifest: Manifest = {
      made_at: started.toISOString(), version, tables, records: Object.values(tables).reduce((a, b) => a + b, 0), photos, sha256: await sha256(`${work}/records.dump`),
    };
    await writeFile(`${work}/manifest.json`, JSON.stringify(manifest, null, 1));
    await rename(work, `${FOLDER}/${name}`);
    await tidy();
    const bytes = (await stat(`${FOLDER}/${name}/records.dump`)).size + photos.reduce((n, p) => n + p.size, 0);
    console.log(`${name}: ${manifest.records} records, ${photos.length} photos, ${Math.round(bytes / 1024)} KB`);
    await report({ p_started: manifest.made_at, p_ok: true, p_bytes: bytes, p_records: manifest.records, p_photos: photos.length, p_error: null });
    return true;
  } catch (error) {
    const text = (error as Error).message.slice(0, 500);
    console.error(`${name} failed: ${text}`);
    await report({ p_started: started.toISOString(), p_ok: false, p_bytes: null, p_records: null, p_photos: null, p_error: text });
    return false;
  }
}

/** The app shows when the last one worked, and tells the owner when there is none for two days. */
async function report(result: object) {
  const answer = await call('/rest/v1/rpc/report_backup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(result) }).catch((e: Error) => e);
  if (answer instanceof Error || !answer.ok) console.error('The app was not told:', answer instanceof Error ? answer.message : `${answer.status} ${await answer.text()}`);
}

process.umask(0o077); // the files hold people's names, phones and password hashes
need('BACKUP_DB_URL');
if (process.argv.includes('--now')) {
  process.exitCode = (await backup()) ? 0 : 1;
} else {
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: ZONE, hour: '2-digit', minute: '2-digit' });
  console.log(`A backup every night at ${AT} (${ZONE}), keeping ${KEEP} days.`);
  let tried = 0;
  for (;;) {
    const last = Date.parse((await backups())[0]?.manifest.made_at ?? '') || 0;
    const now = Date.now();
    // At the set time, or as soon as it runs again after a night switched off. A failed one is tried again after an hour.
    const due = (clock.format(now) === AT && now - last > 3600_000) || now - last > DAY + 600_000;
    if (due && now - tried > 3600_000) {
      tried = now;
      await backup();
    }
    await new Promise((resolve) => setTimeout(resolve, 20_000));
  }
}
