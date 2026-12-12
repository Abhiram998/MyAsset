# MyAsset V2.0 — System Architecture & Decisions

---

## 1. Current Verified Baseline Architecture
- **Runtime:** Node.js `v24.22.3` (`engines.node: "24.x"`), Express `5.2.1`.
- **Entrypoints:**
  - Local / standalone server: [server/server.js](file:///C:/Users/Abhi/Projects/MyAsset/server/server.js)
  - Vercel serverless wrapper: [api/index.js](file:///C:/Users/Abhi/Projects/MyAsset/api/index.js) + [vercel.json](file:///C:/Users/Abhi/Projects/MyAsset/vercel.json)
- **Backend Layers:** `server/routes/` → `server/controllers/` → `server/services/` (partial) → `server/repositories/` → `server/db/database.js`.
- **Database Dual Mode:**
  - Local Dev/Test: SQLite via `better-sqlite3@12.9.0` (WAL mode, `foreign_keys = ON`).
  - Production: Managed PostgreSQL via `pg@8.23.1`.
- **Frontend:** 15 static HTML5 pages in `client/pages/` sharing `client/css/tokens.css`, `client/css/app-shell.css`, and `client/js/shell.js`.
- **Legacy / Reference Artifacts (Preserved):** `archive/`, `screenshots/`, `uploads/`, `rfid_devices` table.

---

## 2. Approved Architecture Decision Records (ADRs)

| ID | Decision | Architectural Rationale & Constraints |
|---|---|---|
| **ADR-01** | **Multi-Organization Isolation** | Retain self-service `organizations` model. Enforce strict `organization_id` isolation across every primary query and referenced foreign key. Org Admins control only their own org; no cross-org super-admin exists. |
| **ADR-02** | **Private Evidence Storage Abstraction** | Implement `StorageProvider` interface supporting **private Vercel Blob** in production and sandboxed local directory storage in development (extensible to S3/R2). Enforce auth-gated upload/download, MIME/size checks, random IDs, path-traversal protection, and retention policies. Do not activate paid storage without approval. |
| **ADR-03** | **Stateless Evaluator & Independent Scheduler** | Vercel Serverless Functions cannot run continuous background loops. Implement an idempotent, stateless evaluation engine (`heartbeat`, `BLE signal-loss confirmation`, `gateway offline`, `transfer expiration`, `maintenance reminders`, `notification escalation`) triggered by an independent worker/scheduler (local worker in dev; free/low-cost external scheduler in prod), with on-read freshness checks as a secondary safeguard only. |
| **ADR-04** | **Preserve Legacy & RFID Independence** | Keep `rfid_devices` separate for future RFID support; introduce dedicated BLE tables in Phase 8. Keep `archive/`, `screenshots/`, and `uploads/` intact until Phase 11 review. |
| **ADR-05** | **Password & Session Hardening** | Minimum 12-character passwords/passphrases (reviewing bcrypt 72-byte input limit so long passphrases are not silently truncated). Zero secret fallbacks; fail fast in production. HTTP-only cookies, CSRF protection, restrictive CORS, `is_active`, and `token_version` session invalidation. |
| **ADR-06** | **Practical Offline Support** | **Field Workers:** `IndexedDB` queue for offline attendance, task updates, and evidence with idempotency UUIDs, explicit sync UI, manual retry, offline-recorded vs server-verified labels, and full server validation. **MyAsset Connect:** Local SQLite buffer with timestamp preservation and deduplicated batch upload. |
| **ADR-07** | **Standardized Runtimes & BLE Hardware** | **Node.js 24 LTS** (align `ci.yml` and `docs/VERCEL_DEPLOYMENT.md` in appropriate phase). **Python 3.12 + Bleak** for `MyAsset Connect`. Simulated BLE first; configurable **iBeacon-compatible** tags as primary physical target without relying solely on MAC addresses. No hardware purchases without approval. |

---

## 3. Target V2.0 Backend & Database Architecture
```text
Browser / Mobile Web (client/)             MyAsset Connect (connect/ - Python 3.12 + Bleak)
  │  IndexedDB Offline Queue                 │  Local SQLite Buffer + Gateway API Key
  ▼                                          ▼
HTTPS (Cookies + CSRF)                     HTTPS (Per-Gateway Token Auth)
  └──────────────────────► Express 5 API (/api/v1/*) ◄──── Independent Scheduler (Evaluator)
                             │
                             ├─ Validation Middleware (schema, types, bounds)
                             ├─ Auth + Session Revocation (is_active, token_version)
                             ├─ Policy Engine (5 roles + org/zone/task/custody/delegation)
                             ├─ Transactional Services + Server AuditService
                             ├─ StorageProvider (Local Dev / Private Vercel Blob)
                             └─ Repositories (ANSI SQL / Dialect-Safe Adapter)
                                  ├── SQLite (Dev / Isolated Tests)
                                  └── PostgreSQL (Production)
```

---

## 4. Open Decisions & External Dependencies (Unresolved)
1. **Production Worker Host Selection (Phase 8/11):** Selection of a free/low-cost external cron/worker host for sub-minute/minute evaluation triggers without paid upgrades.
2. **Vercel Blob Private Store Verification (Phase 5):** Confirm private access support, signed proxy behavior, and free-tier quotas before enabling in production.
3. **Physical BLE Tag Hardware Validation (Phase 8):** Specific vendor/model selection and interference/range validation deferred until software simulation passes.
4. **Isolated PostgreSQL Test Instance:** Live PostgreSQL integration suite (`tests/postgres.test.js`) remains pending until an isolated test database URL is supplied.

## Phase 7 Monitoring & Background Evaluator Architecture
- `MonitoringService` aggregates live operational metrics directly from authoritative Phase 1–6 tables without duplicating state tables or exposing raw worker GPS coordinates.
- `EvaluatorService` provides idempotent evaluation (expired reservations, overdue maintenance schedules, overdue transfers, delayed work orders, incomplete attendance >16h) deduplicating open alerts by `(organization_id, type, related_entity_id)`. It is **not** scheduled automatically on Vercel serverless functions and is intended for an independent worker process in production.
