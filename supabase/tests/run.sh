#!/usr/bin/env bash
# Builds Berkut's database from scratch on a plain Postgres and runs the RLS
# tests. Used by CI; locally: DATABASE_URL=postgres://... supabase/tests/run.sh
# (the database must be empty and disposable).
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${DATABASE_URL:?set DATABASE_URL to an empty, disposable Postgres database}"

export PGOPTIONS="-c client_min_messages=warning"
run() { psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$1" >/dev/null; }

run supabase/tests/00_supabase_stub.sql
run supabase/schema.sql
for f in supabase/migrations/*.sql; do
  echo "apply $f"
  run "$f"
done
PGOPTIONS='' psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f supabase/tests/01_rls.sql 2>&1 | grep -E 'ok:|ERROR|failed' | sed 's/^psql:[^ ]* //'
test "${PIPESTATUS[0]}" -eq 0
