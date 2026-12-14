# MyAsset V2.0 — Development Progress

---

## Current Baseline State
- **Active Workspace:** `C:\Users\Abhi\Projects\MyAsset`
- **Upstream Remote:** `https://github.com/Abhiram998/MyAsset.git`
- **Baseline Tag / Commit:** `v1-baseline` (`76eb6e74bc61881291ef56b2a8153cfa636fdb42` on `main`)
- **Active Branch:** `v2-dev` (`main` untouched)
- **Verified Runtimes:** Git `2.56.1.windows.2`, Node.js `v24.22.3`, npm `11.19.1`, Python `3.12.10`, pip `25.0.1`

---

## Phase Tracker

| Phase | Status | Summary |
|---|---|---|
| **Phase 0** | **Completed** | Initial static repository, security, DB, role, UI/UX, and requirement gap audit. |
| **Phase 0.5** | **Completed** | Tools installed; repo recovered to `C:\Users\Abhi\Projects\MyAsset` (`v2-dev`); `npm ci` + `npm audit` executed; isolated SQLite `api.test.js` passed (21/21 sections); multi-role browser smoke test exposed systemic CSP `script-src-attr 'none'` button breakage, unseeded SQLite `/auth/register` FK failure, `admin.html` `escapeHtml` error, `field.html` `/auth/me` 404, and `settings.html`/`requests.html`/`alerts.html`/`reports.html` contract bugs. |
| **Phase 1** | **Completed (Pending Review)** | **Security & Architecture Foundations:** Eliminated JWT fallback secrets; enforced 12-char passwords & `v2sha256$` pre-hash; added `is_active`, `token_version`, last-admin guard, and seeded roles migration (`003`); fixed `npm audit --omit=dev` (0 vulns); added strict CORS, double-submit CSRF, CSV formula neutralization, error sanitization; enforced tenant FK validation (`tenantScope.js`) & centralized deny-by-default authorization (`authorization.policy.js`); refactored all 15 frontend pages to external JS under strict CSP (`script-src 'self'; script-src-attr 'none'`) with browser verification across all 5 roles; serialized SQLite async transactions & concurrent checkout race protection; added append-only `audit_logs` (`004`/`pg 003`) & `AuditService`; added universal org config (`/api/v1/config`), industry presets, module dependency validator, and shared approval contract. All 7 SQLite test suites pass; PostgreSQL runtime validation remains pending. |
| **Phase 2** | **Completed** | **Five-Role Optimization & Flexible Supervisor Mechanism:** Finalized role/permission/workflow/UI specs; added `005`/`pg 004` migrations (`location_responsibilities`, `responsibility_delegations`, `organization_configs.role_labels_json`); implemented `ResponsibilityService` (delegation -> assigned Supervisor -> explicit Operations Manager -> single-manager fallback -> `RESPONSIBILITY_ASSIGNMENT_REQUIRED` when multiple managers exist -> `NO_ELIGIBLE_OPERATIONS_MANAGER` when none exist), time-bound scoped `DelegationService` (API-only in Phase 2), configurable role display names (`/api/v1/config/role-labels`), transactional last-admin & lifecycle cleanup, role-aware landing/shell/locations assignment UI/mobile Field Worker UI, and verified all 8 SQLite suites + all 5 roles in Chromium (0 console/CSP/HTTP errors). |
| **Phase 3** | **Completed** | **Universal Asset Management:** Fixed Phase 2 `employee_zones` vs `location_responsibilities` separation; added `006`/`pg 005` migrations (`asset_types`, `asset_custom_fields`, `asset_custom_values` snapshots, `assets` independent states + `qr_token`, `asset_reservations`, `assignments` custody/condition/discrepancy fields); implemented `assetState.policy.js`, `CategoryService` (`/api/v1/categories`), `ReservationService` (`/api/v1/reservations`), pure-JS SVG QR generator (`server/utils/qr.js`, independently decoded via `jsQR`), permission-checked QR lookup (`/api/v1/assets/qr/:token`), lifecycle/condition endpoints (with mandatory clearance reason for `UNSAFE -> SERVICEABLE` and `restore()` restriction preservation; full multi-step repair/inspection sign-off planned in Phase 6), enhanced `assets.html`, `asset-details.html`, and `assignments.html` UIs, and verified all 9 SQLite suites + 5-role desktop & mobile Chromium checks (0 console/CSP/HTTP errors). PostgreSQL runtime validation remains pending. |
| **Phase 4** | **Completed** | **Universal Workforce Management, Scheduling, Attendance & GPS Geofencing:** Added `007`/`pg 006` migrations (`employees` employment/availability statuses, `employee_zones` dates + `employee_location_history`, `zones` geofence coords/radius, `teams`/`team_memberships`, `work_schedules`/`schedule_assignments`, `attendance_sessions`/`attendance_events`/`attendance_corrections`); implemented `geofence.policy.js` (Haversine circular geofence, accuracy tolerance, offline non-auto-verify), `TeamService`, `ScheduleService` (IANA timezone/DST-safe + overnight post-midnight shift matching & overlap checks), `AttendanceService` (4 attendance modes, break/hour calculations, idempotent `/sync` offline IndexedDB queue with stale >7d flagging, Supervisor `getSessionEvents` zone scoping, self-approval block + `ResponsibilityService` correction routing, remote workforce `/overview`), upgraded `field.html`, `employees.html`, `locations.html`, and `settings.html` under strict CSP, and verified all 10 SQLite suites + 5-role desktop & mobile Chromium checks (0 console/CSP errors). PostgreSQL runtime validation & physical smartphone GPS field testing remain pending. |
| **Phase 5** | **Completed** | **Universal Work Orders, Task Distribution, Configurable Verification, Private Evidence & Offline Work Sync:** Added `008`/`pg 007` migrations (`work_orders`, `work_order_resources`, `tasks` canonical states & WO linkage, `task_submissions`, `task_verification_history`, `task_evidence` private storage metadata, `work_offline_events`, `work_exception_requests`); implemented `LocalEvidenceStorageProvider` (`server/storage/evidence/` w/ MIME/magic-byte/5MB/path-traversal guards + authorized `/evidence/:id/download`), `workLifecycle.policy.js`, `WorkOrderService` (`/api/v1/work-orders` + derived progress & resource safety validation), `TaskVerificationService` (configurable evidence validation, attempt snapshots, self-verification block, `ResponsibilityService` routing, concurrent double-verify lock, idempotent `/tasks/offline-sync`), built `work-orders.html`, `offline-work.js`, and upgraded `field.html` (real file upload + checklist + correction banner), and verified all 11 SQLite suites + 5-role desktop & mobile Chromium checks (0 console/CSP/HTTP errors). PostgreSQL runtime validation remains pending. |
| **Phase 6** | **Next (Pending Approval)** | Maintenance Lifecycle, Safety Clearance & Inter-Location Asset Transfers. |
| **Phases 4–11** | **Planned** | Workforce/GPS attendance, work orders/verification/offline, maintenance/transfers, remote monitoring, BLE & `MyAsset Connect`, requests/notifications/reports, full QA, deployment. |

