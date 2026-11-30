#!/usr/bin/env bash
# Runs the security tests on a throwaway database. Needs a local Postgres 15+.
# Usage: PGHOST=... PGPORT=... PGUSER=postgres ./supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")"
DB=pulse_test_$$
createdb "$DB"
trap 'dropdb --if-exists "$DB"' EXIT
psql -q -X -A -t -v ON_ERROR_STOP=1 -d "$DB" -f mock_supabase.sql -f ../migrations/*.sql -f ../seed.sql -f rls_test.sql 2>&1 | sed -n "s/^psql:[^ ]* NOTICE:  //p; /PASSED/p; /ERROR/p"
