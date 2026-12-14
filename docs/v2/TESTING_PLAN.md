# MyAsset V2.0 — Testing Plan & Verified Results

---

## 1. Phase 0.5 Verified Baseline Execution Results

### A. SQLite Integration Test Suite (`node tests/api.test.js`)
- **Database:** Isolated temporary SQLite (`myasset.baseline_test.sqlite`), Node.js `v24.22.3`.
- **Result:** **Exited with code `0`** across all **21 sections** (`0`, `1`, `1.1`, `2`–`20`).
- **Caveat Observed:** `tests/api.test.js` manually seeds `roles` in Section 0 before testing `/auth/register`, masking a real out-of-the-box failure on an unseeded SQLite database. It also does not test cross-org spoofing (`...req.body`), `toggleChecklistItem` IDOR, `FIELD WORKER` task self-approval, or UI/CSP execution.

### B. Browser Smoke Testing (`http://localhost:3000`, Isolated `myasset.smoke_test.sqlite`)
1. **Unseeded Fresh SQLite DB Test:**
   - **FAIL:** `POST /api/v1/auth/register` returned **HTTP 400 `{"error":"FOREIGN KEY constraint failed"}`** because SQLite migrations do not seed the `roles` table (`UserRepository.createOrganizationWithAdmin` falls back to `roleId = 1` when `roles` is empty).
   - **Finding:** Navigating unauthenticated to `/pages/overview.html` fired premature `401` requests to `/api/v1/assets` and `/api/v1/activity` before `shell.js` completed session verification.
2. **Seeded SQLite DB Test (`seed.js`) — Admin & All 5 Roles:**
   - **Registration / Login / Logout:** Passed via API/UI (`201` on register, though `POST /api/v1/auth/register` fired twice in browser network log; `200` on login/logout).
   - **Critical Systemic UI Failure (CSP `script-src-attr 'none'`):** Helmet's default `script-src-attr 'none'` blocks inline `onclick`/`onchange`/`onsubmit`/`onkeyup` attributes across all pages (`assets.html`, `locations.html`, `assignments.html`, `maintenance.html`, `requests.html`, `alerts.html`, `reports.html`, `settings.html`, `admin.html`, `employees.html`, `field.html`), rendering modal triggers, tabs, and filter pills non-functional in the browser.
   - **Additional Observed Browser/Page Bugs:**
     - `admin.html`: Uncaught `ReferenceError: escapeHtml is not defined` on load (`admin.html:297`).
     - `admin.html?view=today`: Sidebar `"Today"` link opens `Administration Center` for `ADMIN`, `OPERATIONS MANAGER`, `SITE / CREW SUPERVISOR`, and `MAINTENANCE STAFF`; Maintenance Staff receives two **HTTP 403** errors (`/api/v1/users/roles`, `/api/v1/users`) and `"Failed to load users"`.
     - `field.html`: Requests **`GET /api/v1/auth/me` -> HTTP 404 Not Found**; header stays placeholder (`FW / Field Worker`), back link overlaps timestamp, and inline `onclick` controls are CSP-blocked.
     - `settings.html`: `#settingOrgName` loads blank despite `GET /api/v1/settings` returning `company_name`; clicking Save Profile triggers a native GET reload.
     - `maintenance.html`: Renders stale `"Loading maintenance data..."` row alongside empty state and displays hardcoded `"September 2026"` mock calendar entries.
     - `reports.html`: `Export CSV Reports` dropdown menu is empty/non-interactive in DOM.
     - `/pages/zones.html`: Returns **HTTP 404**.

### C. PostgreSQL Integration Suite (`node tests/postgres.test.js`)
- **Execution Status:** **PENDING / NOT EXECUTED** (no `POSTGRES_URL` / `DATABASE_URL` configured in local dev environment).
- **Static Inspection Note:** `tests/postgres.test.js` contains two invalid test routes: `POST /api/v1/assets/:id/archive` (actual: `DELETE /api/v1/assets/:id`) and `POST /api/v1/alerts/:id/resolve` (actual: `PATCH /api/v1/alerts/:id/resolve`).

### D. Physical BLE Hardware Tests
- **Execution Status:** **NOT EXECUTED** (Phase 8 software + simulation must precede physical iBeacon tag/range validation).

---

