#!/usr/bin/env sh
set -eu

# Encrypted PostgreSQL -> Cloudflare R2 backup script
# Produces a compressed pg_dump custom archive, encrypts with AES-256-CBC (PBKDF2),
# verifies non-zero checksum, uploads to Cloudflare R2 (zero egress), and prunes old snapshots.

STAMP="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
FILE="/tmp/tallymatic-${STAMP}.dump.enc"
SHA_FILE="${FILE}.sha256"

export AWS_ACCESS_KEY_ID="${R2_ACCESS_KEY_ID:?Missing R2_ACCESS_KEY_ID}"
export AWS_SECRET_ACCESS_KEY="${R2_SECRET_ACCESS_KEY:?Missing R2_SECRET_ACCESS_KEY}"
export AWS_DEFAULT_REGION="auto"

echo "[backup] Starting pg_dump at ${STAMP} for db=${PGDATABASE:-tallymatic}"
pg_dump --format=custom --compress=9 --no-owner --no-acl \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt \
      -pass env:BACKUP_ENCRYPTION_PASSPHRASE \
      -out "${FILE}"

if [ ! -s "${FILE}" ]; then
  echo "[backup] ERROR: Encrypted dump is empty" >&2
  exit 1
fi

sha256sum "${FILE}" > "${SHA_FILE}"
BYTES="$(wc -c < "${FILE}")"
echo "[backup] Encrypted dump ready (${BYTES} bytes). Uploading to s3://${R2_BUCKET}/postgres/..."

aws s3 cp "${FILE}" "s3://${R2_BUCKET}/postgres/tallymatic-${STAMP}.dump.enc" \
  --endpoint-url "${R2_ENDPOINT}" --only-show-errors
aws s3 cp "${SHA_FILE}" "s3://${R2_BUCKET}/postgres/tallymatic-${STAMP}.dump.enc.sha256" \
  --endpoint-url "${R2_ENDPOINT}" --only-show-errors

rm -f "${FILE}" "${SHA_FILE}"
echo "[backup] Upload complete: postgres/tallymatic-${STAMP}.dump.enc"

# Prune backups older than BACKUP_RETENTION_DAYS (default 30)
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-30}"
CUTOFF="$(date -u -d "@$(( $(date -u +%s) - RETENTION_DAYS * 86400 ))" +%Y-%m-%d 2>/dev/null || true)"
if [ -n "${CUTOFF}" ]; then
  aws s3 ls "s3://${R2_BUCKET}/postgres/" --endpoint-url "${R2_ENDPOINT}" \
    | awk '{print $4}' \
    | while read -r key; do
        case "${key}" in
          tallymatic-*)
            file_date="$(echo "${key}" | sed -E 's/^tallymatic-([0-9]{4}-[0-9]{2}-[0-9]{2}).*/\1/')"
            if [ "${file_date}" \< "${CUTOFF}" ]; then
              echo "[backup] Pruning expired backup: ${key}"
              aws s3 rm "s3://${R2_BUCKET}/postgres/${key}" --endpoint-url "${R2_ENDPOINT}" --only-show-errors
            fi
            ;;
        esac
      done
fi
