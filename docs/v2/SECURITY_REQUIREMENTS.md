# MyAsset V2.0 — Security Requirements & Remediation Plan

---

## 1. Known Baseline Security Findings (Verified in Phase 0 / 0.5)

| ID | Severity | Vulnerability & Verified Location | Target Fix Phase |
|---|---|---|---|
| **SEC-01** | **Critical** | **Hardcoded JWT Fallback Secret:** `process.env.COOKIE_SECRET \|\| 'fallback_secret'` in `server/middleware/auth.js` and `server/services/auth.service.js`. | Phase 1 |
| **SEC-02** | **Critical** | **Client Identity / Tenant Spoofing (`...req.body`):** Spreading `req.body` after `organization_id` / `created_by_id` / `employee_id` in `asset.controller.js`, `task.controller.js`, and `activity.controller.js`. | Phase 1 |
| **SEC-03** | **Critical** | **Cross-Tenant & Scope IDORs:** `TaskController.toggleChecklistItem` (no org/task check), `MaintenanceRepository.getRequestById` (no `organization_id` check), missing ownership validation for referenced foreign keys (`zone_id`, `asset_type_id`, `asset_id`, `location_id`), unblocked `AssignmentController.returnAsset` for `MAINTENANCE STAFF`, missing Supervisor scoping on alerts/employees/reports, and `FIELD WORKER` able to transition tasks `VERIFICATION -> COMPLETED`. | Phase 1 |
| **SEC-04** | **High** | **Permissive Production CORS:** `origin: true` with `credentials: true` in `server/server.js` when `ALLOWED_ORIGIN` is unset in production. | Phase 1 |
| **SEC-05** | **High** | **No Session Revocation or Account Deactivation:** `users` lacks `is_active` and `token_version`; role changes or deactivated users retain valid 8h JWTs. | Phase 1 |
| **SEC-06** | **High** | **Systemic CSP Breakage & XSS Risks:** Helmet CSP blocks inline `script-src-attr 'none'` (breaking existing UI buttons), while `admin.html` (`escapeHtml` undefined + unescaped renders), `activity.html`, `locations.html`, `assignments.html`, `assets.html`, `field.html`, and `maintenance.html` mix unescaped/inline JS interpolation. | Phase 1 |
| **SEC-07** | **Medium** | **Missing CSRF Protection, Error Leakage & CSV Injection:** State-changing cookie routes lack CSRF tokens; `server.js` leaks DB `err.message` in prod and controllers expose `error.message`; CSV exports lack formula-prefix neutralization (`=`, `+`, `-`, `@`). | Phase 1 |
| **SEC-08** | **Medium** | **Password Policy & Bcrypt 72-Byte Limit:** Current minimum is 6 characters; bcrypt silently truncates inputs >72 bytes unless handled (e.g., SHA-256 pre-hash or explicit byte-length validation/handling). | Phase 1 |
| **SEC-09** | **Medium** | **Concurrency & Transaction Safety:** `AssignmentRepository.checkout` checks availability outside the transaction; SQLite async `BEGIN`/`COMMIT` can interleave across concurrent requests. | Phase 1 |
| **SEC-10** | **Low** | **Production Dependency Advisories (`npm audit --omit=dev`):** 1 high (`body-parser` GHSA-27r3-jxmh-p828) and 2 moderate (`ip-address` GHSA-rxp7-6hxx-x8q5, `qs` GHSA-6pq8-jhm2-2vcw) advisories in transitive packages. | Phase 1 |

---

