// Creates .env for local development with secrets that exist only on this machine.
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

if (existsSync('.env')) {
  console.log('.env already exists, leaving it as it is.');
  process.exit(0);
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

const anon = apiKey('anon');
const values = {
  POSTGRES_PASSWORD: randomBytes(16).toString('hex'),
  JWT_SECRET: secret,
  ANON_KEY: anon,
  SERVICE_ROLE_KEY: apiKey('service_role'),
  VITE_SUPABASE_ANON_KEY: anon,
};

const env = readFileSync('.env.example', 'utf8').replace(/^([A-Z_]+)=$/gm, (line, key) =>
  key in values ? `${key}=${values[key]}` : line,
);
writeFileSync('.env', env, { mode: 0o600 });
console.log('Wrote .env with fresh local secrets.');
