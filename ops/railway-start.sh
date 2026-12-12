#!/bin/sh
set -eu

if [ -s ops/REVISION ]; then
  RELEASE_SHA="$(cat ops/REVISION)"
  export RELEASE_SHA
fi

extract_pg_user() {
  node -e 'try { const u = decodeURIComponent(new URL(process.argv[1]).username); if (/^[a-z_][a-z0-9_]*$/.test(u)) process.stdout.write(u); } catch {}' "$1"
}

APP_ROLE="$(extract_pg_user "${DATABASE_URL:-}")"
AUTH_ROLE="$(extract_pg_user "${DATABASE_AUTH_URL:-}")"
APP_ROLE="${APP_ROLE:-tezaccount_app}"
AUTH_ROLE="${AUTH_ROLE:-tezaccount_auth}"

psql "${DATABASE_ADMIN_URL}" -v ON_ERROR_STOP=1 -f packages/db/src/sql/pre-push.sql
./packages/db/node_modules/.bin/drizzle-kit push --force --config=packages/db/drizzle.config.ts
psql "${DATABASE_ADMIN_URL}" -v ON_ERROR_STOP=1 \
  -v "app_role=${APP_ROLE}" \
  -v "auth_role=${AUTH_ROLE}" \
  -v "app_password=${POSTGRES_APP_PASSWORD}" \
  -v "auth_password=${POSTGRES_AUTH_PASSWORD}" \
  -f packages/db/src/sql/rls-and-invariants.sql

exec ./apps/api/node_modules/.bin/tsx apps/api/src/index.ts