## 2. Phase 1 Mandatory Regression Test Matrix
Every Phase 1 change requires automated positive and negative tests covering:
1. Missing `COOKIE_SECRET` startup failure in production mode; 12+ char password enforcement & long passphrase (>72 bytes) verification.
2. Strict CORS origin rejection in production; CSRF rejection on cookie-authenticated mutations without valid CSRF token.
3. Tenant spoofing prevention (`organization_id`, `created_by_id`, `employee_id` in request body ignored/rejected) and cross-org FK validation (`zone_id`, `asset_type_id`, `asset_id`, `location_id`).
4. IDOR & role-scope negative tests: `toggleChecklistItem`, `maintenance.updateRequestStatus`, `FIELD WORKER` blocked from `VERIFICATION -> COMPLETED`, `MAINTENANCE STAFF` blocked from `assignments/:id/return`, Supervisor zone scoping on alerts/employees/reports.
5. Session revocation (`is_active = false`, `token_version` increment on role change -> immediate `401`).
6. Unseeded SQLite fresh-database `POST /api/v1/auth/register` succeeds (`201`) without manual `seed.js`; `ReportRepository.getZoneUtilization` succeeds for Supervisors; CSV formula neutralization; Playwright/headless CSP & button click verification across core pages.


---

## 3. Phase 1 Verified Results (SQLite & Browser)

- **Automated SQLite Regression Suites (All Exit 0):**
  - `tests/phase1_1_auth.test.js` — Auth secrets, 12-char passwords, >72-byte passphrases, legacy bcrypt compatibility, unseeded registration, role-change session revocation, deactivation, last-admin protection.
  - `tests/phase1_2_security.test.js` — CSV formula neutralization, strict CORS, CSRF double-submit + Origin validation, malformed JSON handling.
  - `tests/phase1_3_4_authz.test.js` — Multi-org tenant isolation, FK ownership validation, IDOR fixes, Worker self-approval block, Maintenance Staff return block, Supervisor scoping.
  - `tests/phase1_6_db.test.js` — Clean & V1-to-V2 migrations, async transaction rollback & serialization, concurrent checkout race protection (`201` + `409`), `getZoneUtilization`, SQLite/PG schema parity check.
  - `tests/phase1_7_audit.test.js` — Server-derived actor/org audit logs, sensitive field stripping, append-only SQLite triggers, role & cross-org restrictions.
  - `tests/phase1_8_config.test.js` — Org config defaults, module dependency validation, policy/preset validation, cross-org isolation, approval contract self-approval rejection.
  - `tests/api.test.js` — Full V1 integration suite (21 sections) passing.
- **Browser Verification:** 13-step Chromium verification under strict CSP (`script-src 'self'`, `script-src-attr 'none'`) passed with 0 console errors, 0 CSP violations, and 0 failed network requests.
- **PostgreSQL Suite:** Still **PENDING / NOT EXECUTED** (no isolated PostgreSQL test instance configured).


---

## 4. Phase 2 Final Verified Results (SQLite & Browser)
- **Automated SQLite Regression Suites (All Exit 0):**
  - `tests/phase1_1_auth.test.js`, `tests/phase1_2_security.test.js`, `tests/phase1_3_4_authz.test.js`, `tests/phase1_6_db.test.js`, `tests/phase1_7_audit.test.js`, `tests/phase1_8_config.test.js`, `tests/phase2_roles_delegation.test.js`, `tests/api.test.js`.
- **Phase 2 Regression Coverage:** Concurrent last-admin deactivation, all 4 Operations Manager fallback scenarios (`NO_ELIGIBLE_OPERATIONS_MANAGER`, single-manager `OPS_MANAGER_FALLBACK`, multi-manager `RESPONSIBILITY_ASSIGNMENT_REQUIRED`, explicit `ASSIGNED_OPERATIONS_MANAGER`), Supervisor zone-scoped verification vs unassigned exclusion, scoped delegation + expiry + revocation + role-change/deactivation invalidation, Worker self-approval block (`403`), cross-org isolation, and role display names.
- **Browser Verification:** 5-role end-to-end Chromium verification + focused `locations.html` Supervisor/Manager assignment, removal, multi-manager ambiguity banner, and role label configuration passed with 0 console errors, 0 CSP violations, and 0 unexpected 4xx/5xx responses.
- **PostgreSQL Suite:** **PENDING / NOT EXECUTED** (no isolated PostgreSQL test instance configured).

