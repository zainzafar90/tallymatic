#!/bin/sh
set -eu

psql "${DATABASE_ADMIN_URL}" -v ON_ERROR_STOP=1 -f packages/db/src/sql/pre-push.sql
./packages/db/node_modules/.bin/drizzle-kit push --force --config=packages/db/drizzle.config.ts
psql "${DATABASE_ADMIN_URL}" -v ON_ERROR_STOP=1 \
  -v "app_password=${POSTGRES_APP_PASSWORD}" \
  -v "auth_password=${POSTGRES_AUTH_PASSWORD}" \
  -f packages/db/src/sql/rls-and-invariants.sql

exec ./apps/api/node_modules/.bin/tsx apps/api/src/index.ts