## 2. Mandatory V2.0 Security Controls
1. **Authentication & Secrets:** Fail fast on missing `COOKIE_SECRET` in production; 12+ character password minimum for newly created/changed passwords (preserving existing accounts smoothly); safe support for long passphrases (SHA-256 pre-hash before bcrypt or documented handling without silent truncation); brute-force rate limiting per IP + account.
2. **Session & Account Lifecycle:** Check `users.is_active` and `users.token_version` during `authenticate` (or short-lived cache invalidated on change) so deactivation or role change revokes active sessions immediately.
3. **Cookies, CORS & CSRF:** `httpOnly`, `sameSite: 'strict'` (or `'lax'` if needed with CSRF token), `secure` in production; explicit `ALLOWED_ORIGIN` validation; double-submit or `X-CSRF-Token` validation on cookie-authenticated mutations.
4. **CSP & XSS:** Remove all inline `onclick`/`onchange`/`onsubmit`/`onkeyup` attributes across HTML pages; use DOM event delegation and safe `textContent` / escaping; tighten Helmet CSP (`script-src 'self'`, `script-src-attr 'none'`).
5. **Authorization Matrix & Negative Tests:** Every protected endpoint derives identity from `req.user`, validates org ownership of all referenced IDs, enforces deny-by-default role + scope policies, and has dedicated negative/cross-tenant regression tests.
6. **File Uploads & Gateways (Phases 5 & 8):** Strict MIME/magic-byte validation, size caps, randomized storage keys, private access URLs; independent per-gateway hashed API tokens with zero admin privileges.


---

## 3. Phase 1 Remediation Verification Status

- **SEC-01 through SEC-10:** Remediated and verified in automated SQLite regression suites (`tests/phase1_1_auth.test.js`, `tests/phase1_2_security.test.js`, `tests/phase1_3_4_authz.test.js`, `tests/phase1_6_db.test.js`, `tests/phase1_7_audit.test.js`, `tests/phase1_8_config.test.js`, `tests/api.test.js`) and `npm audit --omit=dev` (0 vulnerabilities).
- **Phase 2 Validation Additions:** Transactional last-admin protection (`updateUserRole`, `updateUserStatus` wrapped in `db.transaction` with `auditService.record`) and expanded audit coverage across task/maintenance/alert mutations.
- **Pending Verification:** Live PostgreSQL runtime execution remains pending until an isolated PostgreSQL test database is configured.

## Phase 5 Evidence Storage & Offline Sync Security (Implemented)
- **Private Evidence Storage (`LocalEvidenceStorageProvider`):** Stored outside `client/` static root under `server/storage/evidence/org_<orgId>/` (excluded from Git via `.gitignore`). Validated by extension blocklist, MIME allowlist (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`, `text/plain`, `text/csv`), magic-byte verification, 5 MB size cap, and authenticated tenant-scoped download with `X-Content-Type-Options: nosniff`. Production cloud object storage (Vercel Blob / S3 / R2) remains unconfigured/deferred.
- **Offline Work Sync (`/api/v1/tasks/offline-sync`):** Idempotent via `(organization_id, idempotency_key)`. Queued events in IndexedDB (`myasset_offline_work`) are scoped by `user_id`, re-validated against server task state/assignment, and distinguish `SYNCED`, `DUPLICATE`, `CONFLICTED` (`409`), and `REJECTED` (`400`/`403`/`404`). Background sync is not guaranteed when the browser is closed.

## Phase 6 Safety Clearance & Transfer Authorization Hardening
- Active `safety_clearance_required = 1` locks cannot be cleared by `PATCH /api/v1/assets/:id/condition`, legacy `maintenance_requests` `COMPLETED` updates, or `POST /api/v1/assignments/:id/return`.
- Formal safety-hazard clearance (`POST /api/v1/maintenance/requests/:id/inspect`) enforces separation of duties (assigned technician cannot self-clear unless Admin override), requires both `functional_test_passed` and `safety_test_passed`, and uses atomic conditional updates (`[200, 409]`).
- `GET /api/v1/transfers/destination-zones` returns only `{ id, name, location_name }` scoped to `req.user.organization_id`. Transfer `dispatch` enforces source zone/custodian scope and unexpired window; `receive` enforces destination zone/custodian scope and atomic state transition.

## Phase 7 Monitoring & Evaluator Hardening
- `MonitoringService` scopes `PENDING_ATTENDANCE_CORRECTION` exceptions to `attendance_sessions.zone_id` so Supervisors never see corrections from other zones (even if employees share an organization's default zone).
- `EvaluatorService` uses per-organization execution serialization so concurrent `POST /api/v1/monitoring/evaluate` requests cannot create duplicate open alerts.
