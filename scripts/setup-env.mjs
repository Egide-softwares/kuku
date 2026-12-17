// Creates .env for local development with secrets that exist only on this machine. An .env from an earlier
// version keeps everything it has and only gets what is missing.
import { createECDH, createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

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

if (existsSync('.env')) {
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

const env = readFileSync('.env.example', 'utf8').replace(/^([A-Z_]+)=$/gm, (line, key) =>
  key in values ? `${key}=${values[key]}` : line,
);
writeFileSync('.env', env, { mode: 0o600 });
console.log('Wrote .env with fresh local secrets.');