---

## 5. Phase 3 Verified Results (SQLite & Browser)
- **Automated SQLite Regression Suites (All Exit 0):**
  - `tests/phase1_1_auth.test.js`, `tests/phase1_2_security.test.js`, `tests/phase1_3_4_authz.test.js`, `tests/phase1_6_db.test.js`, `tests/phase1_7_audit.test.js`, `tests/phase1_8_config.test.js`, `tests/phase2_roles_delegation.test.js`, `tests/phase3_universal_assets.test.js`, `tests/api.test.js`.
- **Phase 3 Regression Coverage:** Category & custom attribute CRUD, duplicate category rejection (`409`), non-empty category delete protection (`409`), required & typed (`TEXT`, `NUMBER`, `DATE`, `BOOLEAN`, `SELECT`) attribute validation (`400`), historical attribute snapshot preservation, independent lifecycle/condition/allocation states, unsafe & retired allocation blocking (`409`), documented clearance reason enforcement when clearing `UNSAFE -> SERVICEABLE` (`400` without reason), `restore()` preservation of `UNSAFE`/`IN_MAINTENANCE` restrictions, active assignment/reservation retirement blocking (`409`), simultaneous overlapping reservation race (`201` + `409`), simultaneous checkout vs reservation race (`201` + `409`), repeat cancellation (`200` + `409`), expired reservation non-blocking, concurrent double-checkout race protection (`201` + `409`), custody return with `condition_at_return` & `discrepancy_reported`, duplicate return blocking (`409`), independent `jsQR` SVG QR decode verification (5–88 char payloads) & permission-checked lookup (`404` cross-org & unassigned worker), unified asset history (`assignments`, `reservations`, `activity`, `auditLogs`), and Supervisor zone scoping.
- **Browser Verification:** 5-role Chromium verification on desktop & mobile (`390x844`) across `assets.html`, `asset-details.html`, `assignments.html`, `locations.html`, `employees.html`, and `admin.html` — including category/attribute creation, dynamic asset form, QR SVG label & modal, reservations & cancellation, checkout & unsafe custody return, Maintenance Staff condition recovery, and Field Worker mobile read-only layout — passed with **0 console errors, 0 CSP violations, and 0 HTTP 4xx/5xx errors** after final fixes.
- **PostgreSQL Suite:** **PENDING / NOT EXECUTED** (no isolated PostgreSQL test instance configured).

---

## 6. Phase 4 Verified Results (SQLite & Browser)
- **Automated SQLite Regression Suites (All 10 Exit 0):**
  - `tests/api.test.js`, `tests/phase1_1_auth.test.js`, `tests/phase1_2_security.test.js`, `tests/phase1_3_4_authz.test.js`, `tests/phase1_6_db.test.js`, `tests/phase1_7_audit.test.js`, `tests/phase1_8_config.test.js`, `tests/phase2_roles_delegation.test.js`, `tests/phase3_universal_assets.test.js`, `tests/phase4_workforce_attendance.test.js`.
- **Phase 4 Regression Coverage:** Teams & lead memberships, duplicate team block (`409`), Supervisor zone-scoped team management, day & overnight shifts (`22:00`–`06:00`), overnight post-midnight matching & late-minute calculation, IANA timezone & DST transition checks (`Asia/Kolkata`, `America/New_York` spring-forward/fall-back), shift overlap conflict block (`409`), simulated GPS geofencing (inside `VERIFIED`, boundary margin `PENDING_REVIEW`, outside `REJECTED` `403`, invalid coords `400`, low accuracy `PENDING_REVIEW` without misconduct classification), future timestamp block (`400`), duplicate check-in/out blocks (`409`), break duration & recorded minutes calculation, `supervisor_confirmed` & `shift_based` modes, offline `/attendance/sync` batching with idempotency deduplication & stale (>7d) `PENDING_REVIEW` enforcement, deactivated user sync block (`401`), Supervisor `getSessionEvents` zone-scope enforcement (`403`), Worker correction self-approval block (`403`), multi-manager `RESPONSIBILITY_ASSIGNMENT_REQUIRED` (`409`), Supervisor/Ops correction approval & rejection + audit, remote workforce `/overview`, and cross-org isolation.
- **Browser Verification:** 5-role Chromium verification on desktop (`1280x800`) and mobile (`390x844`) across `login.html`, `locations.html`, `settings.html`, `employees.html`, `field.html`, and `maintenance.html` passed with **0 console errors and 0 CSP violations**. Under `gps_verified` mode on `field.html`, live browser geolocation correctly rejected an outside-geofence check-in (`403 Forbidden`, `"Outside location geofence..."`); browser geolocation coordinate spoofing (`setGeolocation`) is unsupported in the sandboxed webview, so inside-geofence browser check-in remains verified via API tests rather than spoofed browser GPS.
- **PostgreSQL & Physical Smartphone GPS:** **PENDING / NOT EXECUTED** (PostgreSQL awaits isolated PG test DB; physical smartphone outdoor GPS field testing remains separate).

