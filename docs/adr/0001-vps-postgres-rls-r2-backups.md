# Self-Hosted VPS PostgreSQL with FORCE RLS and Cloudflare R2 Backups

Status: accepted

We run PostgreSQL 16 directly on a self-hosted VPS instead of Neon managed Postgres to avoid managed compute/branching costs and eliminate network hops between API and database. All tenant-scoped tables enforce `ENABLE` and `FORCE ROW LEVEL SECURITY` under a non-superuser `tallymatic_app` role, background jobs run via `pg-boss` inside the same database (no Redis), and encrypted `pg_dump` snapshots upload every 6 hours to Cloudflare R2 ($0 egress). Locally, parallel agent lanes clone isolated databases via `CREATE DATABASE ... WITH TEMPLATE`.
