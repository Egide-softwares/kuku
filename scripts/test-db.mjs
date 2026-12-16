// Runs supabase/tests/*.test.sql (pgTAP) in a transaction that is rolled back.
import { readdirSync, readFileSync } from 'node:fs';
import { makeRun, psql } from '../tests/fixture.mjs';

let failed = 0;
for (const file of readdirSync('supabase/tests').filter((f) => f.endsWith('.test.sql'))) {
  const run = makeRun();
  const sql = `begin;
set local client_min_messages = warning;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
${readFileSync('supabase/tests/fixture.sql', 'utf8')}
${readFileSync(`supabase/tests/${file}`, 'utf8')}
rollback;`;
  const out = psql(run.fill(sql), ['-tA']);
  const results = out.split('\n').filter((l) => /^(ok|not ok|#|1\.\.)/.test(l));
  const bad = results.filter((l) => l.startsWith('not ok')).length;
  failed += bad;
  const passed = results.filter((l) => l.startsWith('ok')).length;
  const planned = Number(results.find((l) => l.startsWith('1..'))?.slice(3) ?? 0);
  if (planned !== passed + bad) failed += 1;
  console.log(bad ? results.join('\n') : '', `\n${file}: ${passed} passed, ${bad} failed`);
}
process.exit(failed ? 1 : 0);
