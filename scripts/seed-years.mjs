// Adds Kuku Hills Farm: two years of daily use, with what went wrong and how it was put right. Local only.
// It needs the demo accounts, so it runs `pnpm seed` first when they are missing. Safe to run again: it stops if the farm is there.
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { psql, rows } from '../tests/fixture.mjs';

if (!rows(`select 1 from auth.users where email = 'owner@farm.test'`).length) execSync('pnpm seed', { stdio: 'inherit' });
if (rows(`select 1 from public.farms where name = 'Kuku Hills Farm'`).length) {
  console.log('Kuku Hills Farm is already there.');
} else {
  console.log('Writing two years of records. This takes about a minute.');
  psql(readFileSync('supabase/demo-two-years.sql', 'utf8'), ['--single-transaction']);
  console.log('Added Kuku Hills Farm. Sign in as owner@farm.test and pick it under My farms. The story is at the top of supabase/demo-two-years.sql.');
}
