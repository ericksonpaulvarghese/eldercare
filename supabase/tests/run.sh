#!/usr/bin/env bash
# Builds a throwaway database from the migrations and runs the access-rule tests.
# Needs a local Postgres 15+ and psql. Usage: bash supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/.."
DB="${TEST_DB:-eldercare_test}"
PSQL=(psql -v ON_ERROR_STOP=1 -q -X)
"${PSQL[@]}" -d postgres -c "drop database if exists $DB" -c "create database $DB"
"${PSQL[@]}" -d "$DB" -f tests/supabase_shim.sql
for f in migrations/*.sql; do "${PSQL[@]}" -d "$DB" -f "$f"; done
"${PSQL[@]}" -d "$DB" -f seed.sql
for t in tests/*_test.sql; do
  echo "== $t"
  "${PSQL[@]}" -d "$DB" -f "$t"
done
echo "All database tests passed."
