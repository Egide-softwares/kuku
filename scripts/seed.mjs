// Fills the local database with the demo farm. Safe to run again: it stops if the farm is there.
import { readFileSync } from 'node:fs';
import { psql, rows } from '../tests/fixture.mjs';

if (rows(`select 1 from auth.users where email = 'owner@farm.test'`).length) {
  console.log('The demo farm is already there.');
} else {
  psql(readFileSync('supabase/seed.sql', 'utf8'), ['--single-transaction']);
  console.log('Seeded the demo farm. Accounts are listed at the top of supabase/seed.sql.');
}
