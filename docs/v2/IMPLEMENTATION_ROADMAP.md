# MyAsset V2.0 — Implementation Roadmap

> **Current Phase:** Phase 2 Complete (SQLite & 5-Role Browser Verified; PostgreSQL Pending) — Awaiting Project-Owner Review Before Phase 3.

---

## Phase Overview & Sequence

### Phase 0 — Initial Static Audit *(Completed)*
- Complete source, schema, security, role, UI/UX, and feature gap audit.

### Phase 0.5 — Environment Setup, Git Recovery & Verified Baseline *(Completed)*
- Installed Git (`2.56.1.windows.2`), Node.js (`v24.22.3`), and Python (`3.12.10`).
- Recovered upstream repo (`Abhiram998/MyAsset` at `76eb6e74bc61881291ef56b2a8153cfa636fdb42`), tagged `v1-baseline`, created branch `v2-dev`.
- Executed `npm ci`, `npm audit --omit=dev`, SQLite integration suite (`tests/api.test.js`), and multi-role browser smoke tests.

---

### Phase 1 — Security Foundations, DB Alignment & Org Config *(Completed — Pending Review)*
**Refined Execution Order (incorporating Phase 0.5 baseline findings):**
1. **Authentication & Secret Hardening:** Remove JWT fallback secret; fail fast in production; 12+ char password policy with safe long-passphrase handling; targeted `npm audit fix` (after review) for `body-parser`/`ip-address`/`qs`.
2. **CORS, CSRF, CSP & Error Hardening:** Strict `ALLOWED_ORIGIN` in production; CSRF token protection on cookie mutations; CSV formula neutralization; safe production error responses.
3. **Tenant Isolation & Actor Identity Enforcement:** Eliminate `...req.body` overrides; validate org ownership of all referenced foreign keys (`asset_id`, `zone_id`, `location_id`, `asset_type_id`, `assignee_id`).
4. **Centralized Backend Authorization & IDOR Remediation:** Introduce `server/policies/` deny-by-default engine; fix `toggleChecklistItem`, `maintenance.getRequestById`, `FIELD WORKER` task self-approval, `MAINTENANCE STAFF` return bypass, and Supervisor scoping.
5. **Session Revocation & Account Deactivation:** Add `users.is_active` and `users.token_version`; enforce on every authenticated request; update Admin UI.
6. **XSS & CSP UI Remediation:** Replace inline `onclick`/`onchange`/`onsubmit`/`onkeyup` attributes across HTML pages with external/delegated JS handlers; fix `admin.html` `escapeHtml` ReferenceError, `settings.html` `company_name` form, `field.html` `/auth/session` endpoint, `alerts.html` `is_resolved` check, `requests.html` uppercase status mismatch, and `overview.html` premature unauthenticated API calls.
7. **Database Migration Alignment & Transaction Safety:** Seed `roles` in SQLite migrations (fixing unseeded `/auth/register` FK crash); fix `ReportRepository.getZoneUtilization` `GROUP BY` SQL bug; add serialized SQLite async transaction queue and atomic conditional updates; unify SQLite/PostgreSQL incremental migrations.
8. **Trusted Server-Side Audit Trail:** Add `audit_logs` table and server-only `AuditService`; prevent client identity spoofing on `/activity`.
9. **Universal Organization Configuration Foundations:** Extend `settings` + `asset_types` / `asset_custom_fields` with org config (presets, location types, work types, module toggles + dependency validation, security/attendance/verification policy defaults) and unified approval contract schema.

---

### Phases 2–11 (High-Level Sequence)
- **Phase 2 — Five-Role Optimization & Flexible Supervisor Mechanism *(Completed — Pending Review)*:** Role display names, optional Supervisor per location with deterministic Operations Manager fallback, temporary scoped delegation with audit log, role-aware navigation & mobile-first Field Worker portal.
- **Phase 3 — Universal Asset Management:** 5-dimension asset state model (Lifecycle, Operational Condition, Allocation, Monitoring, Incident records), custom category attribute CRUD UI, QR code generation/lookup, reservations, unsafe/retired guards.
- **Phase 4 — Workforce Management & GPS Attendance:** Teams, schedules, availability, check-in/out, configurable attendance policies, GPS geofence validation, manual verification, audited attendance corrections.
- **Phase 5 — Work Orders, Tasks & Configurable Work Verification:** Work orders, full task lifecycle + dynamic overdue calculation, configurable verification evidence, `StorageProvider` (private Vercel Blob / local sandboxed dev), rejection instructions/history, Field Worker IndexedDB offline queue.
- **Phase 6 — Maintenance & Asset Transfer Authorization:** Parts, costs, downtime tracking, `Unsafe` clearance gating, inter-location transfer authorization with expiring windows and destination receipt confirmation.
- **Phase 7 — Remote Monitoring Dashboards:** Freshness-aware remote oversight dashboard distinguishing live sensor state from last-reported worker/task data.
- **Phase 8 — BLE Security & `MyAsset Connect`:** Dedicated BLE tags/gateways/zones/observations/incidents schema, stateless signal-loss & gateway-offline evaluator, Python 3.12 + Bleak `MyAsset Connect` agent with SQLite offline buffer, simulated BLE test harness.
- **Phase 9 — Unified Requests, Notifications, Escalation & Reporting:** Shared approval queue across 7 request types, role/scope-aware notifications with dedup & escalation, filtered DB-backed reports & safe CSV exports.
- **Phase 10 — Integration, Security, Performance & Usability Testing:** End-to-end API, PostgreSQL parity, RBAC matrix, XSS/CSRF/IDOR security verification, offline sync, and responsive QA.
- **Phase 11 — Deployment, Documentation & Demo Preparation:** Synchronize `docs/v2/`, align `ci.yml`/`VERCEL_DEPLOYMENT.md` to Node 24 LTS, review `archive/` & `uploads/` cleanup, verify production deployment readiness.
