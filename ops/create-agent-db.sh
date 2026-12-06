#!/usr/bin/env sh
set -eu

# Zero-cost local parallel agent DB cloning using PostgreSQL TEMPLATE (~80ms).
# Usage: ./ops/create-agent-db.sh <lane_name> [base_db] [--reset]

LANE_NAME="${1:?Usage: create-agent-db.sh <lane_name> [base_db] [--reset]}"
BASE_DB="${2:-tallymatic}"
RESET_FLAG="${3:-}"

if [ "${BASE_DB}" = "--reset" ]; then
  BASE_DB="tallymatic"
  RESET_FLAG="--reset"
fi

NEW_DB="tallymatic_${LANE_NAME}"
PG_URL="${POSTGRES_ADMIN_URL:-postgresql://tallymatic_admin@127.0.0.1:5435/postgres}"
EXISTS="$(psql "${PG_URL}" -tAc "SELECT 1 FROM pg_database WHERE datname = '${NEW_DB}';")"

if [ "${EXISTS}" = "1" ]; then
  if [ "${RESET_FLAG}" != "--reset" ]; then
    echo "Database ${NEW_DB} already exists. Pass --reset to drop and recreate it." >&2
    exit 1
  fi
  psql "${PG_URL}" -v ON_ERROR_STOP=1 -c "DROP DATABASE \"${NEW_DB}\" WITH (FORCE);"
fi

psql "${PG_URL}" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${NEW_DB}\" WITH TEMPLATE \"${BASE_DB}\";"
echo "Created isolated agent DB: ${NEW_DB} (cloned from ${BASE_DB})"
