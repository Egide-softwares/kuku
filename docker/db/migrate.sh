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
