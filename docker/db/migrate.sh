#!/usr/bin/env bash
# Applies each file in /migrations once, in name order. Uses the same history table as the Supabase
# CLI, so these files can also be pushed to a hosted project with `supabase db push`.
set -euo pipefail

run() { psql -v ON_ERROR_STOP=1 -qX "$@"; }

run <<'SQL'
set client_min_messages = warning;
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (
  version text primary key, statements text[], name text
);
SQL

for file in /migrations/*.sql; do
  base=$(basename "$file" .sql)
  version=${base%%_*}
  if [ "$(run -tAc "select 1 from supabase_migrations.schema_migrations where version = '$version'")" = "1" ]; then
    continue
  fi
  echo "Applying $base"
  run --single-transaction -f "$file" \
    -c "insert into supabase_migrations.schema_migrations (version, name) values ('$version', '${base#*_}')"
done
echo "Migrations are up to date."

# Who may sign up, from .env.
run -v allow="$ALLOW_NEW_FARMS" -v owners="$FARM_OWNERS" <<'SQL'
select app.set_sign_up(:'allow', :'owners') \g /dev/null
SQL
run -tAc "select case when allow_new_farms then 'Sign-up: open. Anybody may create a farm.'
  when farm_owners = '{}' and not exists (select 1 from public.farms) then 'Sign-up: closed, and nobody can create the first farm yet. Put your email in FARM_OWNERS in .env.'
  else 'Sign-up: by invitation, plus ' || cardinality(farm_owners) || ' address(es) in FARM_OWNERS.' end from app.sign_up"
