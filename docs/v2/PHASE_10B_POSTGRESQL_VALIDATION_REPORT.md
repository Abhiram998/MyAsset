# MyAsset V2.0 — Phase 10B PostgreSQL 16 Validation Report

**Date:** 2026-12-12  
**Branch:** `v2-dev` (local checkpoint; **not pushed**, `main` unchanged at `76eb6e74bc61881291ef56b2a8153cfa636fdb42`)  
**Status:** **READY — ALL 20 AUTOMATED SUITES (18 SQLite + 2 PostgreSQL) PASS**

---

## 1. Environment & Instance Verification

- **Host OS:** Windows 10 Home Single Language 64-bit *(prompt noted Windows 11; actual host is Windows 10 Home 64-bit)*
- **Installer source:** Official EDB Windows x64 installer (`PostgreSQL.PostgreSQL.16` `16.16-4`, SHA256 `499b2596036fdd5303114f46a76b14bdc8c24f6f6aae1474038ddbe02d200f43`, verified `MATCH=True`)
- **Server version:** `PostgreSQL 16.16, compiled by Visual C++ build 1944, 64-bit`
- **Service:** `postgresql-x64-16` (`Running`, `Automatic`)
- **Host / Port:** `127.0.0.1:5433` (verified loopback-only listener; `listen_addresses = '127.0.0.1'`, tightened from installer default `'*'`; backup kept at `postgresql.conf.bak`)
- **Authentication:** `password_encryption = scram-sha-256`; `pg_hba.conf` allows only `127.0.0.1/32` and `::1/128`
- **Database:** `myasset_v2_test` (UTF-8, `template0`)
- **Role:** `myasset_test` — verified `rolsuper=false`, `rolcreatedb=false`, `rolcreaterole=false`, `rolreplication=false`, `rolbypassrls=false` (confirmed `permission denied to examine "data_directory"`)
- **Credential handling:** Stored solely in Git-ignored `.env.test.local` (`git check-ignore` verified; ACL `DESKTOP-RJG3119\Abhi:(R,W)`). No password or credential-bearing URL was printed, logged, or committed.

---

## 2. Migrations & Schema Verification (`001`–`010`)

- Executed via `runPgMigrations()` against empty `myasset_v2_test` (`PUBLIC_TABLES_BEFORE=0` → `PUBLIC_TABLES_AFTER=59`).
- All **10 PostgreSQL migrations** applied cleanly:
  `001_postgres_schema.sql` through `010_phase9_notifications_automation.sql`.
- Verified all 5 fixed system roles seeded and all core V2 tables present (auth, delegations, assets, reservations, assignments, workforce, schedules, attendance, work orders, tasks, evidence metadata, maintenance, inspections, transfers, BLE gateways/tags/observations/exceptions, notifications, preferences, automation rules, worker job runs, scheduled reports, audit logs).

---

## 3. Defects Found & Fixed During Phase 10B

| ID | Severity | Area | Root Cause | Fix & Verification |
|---|---|---|---|---|
| `P10B-00` | **HIGH (security)** | `server/db/postgres.js`, `database.js`, `postgres.test.js` | Initial local SSL check used `connectionString.includes(...)` (could match remote URLs) and defaulted remote TLS to `rejectUnauthorized: false`; `PG_SSL_REJECT_UNAUTHORIZED=false` needed to be disallowed in `production`. | Added shared `buildPgSslConfig(connectionString)`: exact `URL.hostname` loopback check (`localhost`, `127.0.0.1`, `::1`), `sslmode=disable` and `PG_SSL_REJECT_UNAUTHORIZED=false` honored **only** when `NODE_ENV !== 'production'`, remote/prod strictly enforces `rejectUnauthorized: true`. Verified **`11/11` TLS unit assertions**. |
| `P10B-01` | **HIGH** | `server/db/database.js` (`adaptSqlForPostgres`) | `INSERT INTO organization_configs` appended `RETURNING id`, failing on PG (`42703: column "id" does not exist`) because `organization_configs` uses `organization_id` as PK. | Extended `RETURNING organization_id as id` rule to `(settings\|organization_configs)`. Verified live on PG 16.16. |
| `P10B-02` | **CRITICAL (safety)** | `server/services/maintenance.service.js`, `server/db/database.js` | Reporting a safety hazard failed on PG (`42804: column "safety_clearance_required" is of type boolean but expression is of type integer`), preventing asset locking. | Expanded `adaptSqlForPostgres` boolean literal conversion (`0`/`1` → `FALSE`/`TRUE`) across all V2 boolean columns and bound native booleans in `maintenance.service.js` for `is_safety_hazard` / `requires_safety_clearance`. Verified live safety lock + bypass block + independent clearance on PG 16.16. |
| `P10B-03` | Medium (test-only) | `tests/postgres.test.js` | Legacy V1 test lacked `X-CSRF-Token`/`Origin` headers (added in Phase 1.2), looked up org by non-unique name on repeat runs, referenced out-of-scope `server` in `catch`, and called deprecated V1 `POST /api/v1/assets/:id/archive` and `POST /api/v1/alerts/:id/resolve`. | Reconciled cleanly to authoritative V2 routes (`DELETE /api/v1/assets/:id`, `PATCH /api/v1/alerts/:id/resolve`), added CSRF/Origin headers, `let server`, and idempotent org lookup without recreating deprecated endpoints or weakening security. **`14/14` steps PASS** against PostgreSQL 16.16. |

