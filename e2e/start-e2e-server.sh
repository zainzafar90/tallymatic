#!/usr/bin/env sh
set -eu

E2E_DB="${E2E_DB_NAME:-tallymatic_e2e_pw}"
BASE_DB="${E2E_BASE_DB:-tallymatic_fx_assets}"
PG_HOST="${E2E_PG_HOST:-127.0.0.1}"
PG_PORT="${E2E_PG_PORT:-5432}"
PG_SUPER="${E2E_PG_SUPER:-${USER:-postgres}}"
PG_MAINT="postgresql://${PG_SUPER}@${PG_HOST}:${PG_PORT}/postgres"

case "${E2E_DB}" in
  tallymatic_e2e*) ;;
  *)
    echo "Refusing to drop non-E2E database: ${E2E_DB}" >&2
    exit 1
    ;;
esac

if [ "${E2E_SKIP_BUILD:-0}" != "1" ] || [ ! -f "apps/web/dist/index.html" ]; then
  pnpm --filter @tallymatic/web build
fi

psql "${PG_MAINT}" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"${E2E_DB}\" WITH (FORCE);"
psql "${PG_MAINT}" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${E2E_DB}\" WITH TEMPLATE \"${BASE_DB}\";"

export NODE_ENV=development
export PORT=4011
export SERVE_WEB_DIST=true
export ALLOW_DEV_SESSION_FALLBACK=true
export SEED_DEMO_SHOP=true
export CORS_ORIGINS="http://127.0.0.1:4011,http://localhost:4011"
export BETTER_AUTH_URL="http://127.0.0.1:4011"
export DATABASE_ADMIN_URL="postgresql://${PG_SUPER}@${PG_HOST}:${PG_PORT}/${E2E_DB}"
export DATABASE_URL="postgresql://tallymatic_app:tallymatic_app_dev@${PG_HOST}:${PG_PORT}/${E2E_DB}"
export DATABASE_AUTH_URL="postgresql://tallymatic_auth:tallymatic_auth_dev@${PG_HOST}:${PG_PORT}/${E2E_DB}"

exec pnpm --filter @tallymatic/api exec tsx src/index.ts