---

## Recovery & Backup Notes
- Original extracted ZIP archive preserved untouched at `C:\Users\Abhi\Downloads\MyAsset-main\MyAsset-main` (verified 0 content differences vs `origin/main` after LF/CRLF normalization).
- Local tag `v1-baseline` marks the unmodified upstream starting point.
- Local `.env` and SQLite databases (`server/db/myasset.sqlite`) are excluded via `.gitignore`.

### Phase 5 Final Quality Review
- Fixed offline `CHECKLIST_TOGGLE` repository method mismatch & task-ownership validation, invalid `client_timestamp` handling, `CONFLICTED` sync status reporting, cancelled-task progress formula (`completed / (total - cancelled)`), work-order active custody/reservation conflict checks, Supervisor zone scoping on exception reviews, `.gitignore` evidence storage exclusion, and Field Worker evidence download links.
- Re-verified all 11 SQLite test suites (`0` failures), `npm audit --omit=dev` (`0` vulnerabilities), and 5-role Chromium workflow verification (`0` console errors, `0` CSP violations).
- PostgreSQL runtime validation (`postgres.test.js`) remains **PENDING / NOT EXECUTED**.

## Phase 6 — Universal Maintenance Management, Safety Clearance & Authorized Asset Transfers (Implemented Locally on `v2-dev`)
- **Migrations:** `009_phase6_maintenance_transfers.sql` (SQLite) & `008_phase6_maintenance_transfers.sql` (PostgreSQL).
- **Maintenance & Safety Clearance:** Full lifecycle (`REPORTED`→`CLOSED` + `ON_HOLD`/`REJECTED`/`CANCELLED`, legacy `OPEN`/`IN PROGRESS`/`COMPLETED` mapped), immediate `UNSAFE` + `safety_clearance_required` lock, separation-of-duties formal safety inspection, recurring preventive schedules (`interval_days`, `is_overdue`), parts/cost/downtime tracking with currency checks.
- **Asset Transfers:** `asset_transfers` & `transfer_events` with `REQUESTED`→`APPROVED`→`IN_TRANSIT`→`COMPLETED` (plus `DISPUTED`/`REJECTED`/`CANCELLED`), concurrent receipt atomic locking, damaged-arrival safety restriction, BLE Phase 8 integration contract snapshot, and CSP-strict `/pages/transfers.html` UI (including `GET /api/v1/transfers/destination-zones` for Supervisors).
- **PostgreSQL Runtime Blocker:** Verified `docker`, `podman`, `psql`, and `postgres` are not installed locally; PostgreSQL runtime testing remains **PENDING / BLOCKED**.

