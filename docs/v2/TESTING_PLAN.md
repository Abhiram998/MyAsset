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
