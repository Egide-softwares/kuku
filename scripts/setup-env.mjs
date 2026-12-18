// Creates .env for local development with secrets that exist only on this machine. An .env from an earlier
// version keeps everything it has and only gets what is missing.
// For a server: node scripts/setup-env.mjs --production https://farm.example.com
// For Dokploy or Coolify: node scripts/setup-env.mjs --platform https://farm.example.com prints the variables to paste.
import { createECDH, createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const platform = process.argv.includes('--platform');
const production = Math.max(process.argv.indexOf('--production'), process.argv.indexOf('--platform'));
const site = production > 0 ? process.argv[production + 1]?.replace(/\/+$/, '') : undefined;
if (production > 0 && !/^https?:\/\/[^/\s]+$/.test(site ?? '')) {
  console.error(`Give the address of the app, for example: ${process.argv[production]} https://farm.example.com`);
  process.exit(1);
}

const b64 = (value) => Buffer.from(value).toString('base64url');
const secret = randomBytes(32).toString('hex');

function apiKey(role) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64(
    JSON.stringify({ role, iss: 'supabase', iat: now, exp: now + 10 * 365 * 24 * 3600 }),
  )}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

// The pair that push messages are signed with.
const push = createECDH('prime256v1');
push.generateKeys();
const pushKeys = {
  VAPID_PRIVATE_KEY: b64(Buffer.concat([Buffer.alloc(32), push.getPrivateKey()]).subarray(-32)),
  VITE_VAPID_PUBLIC_KEY: b64(push.getPublicKey()),
};

if (platform) {
  // Nothing is written: the platform keeps the variables. Ports and Compose settings are its business.
  const anon = apiKey('anon');
  console.log(`# Kuku on ${site}. Fill in the empty mail settings and FARM_OWNERS, then paste this into the platform.
# Keep a copy in a password manager: backups cannot be restored without these secrets.
SITE_URL=${site}
ALLOW_NEW_FARMS=false
FARM_OWNERS=
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASSWORD=
SMTP_FROM=
BACKUP_AT=02:00
BACKUP_TIME_ZONE=Africa/Kigali
BACKUP_KEEP=14
VITE_APP_STAGE=
POSTGRES_PASSWORD=${randomBytes(16).toString('hex')}
JWT_SECRET=${secret}
ANON_KEY=${anon}
SERVICE_ROLE_KEY=${apiKey('service_role')}
VAPID_PRIVATE_KEY=${pushKeys.VAPID_PRIVATE_KEY}
VITE_VAPID_PUBLIC_KEY=${pushKeys.VITE_VAPID_PUBLIC_KEY}`);
  process.exit(0);
}

if (existsSync('.env')) {
  if (site) {
    console.error('.env already exists and was not changed. Its secrets belong to the data on this server.');
    process.exit(1);
  }
  let env = readFileSync('.env', 'utf8');
  if (!/^ALLOW_NEW_FARMS=/m.test(env)) {
    env = `${env.trimEnd()}\n\n# Who may sign up, see .env.example\nALLOW_NEW_FARMS=false\nFARM_OWNERS=\n`;
    writeFileSync('.env', env);
    console.log('Added ALLOW_NEW_FARMS and FARM_OWNERS to .env. New farms are closed until you change them.');
  }
  if (/^VAPID_PRIVATE_KEY=./m.test(env)) {
    console.log('.env already exists, leaving it as it is.');
  } else {
    writeFileSync('.env', `${env.trimEnd()}\n\n# Push messages\n${Object.entries(pushKeys).map(([k, v]) => `${k}=${v}\n`).join('')}`);
    console.log('Added keys for push messages to .env.');
  }
  process.exit(0);
}

const anon = apiKey('anon');
const values = {
  POSTGRES_PASSWORD: randomBytes(16).toString('hex'),
  JWT_SECRET: secret,
  ANON_KEY: anon,
  SERVICE_ROLE_KEY: apiKey('service_role'),
  VITE_SUPABASE_ANON_KEY: anon,
  ...pushKeys,
};

let env = readFileSync('.env.example', 'utf8').replace(/^([A-Z_]+)=$/gm, (line, key) =>
  key in values ? `${key}=${values[key]}` : line,
);
if (site) {
  // The addresses and tools of a development machine go, and what docker-compose.prod.yml asks for comes in.
  env = env.replace(/^# Local development only.*\n/, '').replace(/^COMPOSE_PROJECT_NAME=.*$/m, 'COMPOSE_PROJECT_NAME=kuku\nCOMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml')
    .replace(/^VITE_(SUPABASE_URL|SUPABASE_ANON_KEY|POWERSYNC_URL|DEBUG_TOOLS)=.*\n/gm, '').replace(/^# Shows the local database inspector.*\n/m, '');
  env = `${env.trimEnd()}

# The public address of the app, without a slash at the end
SITE_URL=${site}
# Port on 127.0.0.1 that the nginx of the server passes requests to
WEB_PORT=8080

# Mail server for confirmations and password resets. SMTP_FROM is the sender, and the contact for push services.
SMTP_HOST=
SMTP_PORT=587
SMTP_USER=
SMTP_PASSWORD=
SMTP_FROM=

# Nightly backup into ./backups: when, and how many days to keep
BACKUP_AT=02:00
BACKUP_TIME_ZONE=Africa/Kigali
BACKUP_KEEP=14
`;
}
writeFileSync('.env', env, { mode: 0o600 });
console.log(site ? `Wrote .env for ${site}. Fill in the mail server and FARM_OWNERS.` : 'Wrote .env with fresh local secrets.');