---

## 7. Phase 5 Verified Results (SQLite & Browser)
- **Automated SQLite Regression Suites (All 11 Exit 0):**
  - `tests/api.test.js`, `tests/phase1_1_auth.test.js`, `tests/phase1_2_security.test.js`, `tests/phase1_3_4_authz.test.js`, `tests/phase1_6_db.test.js`, `tests/phase1_7_audit.test.js`, `tests/phase1_8_config.test.js`, `tests/phase2_roles_delegation.test.js`, `tests/phase3_universal_assets.test.js`, `tests/phase4_workforce_attendance.test.js`, `tests/phase5_work_orders_verification.test.js`.
- **Phase 5 Regression Coverage:** Work order creation, work-type & zone validation, `UNSAFE` asset allocation block (`409`), Supervisor zone-scoped task distribution (`403` outside zone), private multipart evidence upload (blocked `.exe` `400`, spoofed PNG magic bytes `400`, >5MB `413`, valid PNG `201`), private authorized download (`X-Content-Type-Options: nosniff`, cross-org `404`, unrelated worker `403`), configurable verification checks (checklist/notes/photo/QR), submission attempt snapshots, Worker self-verification block (`403`), Bay-2 Supervisor block (`403`/`404`), correction request & resubmission (`attempt_number: 2`), concurrent double-verification (`200` + `409`), derived work-order completion (`COMPLETED`, `100%`), hold/cancel reason validation (`400`), deadline extension exception approval, offline `/tasks/offline-sync` idempotency (`SYNCED` + `DUPLICATE`), and cross-org isolation.
- **Browser Verification:** 5-role Chromium verification on desktop (`1280x800`) and mobile (`390x844`) across `work-orders.html`, `field.html` (real `evidence_sample.png` file selection & upload, checklist completion, submission), `locations.html`, and `maintenance.html` passed all 7 steps with **0 console errors, 0 CSP violations, and 0 unexpected HTTP 4xx/5xx responses**.
- **PostgreSQL Safe Local Testing Plan (Pending Execution):**
  1. Provision an isolated disposable PostgreSQL 16 instance locally (e.g., official `Postgres.PostgreSQL.16` via `winget` or local container `docker run --name myasset-pg-test -e POSTGRES_PASSWORD=myasset_local_test -e POSTGRES_DB=myasset_test -p 5433:5432 -d postgres:16-alpine`).
  2. Set `POSTGRES_URL=postgres://postgres:myasset_local_test@127.0.0.1:5433/myasset_test` in an isolated test shell (never production `.env`).
  3. Run `npm run db:migrate:pg` and `node tests/postgres.test.js`, plus run `phase1_6_db.test.js` and `phase5_work_orders_verification.test.js` against `POSTGRES_URL` to verify PG DDL parity (`001`–`007`).

### Phase 5 Final Quality Review Run
- **SQLite Regression Suites:** 11/11 suites passed (`api.test.js`, `phase1_1`–`phase1_8`, `phase2_roles_delegation`, `phase3_universal_assets`, `phase4_workforce_attendance`, `phase5_work_orders_verification` with expanded concurrency, upload security, offline sync, and resource conflict checks).
- **Dependency Audit:** `npm audit --omit=dev` reported `0` vulnerabilities.
- **5-Role Browser Verification (Chromium):** Passed across Ops Manager, Supervisor, Field Worker (mobile `390x844` + real PNG upload + correction/resubmit), Maintenance Staff, and Admin with `0` console errors and `0` CSP violations.
- **PostgreSQL Runtime Testing:** Still **PENDING / NOT EXECUTED** (requires isolated local PostgreSQL instance/container without paid cloud provisioning).

