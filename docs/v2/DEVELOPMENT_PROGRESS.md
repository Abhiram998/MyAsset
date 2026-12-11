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
| **Phase 5** | **Next (Pending Approval)** | Work Orders, Task Distribution, Configurable Work Verification & Offline Sync. |
| **Phases 4–11** | **Planned** | Workforce/GPS attendance, work orders/verification/offline, maintenance/transfers, remote monitoring, BLE & `MyAsset Connect`, requests/notifications/reports, full QA, deployment. |

---

## Recovery & Backup Notes
- Original extracted ZIP archive preserved untouched at `C:\Users\Abhi\Downloads\MyAsset-main\MyAsset-main` (verified 0 content differences vs `origin/main` after LF/CRLF normalization).
- Local tag `v1-baseline` marks the unmodified upstream starting point.
- Local `.env` and SQLite databases (`server/db/myasset.sqlite`) are excluded via `.gitignore`.
