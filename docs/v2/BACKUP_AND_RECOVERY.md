# MyAsset V2.0 — Backup & Recovery Procedure

## 1. Rehearsed PostgreSQL Backup (`pg_dump` Custom Format)
Tested against isolated local PostgreSQL `16.16` (`127.0.0.1:5433/myasset_v2_test`):
- `pg_dump -h <host> -p <port> -U <user> -d <db> -Fc -f <path>.dump` → exit `0`, **`278,723` bytes**
- `pg_restore --list <path>.dump` → **`660` TOC lines**, all **`59` `TABLE public` entries** verified.
- Store backups **outside Git**, encrypted at rest, with restricted ACLs.

## 2. Isolated Restore Procedure (**`FULL_RESTORE_NOT_VERIFIED`**)
1. Create a **new empty disposable database** (never restore over a populated/production database).
2. Restore with `pg_restore -h <host> -p <port> -U <user> -d <new_db> --no-owner --no-acl <path>.dump`.
3. Verify schema version (`SELECT name FROM migrations ORDER BY name`), row counts per organization, asset safety locks (`safety_clearance_required`), active assignments, and latest `worker_job_runs`.
4. **Honest status:** **`FULL_RESTORE_NOT_VERIFIED`** — `myasset_test` intentionally holds `NOCREATEDB`, so Phase 10C verified `pg_dump -Fc` and `pg_restore --list` (all 59 tables, 660 TOC lines) without creating an extra DB or elevating privileges. Execute a full restore into a disposable DB before production go-live.

## 3. Private Evidence Storage & Configuration
- Reconcile DB `task_evidence.storage_key` rows against object-store keys (`org_<id>/<uuid>.<ext>`).
- Enable bucket versioning and lifecycle retention matching `EVIDENCE_RETENTION_DAYS`.
- Back up environment variable names/templates (never plaintext secrets in Git).

## 4. Proposed Recovery Objectives (Unmeasured Proposals)
- **Proposed RPO:** ≤ 24 hours (daily automated backup) or ≤ 15 minutes with managed PITR.
- **Proposed RTO:** ≤ 2 hours for clean redeploy + restore.
*(Actual RPO/RTO must be measured on the chosen production provider during Phase 11.)*
