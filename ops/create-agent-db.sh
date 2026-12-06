#!/usr/bin/env sh
set -eu

# Zero-cost local parallel agent DB "branching" using PostgreSQL TEMPLATE cloning (~80ms).
# Usage: ./ops/create-agent-db.sh lane_sales [base_db]

LANE_NAME="${1:?Usage: create-agent-db.sh <lane_name> [base_db]}"
BASE_DB="${2:-tallymatic}"
NEW_DB="tallymatic_${LANE_NAME}"
PG_URL="${POSTGRES_ADMIN_URL:-postgresql://tallymatic_admin@127.0.0.1:5435/postgres}"

psql "${PG_URL}" -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"${NEW_DB}\" WITH (FORCE);"
psql "${PG_URL}" -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${NEW_DB}\" WITH TEMPLATE \"${BASE_DB}\";"
echo "Created isolated agent DB: ${NEW_DB} (cloned from ${BASE_DB})"