### Phase 6 Final Quality Review
- Closed safety-clearance bypass on asset return (`assignment.repository.js` now preserves existing `safety_clearance_required = 1` locks without breaking legacy Phase 3 returns), added `safety_clearance_required = 0` guard in legacy `maintenance.repository.js`, added atomic conditional lock on concurrent `CLEARED` inspections (`[200, 409]`), and enforced authorization window expiry, asset-state re-validation, and Supervisor/Worker source & destination zone scoping on `transfer.service.js`.
- Verified `GET /api/v1/transfers/destination-zones` returns minimal org-scoped `{ id, name, location_name }` fields without widening zone access.
- Re-verified **12/12 SQLite test suites**, `npm audit --omit=dev` (**0 vulnerabilities**), and **5-role Chromium browser verification** (**0 console/CSP/HTTP errors**).
- Note on UI coverage: `/pages/transfers.html` supports full end-to-end transfer request/approve/dispatch/receive/dispute/cancel UI; advanced maintenance workflows (formal safety-clearance inspection, parts/cost entry, recurring interval config) are API-complete while `/pages/maintenance.html` provides the legacy schedules/requests view.
- PostgreSQL runtime validation (`migrations_pg/001`–`008`, `postgres.test.js`) remains **PENDING / BLOCKED** (Docker, Podman, `psql`, and `postgres` are not installed locally).

## Phase 6.5 — Maintenance UI Completion (Implemented Locally on `v2-dev`)
- Upgraded `client/pages/maintenance.html` and `client/js/pages/maintenance.js` (100% CSP-strict, zero inline handlers) with:
  - Maintenance Requests & Safety Clearance table + status filter + summary KPIs (`unsafe_assets`, `open_requests`, `inspection_pending`, recorded costs).
  - `+ Report Fault / Hazard` modal (`severity`, `priority`, `is_safety_hazard` immediate `UNSAFE` lock).
  - `Manage / Inspect` drawer: Ops/Admin **Approve & Assign**, Maintenance Staff **Diagnosis / Progress / Labor & External Costs / Duration**, **Parts Consumed** line items, and **Formal Safety Inspection & Clearance** checklist + immutable attempt history.
  - Recurring preventive schedule drawer controls (`is_recurring`, `interval_days`, `timezone`, `restrict_on_overdue`) and `OVERDUE` / interval badges.
- Granted `SITE / CREW SUPERVISOR` access to `maintenance.html` in `client/js/shell.js`.
- Fixed two end-to-end bugs caught in Chromium:
  1. Allowed independent `MAINTENANCE STAFF` inspectors to see safety-hazard requests awaiting inspection (`REPAIR_COMPLETED`/`INSPECTION_PENDING`) in `maintenance.repository.js` without allowing edits to another technician's repair.
  2. Wired `GET /api/v1/maintenance/requests` in `maintenance.controller.js` to `maintenanceService.listRequests` so `total_cost` and `canonical_status` enrich the requests table.
- Removed the advanced-maintenance-UI backlog item; PostgreSQL runtime validation and cloud object storage remain unresolved pending approval/environment.

