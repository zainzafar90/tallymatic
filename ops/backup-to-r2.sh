#!/usr/bin/env bash
set -euo pipefail

# Encrypted PostgreSQL -> Cloudflare R2 backup script
# Verifies custom dump archive with pg_restore --list BEFORE encrypting, uploading, or pruning.

STAMP="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
WORK_DIR="$(mktemp -d /tmp/tallymatic-backup-XXXXXX)"
RAW_DUMP="${WORK_DIR}/tallymatic-${STAMP}.dump"
ENC_FILE="${WORK_DIR}/tallymatic-${STAMP}.dump.enc"
SHA_FILE="${ENC_FILE}.sha256"

cleanup() {
  rm -rf "${WORK_DIR}"
}
trap cleanup EXIT

export AWS_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID:?Missing R2_ACCESS_KEY_ID}"
export AWS_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY:?Missing R2_SECRET_ACCESS_KEY}"
export AWS_DEFAULT_REGION="auto"

echo "[backup] Starting pg_dump at ${STAMP} for db=${PGDATABASE:-tallymatic}"
pg_dump --format=custom --compress=9 --no-owner --no-acl --file="${RAW_DUMP}"

if [[ ! -s "${RAW_DUMP}" ]]; then
  echo "[backup] ERROR: Raw pg_dump archive is empty" >&2
  exit 1
fi

# Verify archive integrity before encrypting or uploading
pg_restore --list "${RAW_DUMP}" >/dev/null

openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt \
  -pass env:BACKUP_ENCRYPTION_PASSPHRASE \
  -in "${RAW_DUMP}" -out "${ENC_FILE}"

if [[ ! -s "${ENC_FILE}" ]]; then
  echo "[backup] ERROR: Encrypted dump is empty" >&2
  exit 1
fi

(cd "${WORK_DIR}" && sha256sum "tallymatic-${STAMP}.dump.enc" > "${SHA_FILE}")
BYTES="$(wc -c < "${ENC_FILE}")"
echo "[backup] Verified encrypted dump (${BYTES} bytes). Uploading to s3://${R2_BUCKET}/postgres/..."

aws s3 cp "${ENC_FILE}" "s3://${R2_BUCKET}/postgres/tallymatic-${STAMP}.dump.enc" \
  --endpoint-url "${R2_ENDPOINT}" --only-show-errors
aws s3 cp "${SHA_FILE}" "s3://${R2_BUCKET}/postgres/tallymatic-${STAMP}.dump.enc.sha256" \
  --endpoint-url "${R2_ENDPOINT}" --only-show-errors

echo "[backup] Upload complete: postgres/tallymatic-${STAMP}.dump.enc"

# Prune backups older than BACKUP_RETENTION_DAYS (default 30) only after verified upload
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
CUTOFF="$(date -u -d "@$(( $(date -u +%s) - RETENTION_DAYS * 86400 ))" +%Y-%m-%d 2>/dev/null || true)"
if [[ -n "${CUTOFF}" ]]; then
  aws s3 ls "s3://${R2_BUCKET}/postgres/" --endpoint-url "${R2_ENDPOINT}" \
    | awk '{print $4}' \
    | while read -r key; do
        if [[ "${key}" == tallymatic-* ]]; then
          file_date="$(echo "${key}" | sed -E 's/^tallymatic-([0-9]{4}-[0-9]{2}-[0-9]{2}).*/\1/')"
          if [[ "${file_date}" < "${CUTOFF}" ]]; then
            echo "[backup] Pruning expired backup: ${key}"
            aws s3 rm "s3://${R2_BUCKET}/postgres/${key}" --endpoint-url "${R2_ENDPOINT}" --only-show-errors
          fi
        fi
      done
fi
