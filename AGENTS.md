# AGENTS.md — MyAsset V2.0 Permanent Engineering Rules

This file defines mandatory architectural, security, workflow, and development standards for all work on **MyAsset V2.0** in `C:\Users\Abhi\Projects\MyAsset`.

---

## 1. Product Identity & Industry Independence
- **Identity:** Universal Intelligent Asset & Workforce Management Platform.
- **Zero Industry Hardcoding:** Never hardcode landscaping or any single industry into core workflows, database schemas, UI labels, or authorization rules.
- **Configuration-Driven:** Asset categories, category-specific attributes, location types, work types, role display names, attendance policies, verification rules, maintenance policies, asset security policies, and optional module toggles must be configurable per organization.
- **Optional Industry Presets:** Presets supply suggested defaults only; they must never restrict customization.
- **Foundational Module:** Asset management is the core foundational module; optional modules validate dependencies when enabled or disabled.

---

## 2. Five-Role & Responsibility Architecture
Retain the **five fixed underlying system roles** (`ADMIN`, `OPERATIONS MANAGER`, `SITE / CREW SUPERVISOR`, `MAINTENANCE STAFF`, `FIELD WORKER`). Do not add extra system roles or a complex custom permission builder without explicit approval. Role display names may be customized per organization, while underlying authorization rules stay fixed.

1. **Workflow & Responsibility Rules:**
   - Support optional **Site / Crew Supervisors** per operational location (do not require artificial supervisor accounts).
   - Route supervisory responsibilities (task distribution, verification, operational requests) to the **Operations Manager** automatically when no Supervisor is assigned to a location.
   - Support temporary responsibility delegation with audit logging.
   - **Never permit Field Workers to verify/approve their own work.**
   - Enforce backend authorization across identity, system role, organization scope, assigned location/zone, team, task, asset custody, delegated responsibility, and workflow state.
   - Keep role interfaces simple, purposeful, and mobile-first for Field Workers.
2. **Multi-Organization Isolation:**
   - Preserve self-service organization registration (`organizations` isolation).
   - Admin authority is strictly scoped to the administrator's own organization; do **not** introduce a cross-organization super-admin role.

---

## 3. Technology Stack & Architecture Constraints
- **Frontend:** Vanilla HTML5, CSS3 (`client/css/tokens.css`, `client/css/app-shell.css`), and modular ES6+ JavaScript (`client/js/shell.js`). Do not migrate to React, Firebase, or another framework without approval.
- **Backend:** Node.js **24 LTS** + Express 5 (`/api/v1/*`) using `routes -> validation -> policies/authz -> services -> repositories -> db`.
- **Database:** Dual-mode SQLite (`better-sqlite3`, local dev/test) and PostgreSQL (`pg`, production). Use ANSI-compatible SQL, synchronized SQLite/PostgreSQL migrations, and atomic conditional updates/transactions/locks for concurrency safety.
- **Evidence Storage:** Storage provider abstraction (private **Vercel Blob** in production, sandboxed local storage in development; extensible to S3/R2). Never expose employee evidence publicly by default.
- **Edge/IoT (`connect/`):** Lightweight **Python 3.12+ with Bleak** (`MyAsset Connect`) running on Bluetooth-enabled local computers, with local SQLite offline buffering and per-gateway credentials (never admin credentials).
- **Background Evaluation:** Vercel Serverless Functions cannot run continuous loops. Use a stateless, idempotent evaluation service invoked by an independent scheduler/worker (and on-read freshness checks as a secondary safeguard).

---

## 4. Non-Negotiable Security & Integrity Rules
1. **Deny-by-Default Backend Authorization:** Frontend visibility is UX only, never security.
2. **Server-Derived Identity:** Derive acting `user_id`, `employee_id`, and `organization_id` exclusively from authenticated server sessions. Validate ownership of all referenced foreign keys (`asset_id`, `zone_id`, `location_id`, `asset_type_id`, `assignee_id`). Never spread raw `req.body` over server-controlled columns.
3. **Secrets & Sessions:** Never use hardcoded secret fallbacks; fail fast in production if `COOKIE_SECRET` is missing. Minimum **12-character** passwords for new/changed passwords (safely supporting long passphrases without silent bcrypt truncation). Use HTTP-only cookies, strict production CORS, CSRF protection for cookie-authenticated state-changing requests, account deactivation (`is_active`), and immediate session invalidation (`token_version`) on role/status changes.
4. **XSS & Output Safety:** Never use inline `onclick`/`onchange`/`onsubmit` HTML attributes (CSP `script-src-attr 'none'`). Escape all dynamic text in DOM/HTML and neutralize CSV formula prefixes.
5. **Asset State Integrity:** Maintain independent Lifecycle, Operational Condition (`Unsafe` allocation lock), Allocation, and Monitoring dimensions, plus authoritative security incident records.
6. **Server-Side Audit Records:** Generate append-only audit records on the server (`actor_user_id`, `action`, `entity`, `before`/`after`, timestamp, and mandatory `reason` for overrides/corrections).

---

## 5. BLE, GPS & Offline Rules
- **BLE Security:** BLE signal loss indicates a potential security event, **not confirmed theft**. RSSI is **not** an accurate physical distance measurement. Distinguish `Gateway Offline` from `Tag Undetected` / `Authorized Departure` / `Weak Signal`. Do not rely exclusively on Bluetooth MAC addresses. Physical BLE tag/range validation is mandatory before claiming hardware readiness.
- **Freshness & Privacy:** Distinguish live sensor observations from last-reported worker/task updates; never present stale data as live. Do not claim continuous background employee GPS tracking through a normal web app.
- **Offline Support:** Field Worker offline queues (`IndexedDB`) and `MyAsset Connect` SQLite buffers must use idempotency keys, preserve original event timestamps alongside server receipt timestamps, distinguish offline-recorded vs server-verified events, and undergo full backend authorization/validation on sync.

---

## 6. Development Discipline
- Work on branch **`v2-dev`** in `C:\Users\Abhi\Projects\MyAsset`; keep **`main`** clean and never push remotely without approval.
- Create local recoverable Git checkpoints before/after major milestones.
- Reuse and extend existing tables (`asset_types`, `asset_custom_fields`, etc.) where appropriate rather than creating parallel duplicate schemas.
- Add regression tests for every security fix and phase feature; never weaken assertions to mask failures.
- Never create fake UI widgets, mocked dashboards, or claim a feature is done merely because its UI renders.
- Never expose secrets or activate paid cloud/storage services without explicit approval.
- Keep `docs/v2/` synchronized with actual implementation and stop at major phase boundaries for project-owner review.
