# MyAsset V2.0 — API Contracts (Phase 1 Baseline)

All `/api/v1/*` routes (except `/health`, `/auth/login`, `/auth/register`, `/auth/logout`, `/auth/csrf`, `/auth/session`) require an authenticated HTTP-only `token` cookie.
All state-changing requests (`POST`, `PUT`, `PATCH`, `DELETE`) require CSRF validation (`X-CSRF-Token` header matching `csrf_token` cookie + same-origin/allowed-origin validation), except `POST /auth/login` and `POST /auth/register`.

---

## Authentication & Session (`/api/v1/auth`)
- `GET /csrf` — Issues/refreshes `csrf_token` cookie and returns `{ csrfToken }`.
- `POST /register` — Registers a new organization + `ADMIN` user (atomic tx, 12+ char password).
- `POST /login` — Authenticates active user; sets HTTP-only `token` + `csrf_token` cookies.
- `POST /logout` — Clears auth cookies.
- `GET /session` — Returns authenticated user profile (`id`, `organization_id`, `email`, `role_name`, `employee_id`, etc.) or `401`.

## Users & Roles (`/api/v1/users`) — `ADMIN` only (except `GET /roles`)
- `GET /` — Lists users in caller's organization.
- `POST /` — Creates user + employee record (12+ char password, org-scoped `zone_id` validation, audit logged).
- `PATCH /:id/role` — Updates user role, increments `token_version` (revoking sessions), prevents last-admin demotion, audit logged.
- `PATCH /:id/status` — Activates/deactivates user (`{ is_active: boolean }`), increments `token_version`, prevents self/last-admin deactivation, audit logged.
- `GET /roles` — Lists the 5 system roles.

## Audit Logs (`/api/v1/audit`) — `ADMIN`, `OPERATIONS MANAGER`
- `GET /` — Lists organization-scoped, append-only server-generated audit records (supports `action`, `entity_type`, `entity_id`, `limit`). No write endpoints exist.

## Organization Configuration (`/api/v1/config`)
- `GET /` — Returns current organization config (`industry_preset`, `terminology`, `modules`, `policies`, `location_types`, `work_types`).
- `PUT /` (`ADMIN`) — Validates & updates org config (enforces `assets` foundational module dependency, valid attendance/security/verification policies, audit logged).
- `GET /presets` — Lists optional industry presets (`general`, `construction`, `manufacturing`, `warehousing`, `healthcare`, `landscaping`).
- `POST /apply-preset` (`ADMIN`) — Applies suggested preset terminology & default `location_types`/`work_types`.
- `GET /location-types`, `POST /location-types` (`ADMIN`, `OPERATIONS MANAGER`)
- `GET /work-types`, `POST /work-types` (`ADMIN`, `OPERATIONS MANAGER`)

## Core Operational Modules (Existing V1 Endpoints Hardened in Phase 1)
- `/api/v1/assets` — CRUD, `/types`, `/:id/history`, `/:id/restore`.
- `/api/v1/assignments` — `/`, `/stats`, `/checkout`, `/:id/return`, `/:id`.
- `/api/v1/employees` — CRUD + zone assignments.
- `/api/v1/locations`, `/api/v1/zones` — CRUD + zone inventory/crew details.
- `/api/v1/tasks` — CRUD, `PATCH /:id/status` (Workers cannot self-approve to `COMPLETED`), checklists.
- `/api/v1/maintenance` — `/stats`, `/schedules`, `/schedules/:id/complete`, `/requests`, `/requests/:id/status`.
- `/api/v1/alerts` — `/`, `/stats`, `POST /`, `PATCH /:id/resolve`.
- `/api/v1/reports` — `/stats`, `/analytics`, `/asset-register`, `/maintenance-history`, `/employee-activity`, `/zone-utilization` (JSON & formula-safe CSV).
- `/api/v1/settings`, `/api/v1/rfid`, `/api/v1/gps`, `/api/v1/activity`.


---

## Phase 2 Endpoints (Flexible Supervisor, Delegation & Role Labels)
- `GET /api/v1/responsibilities` (`ADMIN`, `OPERATIONS MANAGER`, `SITE / CREW SUPERVISOR`) — Lists active location responsibilities.
- `GET /api/v1/responsibilities/resolve?zone_id=&operation=` — Deterministically resolves responsible user (`DELEGATION` -> `ASSIGNED_SUPERVISOR` -> `OPS_MANAGER_FALLBACK` -> `NO_ELIGIBLE_OPERATIONS_MANAGER`).
- `POST /api/v1/responsibilities/assign` (`ADMIN`, `OPERATIONS MANAGER`) — Assigns primary Supervisor or Operations Manager to a zone (preserves historical `ended_at` records).
- `POST /api/v1/responsibilities/remove` (`ADMIN`, `OPERATIONS MANAGER`) — Ends active responsibility assignment, reverting location to Operations Manager fallback.
- `GET /api/v1/delegations`, `POST /api/v1/delegations`, `PATCH /api/v1/delegations/:id/revoke` (`ADMIN`, `OPERATIONS MANAGER`, `SITE / CREW SUPERVISOR`) — Scoped, time-limited, conflict-checked, audited temporary delegations.
- `PUT /api/v1/config/role-labels`, `POST /api/v1/config/role-labels/reset` (`ADMIN`) — Configures organization-specific display names for the 5 fixed system roles.
