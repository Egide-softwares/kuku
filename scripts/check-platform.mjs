// Checks that docker-compose.platform.yml runs the same services, versions and settings as docker-compose.yml
// with docker-compose.prod.yml. Needs Docker. Run it with `pnpm check:platform` after changing any of them.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const keys = [...new Set(['docker-compose.yml', 'docker-compose.prod.yml', 'docker-compose.platform.yml', '.env.example']
  .flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/\$\{([A-Z_]+)|^([A-Z_]+)=/gm)].map((m) => m[1] ?? m[2])))].filter((k) => !k.startsWith('COMPOSE_'));
const dir = mkdtempSync(join(tmpdir(), 'kuku-'));
const envFile = join(dir, 'env');
writeFileSync(envFile, keys.map((k) => `${k}=${k === 'SITE_URL' ? 'https://farm.example.com' : k.endsWith('_PORT') ? 5000 : `x${k}`}`).join('\n'));
const config = (...files) => JSON.parse(execFileSync('docker',
  ['compose', '--env-file', envFile, ...files.flatMap((f) => ['-f', f]), 'config', '--format', 'json'],
  { encoding: 'utf8', env: { ...process.env, COMPOSE_FILE: '', COMPOSE_PROFILES: '' } })).services;
const server = config('docker-compose.yml', 'docker-compose.prod.yml');
const platform = config('docker-compose.platform.yml');
rmSync(dir, { recursive: true });

// The base image of each target in docker/platform/Dockerfile.
const targets = Object.fromEntries([...readFileSync('docker/platform/Dockerfile', 'utf8').matchAll(/^FROM (\S+) AS (\S+)/gm)].map((m) => [m[2], m[1]]));
const problems = [];
const same = (name, what, a, b) => {
  if (JSON.stringify(a ?? null) === JSON.stringify(b ?? null)) return;
  if (a && b && typeof a === 'object' && !Array.isArray(a)) {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) same(name, `${what} ${k}`, a[k], b[k]);
  } else problems.push(`${name}: ${what} differs. Server: ${JSON.stringify(a)}, platform: ${JSON.stringify(b)}`);
};
const named = (s) => (s.volumes ?? []).filter((v) => v.type === 'volume').map((v) => `${v.source}:${v.target}`);
const sorted = (o) => (o ? Object.fromEntries(Object.entries(o).sort()) : o);

for (const name of new Set([...Object.keys(server), ...Object.keys(platform)])) {
  const a = server[name], b = platform[name];
  if (name === 'mail') continue; // development only
  if (!a || !b) { problems.push(`${name}: only in ${a ? 'the server files' : 'docker-compose.platform.yml'}`); continue; }
  same(name, 'image', a.image ?? a.build?.dockerfile, b.build?.target ? targets[b.build.target] : b.image ?? b.build?.dockerfile);
  for (const key of ['command', 'entrypoint', 'restart', 'healthcheck', 'logging']) same(name, key, a[key], b[key]);
  same(name, 'environment', sorted(a.environment), sorted(b.environment));
  same(name, 'build args', sorted(a.build?.args), sorted(b.build?.args));
  same(name, 'depends_on', sorted(a.depends_on), sorted(b.depends_on));
  same(name, 'volumes', named(a), named(b).filter((v) => !v.startsWith('backups:')));
}
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`docker-compose.platform.yml matches the server setup: ${Object.keys(platform).length} services.`);
