#!/usr/bin/env sh
set -eu

# Restore an encrypted PostgreSQL backup from Cloudflare R2 into a target database.
# Usage: ./ops/restore-from-r2.sh tallymatic-2026-12-06T06-00-00Z.dump.enc [target_db]

BACKUP_KEY="${1:?Usage: restore-from-r2.sh <filename.dump.enc> [target_db]}"
TARGET_DB="${2:-tallymatic_restore_verify}"
TMP_ENC="/tmp/${BACKUP_KEY}"
TMP_DUMP="/tmp/${BACKUP_KEY}.dump"

export AWS_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID:?Missing R2_ACCESS_KEY_ID}"
export AWS_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY:?Missing R2_SECRET_ACCESS_KEY}"
export AWS_DEFAULT_REGION="auto"

echo "[restore] Downloading s3://${R2_BUCKET}/postgres/${BACKUP_KEY}..."
aws s3 cp "s3://${R2_BUCKET}/postgres/${BACKUP_KEY}" "${TMP_ENC}" --endpoint-url "${R2_ENDPOINT}"

echo "[restore] Decrypting with AES-256-CBC (PBKDF2)..."
openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
  -pass env:BACKUP_ENCRYPTION_PASSPHRASE \
  -in "${TMP_ENC}" -out "${TMP_DUMP}"

echo "[restore] Recreating target database ${TARGET_DB}..."
psql -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS \"${TARGET_DB}\";"
psql -d postgres -v ON_ERROR_STOP=1 -c "CREATE DATABASE \"${TARGET_DB}\";"

echo "[restore] Running pg_restore..."
pg_restore --dbname="${TARGET_DB}" --no-owner --no-acl --exit-on-error "${TMP_DUMP}"

rm -f "${TMP_ENC}" "${TMP_DUMP}"
echo "[restore] Verified restore complete into ${TARGET_DB}."