### Phase 6 Implementation Test Run
- **SQLite Suites:** **12/12 passed** (`api.test.js`, `phase1_1`–`phase1_8`, `phase2_roles_delegation`, `phase3_universal_assets`, `phase4_workforce_attendance`, `phase5_work_orders_verification`, and new `phase6_maintenance_transfers.test.js`).
- **Browser Check (Chromium):** Verified `/pages/transfers.html` (`TRF-0001`: `REQUESTED` → `APPROVED` → `IN_TRANSIT` → `COMPLETED`) with `0` console errors and `0` CSP violations. Added `GET /api/v1/transfers/destination-zones` after finding Supervisors only saw assigned zones in `/api/v1/zones`.
- **PostgreSQL Runtime Check:** **PENDING / BLOCKED** — `docker`, `podman`, `psql`, and `postgres` are not installed in this Windows environment; no system software was installed without approval.

### Phase 6 Final Quality Review Run
- **SQLite Suites:** **12/12 passed** (including expanded `phase6_maintenance_transfers.test.js` testing return safety-lock preservation, concurrent double `CLEARED` inspections, expired transfer dispatch blocking, and minimal org-scoped `/destination-zones`).
- **Dependency Audit:** `npm audit --omit=dev` reported **0 vulnerabilities**.
- **PostgreSQL Static Dialect Check:** `008_phase6_maintenance_transfers.sql` uses PostgreSQL-native `SERIAL`, `TIMESTAMPTZ`, `NUMERIC(12,2)`, and `BOOLEAN DEFAULT FALSE` (zero SQLite-only keywords). Runtime execution remains **PENDING / BLOCKED** until local Docker/PostgreSQL 16 is approved/installed.
- **Browser Check (Chromium, 5 Roles):** Supervisor requested `TRF-0001` to `Main Plant — Zone South`, Ops approved → dispatched → received (`COMPLETED`), Maintenance Staff loaded `/pages/maintenance.html`, Field Worker loaded `/pages/field.html` (`390x844`), Admin verified oversight on `/pages/transfers.html` — `0` console errors, `0` CSP violations, `0` unexpected HTTP errors.

### Phase 6.5 Maintenance UI Verification Run
- **End-to-End Chromium (6 Accounts / 5 Roles):** Passed full hazardous-fault lifecycle (`p65sup` report hazard → `p65ops` approve/assign + 30d recurring schedule → `p65maint1` diagnosis/labor `$100`/external `$25`/part `Seal Ring 2×$15 = $30` (`USD 155.00`) → `REPAIR_COMPLETED` lock preserved → `p65maint1` self-clear blocked `403` → `p65maint2` `FAILED` inspection returns `IN_PROGRESS` → `p65maint1` rework → `p65maint2` `CLEARED` unlocks `SERVICEABLE` → `p65fw` mobile `390x844` → `p65admin` oversight). `0` console errors, `0` CSP violations, `0` unexpected HTTP errors.
- **SQLite Suites:** Re-run after final backend fixes (`12/12` expected green).
- **PostgreSQL Runtime Validation:** Still **PENDING / BLOCKED** (Docker/Podman/`psql` not installed locally).

### Phase 7 Operational Monitoring Verification Run
- **SQLite Suites:** **13/13 passed** (`api.test.js`, `phase1_1`–`phase1_8`, `phase2_roles_delegation`, `phase3_universal_assets`, `phase4_workforce_attendance`, `phase5_work_orders_verification`, `phase6_maintenance_transfers`, and new `phase7_monitoring_dashboards.test.js`).
- **Dependency Audit:** `npm audit --omit=dev` → **0 vulnerabilities**.
- **Browser Verification (Chromium):** Admin (`1 unsafe` / `1 overdue`, `Attention Queue (2)`, `↻ Refresh`, `Run Evaluator` -> `1 new alert(s)`), Supervisor (`Zone North` only: `0 unsafe` / `1 overdue`, `Run Evaluator` hidden), Maintenance Staff (`overview.html`), Field Worker (`field.html` @ `390x844`) — `0` console errors, `0` CSP violations, `0` unexpected HTTP errors.
- **PostgreSQL Runtime Testing:** Still **PENDING / BLOCKED**.

