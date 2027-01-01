#!/usr/bin/env bash
# Apply migrations to a local Postgres and run the security verify script.
# Used by CI. Does not talk to the hosted Supabase project.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PSQL=(psql -v ON_ERROR_STOP=1 -q)

if [[ -z "${PGDATABASE:-}" ]]; then
  export PGDATABASE=pulse
fi

echo "bootstrapping ${PGDATABASE}"
"${PSQL[@]}" -f "$ROOT/supabase/ci/local-bootstrap.sql"

echo "applying migrations"
for file in $(ls "$ROOT"/supabase/migrations/*.sql | sort); do
  echo "  $(basename "$file")"
  "${PSQL[@]}" --single-transaction -f "$file"
done

echo "syncing national venue catalog"
node "$ROOT/scripts/sync-national-venues.mjs"

echo "verifying national venue catalog coverage"
node "$ROOT/scripts/check-venue-coverage.mjs" --strict

echo "verifying"
"${PSQL[@]}" -f "$ROOT/supabase/verify/security_indexes_and_write_rate_limit.sql"
echo "local database verify passed"