## Phase 7 — Remote Operational Monitoring, Role-Aware Dashboards & Data Freshness (Implemented Locally on `v2-dev`)
- **Backend:** `server/services/monitoring.service.js`, `server/services/evaluator.service.js`, `server/controllers/monitoring.controller.js`, `server/routes/monitoring.routes.js` mounted at `/api/v1/monitoring`.
- **Dashboard UI:** Added CSP-strict Operational Monitoring & Attention Queue section to `client/pages/overview.html` via `client/js/pages/overview-monitoring.js` (60s visibility-aware polling, manual refresh, stale warning after 2 min, authorized zone filter, drill-down links, manual `Run Evaluator` for Admin/Ops, and truthful `BLE: NOT_MONITORED (Phase 8)` contract badge).
- **PostgreSQL Runtime Blocker:** Still **PENDING / BLOCKED** (Docker/Podman/`psql` not installed locally).

### Phase 7 Final Quality Review
- Fixed **attendance session status mismatch** in `monitoring.service.js` and `evaluator.service.js` (`'CHECKED_IN'`, `'CHECKED_OUT'`, `'INCOMPLETE'` matching the `attendance_sessions` CHECK constraint instead of `'OPEN'`/`'CLOSED'`).
- Fixed **Supervisor leak on `PENDING_ATTENDANCE_CORRECTION` exceptions** by scoping directly to `attendance_sessions.zone_id` instead of default `employee_zones` membership.
- Added **per-organization concurrency serialization** in `evaluator.service.js` so simultaneous `POST /api/v1/monitoring/evaluate` calls cannot create duplicate alerts (`ce1.alerts_created + ce2.alerts_created === 1`).
- Verified **13/13 SQLite test suites**, `npm audit --omit=dev` (**0 vulnerabilities**), and Chromium checks across all roles (`0` console/CSP/HTTP errors).
- PostgreSQL runtime validation, cloud object storage, automatic evaluator scheduling, and BLE monitoring remain explicitly pending/unimplemented.

## Phase 8 — BLE-Based Asset Monitoring, Gateway Management & MyAsset Connect (Implemented Locally on `v2-dev`)
- **Migrations:** `010_phase8_ble_monitoring.sql` (SQLite) & `009_phase8_ble_monitoring.sql` (PostgreSQL) — `ble_gateways`, `ble_tags`, `ble_observations`, `ble_monitoring_exceptions` (logically independent of legacy `rfid_devices`).
- **Backend:** `server/services/ble.service.js`, `server/controllers/ble.controller.js`, `server/routes/ble.routes.js` mounted at `/api/v1/ble` (SHA-256 hashed `macgw_...` gateway tokens with timing-safe verification, one-time display, rotation & immediate revocation, RSSI signal quality bands, idempotent observation ingestion, transfer-aware unexpected zone movement detection).
- **Standalone Python Gateway (`MyAsset Connect`):** `gateway/myasset_connect/` (`buffer.py`, `gateway.py`, `scanner.py`, `simulator.py`, `requirements.txt`, `README.md`, `tests/test_gateway.py`). Uses `bleak` for scanning and bounded local SQLite buffering for intermittent connectivity.
- **UI:** CSP-strict `client/pages/ble-monitoring.html`, `client/js/pages/ble-monitoring.js`, and `"BLE Gateways"` nav item in `client/js/shell.js`.
- **Testing Separation:** All BLE tests in Phase 8 are **simulated** (unit + API + browser). **Physical BLE tag detection is NOT VERIFIED** (no physical BLE tag hardware attached).
- **PostgreSQL Runtime Blocker:** Still **PENDING / BLOCKED** (Docker/Podman/`psql` not installed locally).

### Phase 8 Final Quality Review
- Added Python/gateway `.gitignore` rules (`__pycache__/`, `*.pyc`, `.venv/`, `gateway_buffer.sqlite*`, gateway logs/`.env`).
- Expanded `gateway/myasset_connect/tests/test_gateway.py` to 4 unit tests covering persistence across restart, bounded eviction, credential prefix validation, network outage buffering, HTTP 503/429 retry preservation, HTTP 401 revocation halt, and HTTP 200 ack.
- Expanded `tests/phase8_ble_monitoring.test.js` covering credential rotation invalidating old tokens (`401`), authorized transfer suppressing false `UNEXPECTED_ZONE_OBSERVATION`, stale buffered observation NOT overwriting newer `last_seen_at`/`last_rssi`, and concurrent duplicate observation ingestion (`accepted === 1`).
- **Physical BLE hardware verification remains NOT VERIFIED.** **PostgreSQL runtime validation remains PENDING / BLOCKED.**