### Phase 7 Final Quality Review Run
- **SQLite Suites:** **13/13 passed** (including expanded `phase7_monitoring_dashboards.test.js` testing concurrent double evaluation deduplication and Supervisor `attendance_sessions.zone_id` scoping for pending attendance corrections).
- **Dependency Audit:** `npm audit --omit=dev` → **0 vulnerabilities**.
- **PostgreSQL Runtime Validation:** Still **PENDING / BLOCKED** (Docker, Podman, `psql`, and `postgres` not installed locally).

### Phase 8 BLE Monitoring Verification Run
- **Python Unit Tests (`MyAsset Connect`):** `Ran 2 tests in 0.051s — OK` (bounded SQLite queue deduplication, ack, oldest-row pruning).
- **SQLite Suites:** **14/14 passed** (`api.test.js`, `phase1_1`–`phase1_8`, `phase2_roles_delegation`, `phase3_universal_assets`, `phase4_workforce_attendance`, `phase5_work_orders_verification`, `phase6_maintenance_transfers`, `phase7_monitoring_dashboards`, and new `phase8_ble_monitoring.test.js`).
- **Dependency Audit:** `npm audit --omit=dev` → **0 vulnerabilities**.
- **Browser Check (Chromium):** Admin enrolled `GW-001` (one-time `macgw_...` modal), registered `IBEACON-TEST1` linked to `Laser Scanner 8`, revoked `GW-001`; Ops Manager confirmed `+ Enroll Gateway` hidden while tag remained visible. `0` console errors, `0` CSP violations, `0` unexpected HTTP errors.
- **Physical BLE Hardware Testing:** **NOT VERIFIED** (simulation and unit tests only; no compatible physical BLE tag hardware tested).
- **PostgreSQL Runtime Testing:** Still **PENDING / BLOCKED**.

### Phase 8 Final Quality Review Run
- **Python `MyAsset Connect` Tests:** `Ran 4 tests in 0.067s — OK` (dedup, ack, restart persistence, bounded eviction, token validation, network/503/429/401/200 flush behavior).
- **SQLite Suites:** **14/14 passed** (including expanded `phase8_ble_monitoring.test.js`).
- **Dependency Audit:** `npm audit --omit=dev` → **0 vulnerabilities**.
- **Physical BLE Hardware Testing:** **NOT VERIFIED**. **PostgreSQL Runtime Testing:** **PENDING / BLOCKED**.

### Phase 9 Automation & Notifications Verification Run
- **Python Gateway Tests:** `Ran 4 tests in 0.075s — OK`.
- **SQLite Suites:** **15/15 passed** (`api.test.js`, `phase1_1`–`phase1_8`, `phase2_roles_delegation`, `phase3_universal_assets`, `phase4_workforce_attendance`, `phase5_work_orders_verification`, `phase6_maintenance_transfers`, `phase7_monitoring_dashboards`, `phase8_ble_monitoring`, and new `phase9_automation_notifications_reports.test.js`).
- **Dependency Audit:** `npm audit --omit=dev` → **0 vulnerabilities**.
- **PostgreSQL Runtime Testing:** Still **PENDING / BLOCKED**. **Physical BLE Hardware:** **NOT VERIFIED**.

### Phase 9 Final Quality Review Run
- **Python Gateway Tests:** `Ran 4 tests in 0.075s — OK`.
- **SQLite Suites:** **15/15 passed** (including expanded CSV formula-injection and mandatory-notification preference bypass tests).
- **Dependency Audit:** `npm audit --omit=dev` → **0 vulnerabilities**.
- **Browser Check (Chromium):** Admin ran worker → `SAFETY RESTRICTION` + `RESPONSIBILITY UNRESOLVED` notifications (`COMPLETED`), acknowledged safety notice, marked remaining read → `0 unread`, added `EMAIL` scheduled report (`Status: NOT_CONFIGURED`), `0` console/CSP/HTTP errors. Fixed `fwAllowedPages` in `shell.js` to allow Field Workers access to `/pages/notifications.html`.


