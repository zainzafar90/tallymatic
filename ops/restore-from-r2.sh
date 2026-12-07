#!/usr/bin/env bash
set -euo pipefail

# Verified restore of an encrypted PostgreSQL backup from Cloudflare R2.
# Validates SHA-256 checksum, verifies pg_restore --list, ensures least-privilege roles exist
# BEFORE pg_restore (so archived CREATE POLICY statements succeed on clean DR clusters),
# restores data, and re-applies RLS policies and least-privilege grants.
# Usage: ./ops/restore-from-r2.sh tallymatic-2026-12-06T06-00-00Z.dump.enc [target_db]

BACKUP_KEY="${1:?Usage: restore-from-r2.sh <filename.dump.enc> [target_db]}"
TARGET_DB="${2:-tallymatic_restore_verify}"
RLS_SQL="${RLS_SQL_PATH:-/sql/rls-and-invariants.sql}"

if [[ ! "${TARGET_DB}" =~ ^[a-zA-Z_][a-zA-Z0-9_]{0,62}$ ]]; then
  echo "[restore] ERROR: Invalid target database identifier: ${TARGET_DB}" >&2
  exit 1
fi

if [[ ! "${BACKUP_KEY}" =~ ^tallymatic-[0-9T:-]+Z\.dump\.enc$ ]]; then
  echo "[restore] ERROR: Invalid backup filename: ${BACKUP_KEY}" >&2
  exit 1
fi

WORK_DIR="$(mktemp -d /tmp/tallymatic-restore-XXXXXX)"
TMP_ENC="${WORK_DIR}/${BACKUP_KEY}"
TMP_SHA="${TMP_ENC}.sha256"
TMP_DUMP="${WORK_DIR}/restore.dump"

cleanup() {
  rm -rf "${WORK_DIR}"
}
trap cleanup EXIT

export AWS_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID:?Missing R2_ACCESS_KEY_ID}"
export AWS_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY:?Missing R2_SECRET_ACCESS_KEY}"
export AWS_DEFAULT_REGION="auto"

echo "[restore] Downloading s3://${R2_BUCKET}/postgres/${BACKUP_KEY} and checksum..."
aws s3 cp "s3://${R2_BUCKET}/postgres/${BACKUP_KEY}" "${TMP_ENC}" --endpoint-url "${R2_ENDPOINT}" --only-show-errors
aws s3 cp "s3://${R2_BUCKET}/postgres/${BACKUP_KEY}.sha256" "${TMP_SHA}" --endpoint-url "${R2_ENDPOINT}" --only-show-errors

echo "[restore] Verifying SHA-256 integrity..."
(cd "${WORK_DIR}" && sha256sum -c "${TMP_SHA}")

echo "[restore] Decrypting with AES-256-CBC (PBKDF2)..."
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
  -pass env:BACKUP_ENCRYPTION_PASSPHRASE \
  -in "${TMP_ENC}" -out "${TMP_DUMP}"

echo "[restore] Verifying archive table of contents..."
pg_restore --list "${TMP_DUMP}" >/dev/null

# Ensure tallymatic_app and tallymatic_auth exist BEFORE pg_restore runs CREATE POLICY statements
echo "[restore] Ensuring least-privilege roles exist on cluster..."
psql -d postgres -v ON_ERROR_STOP=1 \
  -v "app_pw=${POSTGRES_APP_PASSWORD:?Missing POSTGRES_APP_PASSWORD}" \
  -v "auth_pw=${POSTGRES_AUTH_PASSWORD:?Missing POSTGRES_AUTH_PASSWORD}" <<'SQL'
SELECT set_config('app.restore_app_pw', :'app_pw', false);
SELECT set_config('app.restore_auth_pw', :'auth_pw', false);
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tallymatic_app') THEN
    EXECUTE format('CREATE ROLE tallymatic_app LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT', current_setting('app.restore_app_pw'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tallymatic_auth') THEN
    EXECUTE format('CREATE ROLE tallymatic_auth LOGIN PASSWORD %L NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT', current_setting('app.restore_auth_pw'));
  END IF;
END $$;
SQL

echo "[restore] Recreating target database ${TARGET_DB}..."
psql -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"${TARGET_DB}\";"
psql -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${TARGET_DB}\";"

echo "[restore] Running pg_restore..."
pg_restore --dbname="${TARGET_DB}" --no-owner --no-acl --exit-on-error "${TMP_DUMP}"

if [[ -f "${RLS_SQL}" ]]; then
  echo "[restore] Re-applying RLS policies and least-privilege role grants..."
  psql -d "${TARGET_DB}" -v ON_ERROR_STOP=1 \
    -v "app_password=${POSTGRES_APP_PASSWORD}" \
    -v "auth_password=${POSTGRES_AUTH_PASSWORD}" \
    -f "${RLS_SQL}"
fi

echo "[restore] Verified restore complete into ${TARGET_DB}."