## Phase 9 — Operational Automation, Notifications, Worker & Scheduled Reports (Implemented Locally on `v2-dev`)
- **Migrations:** `011_phase9_notifications_automation.sql` (SQLite) & `010_phase9_notifications_automation.sql` (PostgreSQL) — `notifications` (unique `(organization_id, recipient_user_id, dedup_key)`), `notification_preferences`, `automation_rules`, `worker_job_runs`, `scheduled_reports`.
- **Backend:** `server/services/notification.service.js`, `server/controllers/notification.controller.js`, `server/routes/notification.routes.js` mounted at `/api/v1/notifications`, and standalone worker `server/worker/evaluator-worker.js`.
- **UI:** CSP-strict `client/pages/notifications.html`, `client/js/pages/notifications.js`, and `"Notifications"` nav entry in `client/js/shell.js` (inbox, read/ack, personal preferences, worker run history + manual run button, scheduled report definitions truthfully displaying `NOT_CONFIGURED` for `EMAIL` and `NOT_SCHEDULED` for `IN_APP`).
- **Testing:** Python gateway tests (`4/4 OK`), SQLite suites (**15/15 passed**), `npm audit --omit=dev` (**0 vulnerabilities**).
- **Remaining Production Blockers:** Live PostgreSQL runtime validation (`PENDING / BLOCKED`), production private cloud object storage (`NOT CONFIGURED`), background worker production deployment (`NOT DEPLOYED`), physical BLE tag testing (`NOT VERIFIED`), external email/SMS/push delivery (`NOT_CONFIGURED`).

### Phase 9 Final Quality Review
- Added real CSV formula-injection neutralization test (`GET /api/v1/reports/asset-register?format=csv` neutralizing `=CMD|' /C calc'!A0` to `'=CMD...`), notification preference mandatory-safety bypass test, and Field Worker `403` export test.
- Added `'notifications.html'` to `fwAllowedPages` in `client/js/shell.js` after Chromium verification caught Field Workers being redirected back to `field.html`.
- Verified **15/15 SQLite suites**, Python gateway tests (**4/4 OK**), `npm audit --omit=dev` (**0 vulnerabilities**), and Chromium `/pages/notifications.html` workflow (**0 console/CSP/HTTP errors**).
- PostgreSQL runtime validation, cloud object storage, background worker production scheduling, external email/SMS/push delivery, and physical BLE tag validation remain pending/unconfigured.


## Phase 10A — Comprehensive Integration, Security & Quality Validation (2026-12-12)
- Added `tests/phase10a_e2e_integration.test.js` (24-step cross-module E2E flow covering Phases 1–9 + measured API timings + cross-org isolation).
- Executed all **16 / 16 SQLite test suites** (`TOTAL_FAILED=0`), Python `MyAsset Connect` unit tests (`4/4 OK`, `0.078s`), `npm audit --omit=dev` (`0 vulnerabilities`), tracked-file secret scan (`300` files, `0` leaks), and static SQLite/PG migration parity check (`11` SQLite, `10` PG, `0` SQLite-isms in `migrations_pg`).
- Documented inventory, test matrix, timings, defect register, and production blockers in `docs/v2/PHASE_10A_VALIDATION_REPORT.md`.
- PostgreSQL runtime validation, cloud object storage, production worker scheduling, external notification delivery, physical BLE validation, and gateway process supervision remain **blocked / unconfigured**.
- No GitHub push, merge to `main`, or deployment performed.


## Phase 10B — PostgreSQL 16 Installation & Runtime Validation (2026-12-12)
- Verified isolated PostgreSQL `16.16` on `127.0.0.1:5433` (`scram-sha-256`, tightened `listen_addresses` from `*` to `127.0.0.1`), least-privilege `myasset_test` role, and `myasset_v2_test` DB. Credentials stored strictly in Git-ignored `.env.test.local` (restricted ACL).
- Applied all **10 PostgreSQL migrations (`001`–`010`)** cleanly (`59` tables, `5` roles).
- Fixed **3 real PG defects**: `P10B-00` (`buildPgSslConfig` strict URL loopback check + `rejectUnauthorized: true` default for remote TLS), `P10B-01` (`RETURNING organization_id as id` for `organization_configs`), and `P10B-02` (boolean conversion for `safety_clearance_required` & `is_safety_hazard` / `requires_safety_clearance` in `maintenance.service.js` and `database.js`).
- Verified `tests/phase10b_postgres_validation.test.js` (**100% PASS** incl. concurrent checkout/verification and 2-process `pg_advisory_xact_lock` worker lease), **18/18 SQLite suites**, **4/4 Python tests**, and **`0` npm prod vulnerabilities**.
- Report written to `docs/v2/PHASE_10B_POSTGRESQL_VALIDATION_REPORT.md`. Committed locally on `v2-dev` (**no push, no merge to `main`, no deploy**).


