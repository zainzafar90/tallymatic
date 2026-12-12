# Verifying a TezAccount release

Pushing a release tag such as `v1.2.3` starts **Verify TezAccount**. Ordinary
branch pushes, pull requests and prerelease tags such as `v1.2.3-rc.1` skip
hosted CI. Use `pnpm check` for routine local verification.

Once this workflow is on the default branch, you can also open **Actions →
Verify TezAccount → Run workflow** and select the branch to check on demand.
Neither trigger deploys the application.

Before deploying, confirm the successful run covers the exact commit you
intend to release. Review PostgreSQL, schema replay and Chromium results.
Keep a copy of the last successful deployment ID for each environment.

## Railway service configuration

The named partial in `.railway/railway.ts` manages only the application.
Railway keeps ownership of variables. The CLI applies configuration separately
from uploading code. Use a linked checkout and the intended environment.

```sh
pnpm --dir .railway --ignore-workspace install --frozen-lockfile --ignore-scripts
railway config plan --environment staging --out .railway/staging.plan
```

Review every change. The application uses Dockerfile, five restart attempts on
failure and an HTTP check on /api/health with a 180-second startup timeout.
Stop if the plan touches a domain, variable, volume or database. Keep the
previous deployment and configuration available for recovery. Applying a
changed plan may restart the app. Use the same release checks as a code rollout.

```sh
railway config apply --environment staging --plan .railway/staging.plan
railway config plan --environment staging --detailed-exit-code
```

Check the deployed manifest and confirm a clean plan. Repeat with a separate
production plan after staging passes. Never deploy the plan artifact.

## Before each rollout

1. Use a fresh PostgreSQL custom-format backup of that environment. Encrypt it
   locally, retain the decryption key separately and verify a decryption.
   Use the UTC filename pattern `staging-YYYYMMDDTHHMMSSZ.dump.gpg` or
   `production-YYYYMMDDTHHMMSSZ.dump.gpg` and save the output of
   `sha256sum "$file" > "$file.sha256"` from the backup directory.
2. Restore in an isolated PostgreSQL instance matching the live major version.
   Compare table counts and financial totals with the source. Apply the candidate
   startup migration twice and compare again. Account for derived caches
   separately. Run the daily reconciliation on the isolated copy. Stop if a
   difference is unexplained. A checksum alone cannot establish recoverability.
3. Export BACKUP_PATH pointing at this encrypted file. Use a clean checkout and
   an authenticated Railway CLI. Supply project ID, service name and HTTPS
   origin for the environment being verified.

```sh
node ops/railway-release.mjs inspect staging "$PROJECT" "$SERVICE" "$ORIGIN"
node ops/railway-release.mjs configure staging "$PROJECT" "$SERVICE" "$ORIGIN"
node ops/railway-release.mjs deploy staging "$PROJECT" "$SERVICE" "$ORIGIN"
```

The configure step sets an HTTP readiness probe on /api/health with 180 seconds
for startup. The deploy step checks backup age and checksum, uploads a Git
archive and samples availability until three consecutive healthy responses
carry the expected revision. The probe requires a working database.
Any observed downtime fails verification even if traffic recovers.

Check startup, worker registration and public pages. Replay synthetic staging
postings with the original idempotency keys and verify unchanged balances,
Stock and Journal Entries. Check the conflict response for a changed retry.
Only after these checks pass, repeat the sequence with production parameters.
Keep production tests read-only. Confirm the release header, worker schedule
and financial comparisons again. Remove temporary access and scratch copies.

## Investigating a failure

Stop promotion. Check the active deployment and interrupted requests before
retrying. A failed probe can follow a successful Railway deployment. If the
prior image is compatible with the current schema, use Railway to roll back
to that verified deployment. Recheck readiness and reconcile the books again.
If compatibility is unknown, rehearse recovery on a separate database first.
Never restore over a live database as an automated response to a failed probe.

Use the public health endpoint for continuous external monitoring. Test
notification delivery separately. An interval monitor can miss a short outage.
In Railway Observability, set the environment and time range, then use RailQL
with the actual service name.

```
http{service=tallymatic http_status>=500} rollup count by http_status
http{service=tallymatic} rollup histogram(total_duration) | p95
logs{service=tallymatic @event=api.posting} rollup count by @outcome
logs{service=tallymatic @event=web.workflow} rollup count by @outcome
logs{service=tallymatic @event=web.exception} rollup count
logs{service=tallymatic @event=~"reconciliation.*"} rollup count by @event
```

Review failed, rejected, price-changed and mismatched postings separately.
Use request IDs for investigation. Browser reports are untrusted, sampled
and best effort. They cannot establish posted amounts or count unique sales.
Watch offline sync outcomes, queue depth and oldest queued age during recovery.

Expect a daily reconciliation event after 03:15 Asia/Karachi. If missing,
inspect worker startup, pg-boss schedule and job history. Failed runs retain
up to ten check lists, each identified by the first 16 hexadecimal digits of
the SHA-256 digest of its Organization UUID. Match these locally under authorized
access. Re-run manually after investigation. This scan has no automatic retry. An unresolved result means historical
Sales Credit allocation is incomplete. Compare against prior counts and
obtain source documents before assigning credit to individual invoices.
No check writes an accounting correction.

## Read-only application alert check

From the linked Railway project, run one command for the intended environment.
The last argument is the measured baseline of historical Sales Credits awaiting
allocation. Change it only after reviewing the original documents.

```sh
node ops/monitor-railway.mjs production tallymatic 972
node ops/monitor-railway.mjs staging tallymatic 972
```

The command prints one aggregate JSON record. Exit 1 indicates an incident.
Exit 2 indicates missing evidence or invalid arguments. Inspect both
`incidents` and `unavailable` when several checks fail. Exit 0 means there is
no new alert. A `pending` first run still needs verification at
`reconciliation.nextDeadline`. A `baseline` result still has unresolved
allocations. An empty posting window reports `no_activity`.

The check reads deployment status and RailQL counters. It sends no notifications
and changes no service settings. Run it again after recovery. It flags three or more
5xx responses at a rate of at least 2%, two failed postings, queue failures,
a missed reconciliation deadline or a change in the historical count. Run
`node --test ops/monitor-*.test.mjs` to verify the thresholds and recovery.
