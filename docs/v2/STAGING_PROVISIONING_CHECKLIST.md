# MyAsset V2.0 — Staging Provisioning Checklist

*Do not execute until the project owner approves `STAGING_COST_APPROVAL.md`.*

## Neon PostgreSQL 16 (Staging)
- [ ] Create new project `myasset-v2-staging` (PostgreSQL **16**), choose region closest to API host.
- [ ] Record **direct** connection URL (migrations only) and **pooled** connection URL (runtime API/worker) directly in secret manager.
- [ ] Require `sslmode=require` (app enforces `rejectUnauthorized: true` in `production`).
- [ ] Create separate least-privilege runtime role if supported; keep migration credentials restricted.
- [ ] Apply migrations `001`–`010` once (`node server/db/migrate_pg.js`); confirm `59` tables & `5` system roles.
- [ ] Verify automated snapshots/branches and storage alert thresholds (1 GB free limit).

## Cloudflare R2 (Private Staging Bucket)
- [ ] Create bucket `myasset-evidence-staging`.
- [ ] Confirm **Public access: Disabled**, no `r2.dev` subdomain, no custom public domain.
- [ ] Create bucket-scoped API token (**Object Read & Write** on `myasset-evidence-staging` only).
- [ ] Set `STORAGE_PROVIDER=r2`, `S3_ENDPOINT=https://<ACCOUNT_ID>.r2.cloudflarestorage.com`, `S3_BUCKET=myasset-evidence-staging`, `S3_REGION=auto`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` in secret manager.
- [ ] Add lifecycle rule (e.g., 365 days) matching `EVIDENCE_RETENTION_DAYS`.
- [ ] Run live smoke test: PUT synthetic PNG → GET exact bytes → verify missing `404` → verify cross-org `403` → verify delete → verify revoked token fails closed.

## Background Evaluator Worker
- [ ] Configure independent scheduled runner executing `node server/worker/evaluator-worker.js --once` every **5 minutes**.
- [ ] Supply `NODE_ENV=production`, `DB_CLIENT=postgres`, `DATABASE_URL` (pooled), `COOKIE_SECRET` (if loaded), `WORKER_LEASE_MS=300000`, `WORKER_MAX_ATTEMPTS=3`.
- [ ] Confirm `worker_job_runs` shows `COMPLETED` with zero duplicate notifications on overlapping runs.

## Local Full Restore Rehearsal (Closes `FULL_RESTORE_NOT_VERIFIED`)
Requires explicit owner approval to run with `postgres` admin locally:
```sql
CREATE DATABASE myasset_v2_restore_check OWNER myasset_test TEMPLATE template0 ENCODING 'UTF8';
```
Then run `pg_dump -Fc` of `myasset_v2_test` → `pg_restore` into `myasset_v2_restore_check` → verify migrations, table counts, safety locks & custody rows. Drop `myasset_v2_restore_check` only after approval.