---

## 4. Runtime Validation Results

- **`tests/phase10b_postgres_validation.test.js` (new V2 PG 16 suite):** **PASS (100%)**
  - Verified `myasset_test` identity, non-superuser role flags, `listen_addresses=127.0.0.1`, `port=5433`, `scram-sha-256`.
  - Migrations `001`–`010` applied (`59` tables, `5` roles).
  - Full API integration: org registration, 5 roles, locations/zones, attendance `CHECK_IN`, asset + QR, **concurrent checkout race**, work order + task + PNG evidence + submit + self-verify block + **concurrent verification race**, safety hazard lock + `409` bypass block + return-while-locked + repair + parts + self-clear block + independent clearance, transfer request + authz-before-state (`403` for unrelated FW) + approve/dispatch/receive, BLE gateway/tag/ingest + duplicate suppression (`dupCnt === 1`), cross-org isolation (`0` assets, `404` direct ID, CSV excludes other org, `403` unauthorized zone).
  - **Multi-process worker lease (`pg_advisory_xact_lock`):** 2 separate OS Node processes competing on PostgreSQL 16 → `['COMPLETED', 'SKIPPED_LEASE_ACTIVE']`, `0` duplicate notifications.
- **SQLite regression suites:** **18 / 18 passed** (`TOTAL_FAILED=0`) after all PG compatibility fixes.
- **Python `MyAsset Connect` unit tests:** `Ran 4 tests in 0.068s — OK`.
- **Production dependency audit (`npm audit --omit=dev`):** `found 0 vulnerabilities`.

---

## 5. Measured PostgreSQL 16.16 Performance (Local Loopback, 10 runs/endpoint)

| Endpoint | Median (ms) | p95 (ms) |
|---|---:|---:|
| `GET /api/v1/monitoring/summary` | 13.20 | 14.61 |
| `GET /api/v1/assets` | 2.67 | 3.87 |
| `GET /api/v1/work-orders` | 3.48 | 4.15 |
| `GET /api/v1/maintenance/requests` | 2.64 | 3.70 |
| `GET /api/v1/transfers` | 3.81 | 4.24 |
| `GET /api/v1/notifications` | 1.60 | 2.88 |
| `GET /api/v1/reports/asset-register?format=csv` | 1.64 | 2.44 |

*(Local loopback timings on a small synthetic dataset; do not extrapolate directly to cloud production capacity.)*

---

## 6. Remaining Phase 10C / Production Blockers

1. Production private cloud object storage (Vercel Blob / S3 / R2) — **NOT CONFIGURED** (dev/test local storage only).
2. Production background worker scheduler (`server/worker/evaluator-worker.js`) — **NOT DEPLOYED**.
3. External Email/SMS/Push delivery providers — **NOT_CONFIGURED**.
4. Physical BLE tag detection & RF range — **NOT VERIFIED**.
5. Gateway production process supervision — **NOT DEPLOYED**.
6. Temporary credential cleanup: when local PG testing is no longer needed, remove `C:\Users\Abhi\Projects\MyAsset\.env.test.local` (`Remove-Item .env.test.local -Force`). Do not commit it.