## Phase 10C — Production Readiness & Infrastructure Validation (2026-12-12)
- Added `/api/ready` readiness probe and safe `X-Request-Id` correlation header in `server/server.js`.
- Added `UnconfiguredRemoteStorageProvider` fail-closed guard (`503 LIVE_STORAGE_NOT_CONFIGURED`) in `server/services/storage.service.js` so serverless production never silently writes evidence to ephemeral local disk.
- Updated `.env.example` with sanitized Phase 10C placeholders.
- Added `tests/phase10c_readiness.test.js` (readiness, correlation ID, malformed JSON, storage cross-org/traversal, fail-closed prod storage & TLS).
- Rehearsed non-destructive `pg_dump -Fc` + `pg_restore --list` on PostgreSQL `16.16` (`myasset_v2_test`: exit `0`, `278,723` bytes, `660` TOC lines, `59` `TABLE public` entries).
- Created `PHASE_10C_PRODUCTION_READINESS_REPORT.md`, `PRODUCTION_DEPLOYMENT_PLAYBOOK.md`, `BACKUP_AND_RECOVERY.md`, and `ENVIRONMENT_CONFIGURATION.md`.
- Decision: `READY_WITH_DOCUMENTED_LIMITATIONS` (managed prod PG + live private cloud object storage + prod worker scheduler required before go-live). Committed locally on `v2-dev` (**no push, no deploy, no Phase 11**).


## Phase 11A — Production Deployment Preparation (2026-12-12)
- Implemented zero-dependency AWS SigV4 `S3CompatibleStorageProvider` in `server/services/storage.service.js` (Cloudflare R2 / AWS S3 / MinIO compatible, SSRF endpoint validation, cross-org key check before remote call, zero public URLs, `NOT_LIVE_VERIFIED`).
- Added `tests/phase11a_storage_and_pilot.test.js` (mock R2 contract, SigV4 header check, SSRF, cross-org, traversal, factory selection, `vercel.json` routing) — **PASS**.
- Verified 2026 official provider limits (Vercel Hobby 4.5 MB body cap, Neon Free 1 GB/100 CU-hrs, Cloudflare R2 Free 10 GB/$0 egress).
- Created `PHASE_11A_DEPLOYMENT_PREPARATION_REPORT.md`, `PROVIDER_SELECTION_AND_COSTS.md`, `PRIVATE_EVIDENCE_STORAGE_SETUP.md`, and `PRIVATE_PILOT_TEST_PLAN.md`; updated `.env.example`.
- Committed locally on `v2-dev` (**no push, no deploy, no cloud resources created, no Phase 11B**).


## Phase 11B — Neon PG 18.7 Staging & V2 Env Isolation (2026-12-14)
- Verified Neon Free project `my asset` (`quiet-mouse-00379226`, AWS Singapore `ap-southeast-1`, `neondb`, **PostgreSQL 18.7**); applied migrations `001`–`010` (`59` tables, `5` roles, `191` FKs, `113` indexes), passed `tests/phase11b_neon_validation.test.js` and manual `evaluator-worker.js --once`.
- Implemented fail-closed V2 env isolation (`server/config/envIsolation.js`) wired into `auth.config.js`, `postgres.js`, `database.js`, and `migrate_pg.js` so Preview / `v2-dev` deployments require `MYASSET_V2_STAGING=true`, `MYASSET_V2_POSTGRES_URL`, and `MYASSET_V2_COOKIE_SECRET` with zero fallback to legacy V1 variables.
- Added `tests/phase11b_env_isolation.test.js` (`10/10` PASS); **21/21 SQLite suites**, **2/2 PG 16 suites**, **1/1 Neon PG 18.7 suite**, **4/4 Python tests**, **`0` prod npm vulnerabilities**.
- Committed locally on `v2-dev` (**no push, no deploy, V1 Production untouched**).