## Phase 10A — Cross-Module E2E Integration & Full Regression (2026-12-12)
- **New suite:** `tests/phase10a_e2e_integration.test.js` — 24-step cross-module E2E across Phases 1–9 (org registration, 5 roles, zones, attendance `POST /api/v1/attendance/events`, asset + QR, reservation, checkout, work order + task + PNG evidence + submit + self-verify block + correction + resubmit + verify, safety hazard lock + bypass block + return-while-locked + repair + self-clear block + independent clearance, transfer Alpha→Beta, BLE gateway/tag/observation, monitoring summary, worker run, notifications, formula-safe CSV export, cross-org isolation). Fixed initial test route draft (`/attendance/check-in` → `/attendance/events`).
- **Results:** **16 / 16 SQLite suites passed** (`TOTAL_FAILED=0`); Python `MyAsset Connect`: **4 / 4 passed** (`0.078s`); `npm audit --omit=dev`: **0 vulnerabilities**; secret scan: **0 leaks** across 300 tracked files.
- **Measured timings (SQLite, single-org):** `ble_ingest` 1.63–1.74 ms, `monitoring_summary` 4.04–4.98 ms, `work_orders_list` 1.56–1.92 ms, `assets_list` 1.74–1.95 ms, `maintenance_list` 1.47–1.57 ms, `transfers_list` 1.17–1.21 ms, `worker_run` 3.52–3.57 ms, `notifications_list` 1.48–1.60 ms, `csv_export` 1.90–2.21 ms.
- **Pending:** PostgreSQL runtime validation (`tests/postgres.test.js` & `migrations_pg/001`–`010`) remains blocked because Docker/Podman/PostgreSQL are not installed locally.


## Phase 10B — PostgreSQL 16.16 Runtime Validation (2026-12-12)
- **New suite:** `tests/phase10b_postgres_validation.test.js` (auto-skips cleanly if `POSTGRES_URL` / `.env.test.local` is absent; refuses to run against any target other than `myasset_test@127.0.0.1:5433/myasset_v2_test`).
- **Results:** PG `16.16` migrations `001`–`010` PASS (`59` tables); full V2 API integration + concurrent checkout/verification + safety clearance + transfer authz-before-state + BLE dup suppression + cross-org isolation + 2-process `pg_advisory_xact_lock` worker lease **PASS**.
- **Legacy `tests/postgres.test.js`:** Updated for CSRF & idempotent org lookup; Steps 1–7 (auth, isolation, asset CRUD/history) PASS; deprecated V1 `/archive` route returns `404`.
- **Regressions:** **18/18 SQLite suites PASS**, **4/4 Python tests PASS**, **`0` prod npm vulnerabilities**.


## Phase 10C — Production Readiness & Storage Contract Validation (2026-12-12)
- **New suite:** `tests/phase10c_readiness.test.js` — PASS (`/api/health`, `/api/ready`, `X-Request-Id` sanitization, malformed JSON `400`, `LocalEvidenceStorageProvider` cross-org/traversal blocks, `UnconfiguredRemoteStorageProvider` `503 LIVE_STORAGE_NOT_CONFIGURED`, prod TLS).
- **Backup rehearsal:** `pg_dump -Fc` + `pg_restore --list` on PG `16.16` (`myasset_v2_test`): exit `0`, `278,723` bytes, `660` TOC lines, `59` tables verified.


## Phase 11A — S3/R2 Private Storage Contract & Vercel Entry (2026-12-12)
- **New suite:** `tests/phase11a_storage_and_pilot.test.js` — PASS (SigV4 R2/S3 mock PUT/GET/DELETE, SSRF endpoint blocks, cross-org/traversal rejection before remote call, upload validation, factory fail-closed checks, `vercel.json` & `api/index.js` sanity).
- **Status:** `S3CompatibleStorageProvider` remains `NOT_LIVE_VERIFIED` until tested against an actual private bucket in Phase 11B.


## Phase 11B — Neon PG 18.7 & V2 Env Isolation (2026-12-14)
- **New suites:** `tests/phase11b_env_isolation.test.js` (**10/10 PASS**), `tests/phase11b_neon_validation.test.js` (**100% PASS** on Neon PostgreSQL `18.7`).
- **Full regression:** **21/21 SQLite suites PASS**, **2/2 local PG 16.16 suites PASS**, **1/1 Neon PG 18.7 suite PASS**, **4/4 Python tests PASS**, **`npm audit --omit=dev`: 0 vulnerabilities**.
