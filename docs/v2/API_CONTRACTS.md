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

---

## Phase 3 Endpoints (Universal Asset Management)
- `GET /api/v1/categories`, `GET /api/v1/categories/:id` (All authenticated) — Organization-scoped asset categories with custom attribute schemas.
- `POST /api/v1/categories`, `PATCH /api/v1/categories/:id`, `DELETE /api/v1/categories/:id` (`ADMIN`, `OPERATIONS MANAGER`) — Category CRUD; duplicate names & deleting non-empty categories blocked (`409`).
- `POST /api/v1/categories/:id/attributes`, `PATCH /api/v1/categories/:id/attributes/:attrId`, `DELETE /api/v1/categories/:id/attributes/:attrId` (`ADMIN`, `OPERATIONS MANAGER`) — Custom attribute schema CRUD (`TEXT`, `NUMBER`, `DATE`, `BOOLEAN`, `SELECT`).
- `PATCH /api/v1/assets/:id/lifecycle` (`ADMIN`, `OPERATIONS MANAGER`) — Validated lifecycle transitions (`ACTIVE`, `RETIRED`, `DISPOSED`) requiring documented `reason`; blocks retirement with active assignments/reservations (`409`).
- `PATCH /api/v1/assets/:id/condition` (`ADMIN`, `OPERATIONS MANAGER`, `MAINTENANCE STAFF`) — Validated operational condition transitions (`SERVICEABLE`, `FAULTY`, `UNDER_MAINTENANCE`, `UNSAFE`).
- `GET /api/v1/assets/:id/qr`, `GET /api/v1/assets/qr/:token` (Authenticated, org/zone/custody scoped) — Generates opaque-token SVG QR labels and performs permission-checked QR lookups.
- `GET /api/v1/reservations`, `POST /api/v1/reservations`, `PATCH /api/v1/reservations/:id/cancel` (`ADMIN`, `OPERATIONS MANAGER`, `SITE / CREW SUPERVISOR` for create/cancel) — Time-window asset reservations with overlap & assignment conflict prevention.
- `POST /api/v1/assignments/:id/return` (Updated) — Accepts `{ condition_at_return, return_notes, discrepancy_reported, discrepancy_notes }` and transitions damaged/unsafe returns to `IN_MAINTENANCE`.

---

## Phase 4 Endpoints (Workforce, Scheduling, Attendance & Geofencing)
- `PATCH /api/v1/zones/:id` (`ADMIN`, `OPERATIONS MANAGER`) — Updates zone name, description, `latitude`, `longitude`, `geofence_radius_m`, and `attendance_policy_override`.
- `GET /api/v1/teams`, `POST /api/v1/teams`, `PATCH /api/v1/teams/:id`, `POST /api/v1/teams/:id/members`, `DELETE /api/v1/teams/:id/members/:employeeId` — Team & lead membership management (org/zone-scoped).
- `GET /api/v1/schedules`, `POST /api/v1/schedules`, `PATCH /api/v1/schedules/:id`, `POST /api/v1/schedules/:id/assign`, `DELETE /api/v1/schedules/assignments/:assignmentId` — Shift scheduling (IANA timezone + overnight support + `409` overlap conflict check).
- `POST /api/v1/attendance/events`, `POST /api/v1/attendance/sync` — Live and offline-queued (`idempotency_key` deduplicated) `CHECK_IN`, `BREAK_START`, `BREAK_END`, `CHECK_OUT` events with geofence/policy verification.
- `GET /api/v1/attendance/sessions`, `GET /api/v1/attendance/sessions/:id/events`, `POST /api/v1/attendance/sessions/:id/confirm` — Session history & Supervisor/Manager confirmation.
- `GET /api/v1/attendance/corrections`, `POST /api/v1/attendance/corrections`, `PATCH /api/v1/attendance/corrections/:id/review` — Correction requests & audited approval/rejection (self-approval blocked `403`, routed via `ResponsibilityService`).
- `GET /api/v1/attendance/overview` (`ADMIN`, `OPERATIONS MANAGER`, `SITE / CREW SUPERVISOR`) — Remote workforce attendance KPIs & per-employee status.

---

## Phase 5 Endpoints (Work Orders, Verification & Private Evidence)
- `GET /api/v1/work-orders`, `GET /api/v1/work-orders/:id`, `GET /api/v1/work-orders/progress/summary` — Role/zone-scoped work orders, derived task progress, and organization/zone summary metrics.
- `POST /api/v1/work-orders`, `PATCH /api/v1/work-orders/:id/status` (`ADMIN`, `OPERATIONS MANAGER`) — Work order planning (validates allocatable assets, active employees, reservations) and lifecycle transitions (`DRAFT`, `PLANNED`, `ACTIVE`, `ON_HOLD`, `PENDING_VERIFICATION`, `COMPLETED`, `CANCELLED`).
- `POST /api/v1/work-orders/:id/tasks` (`ADMIN`, `OPERATIONS MANAGER`, `SITE / CREW SUPERVISOR`) — Distributes tasks under a work order within zone scope.
- `GET /api/v1/work-orders/exceptions`, `POST /api/v1/work-orders/exceptions`, `PATCH /api/v1/work-orders/exceptions/:id/review` — Work exception requests (`DEADLINE_EXTENSION`, `TASK_BLOCKED`, etc.) with audited approval/rejection.
- `POST /api/v1/tasks/:id/evidence/upload`, `GET /api/v1/tasks/evidence/:evidenceId/download` — Private local-storage evidence upload (multipart/base64, MIME + magic-byte + 5MB limit) and authorized download (`nosniff`).
- `POST /api/v1/tasks/:id/submit`, `POST /api/v1/tasks/:id/verify` — Configurable verification submission (`attempt_number`, snapshots) and supervisory `VERIFIED` / `CORRECTION_REQUESTED` review (self-verification blocked `403`, concurrent verify protected `409`).
- `POST /api/v1/tasks/offline-sync` — Idempotent (`work_offline_events`) offline work update synchronization (`TASK_START`, `CHECKLIST_TOGGLE`, `PROGRESS_NOTE`, `TASK_SUBMIT`).

## Phase 6 APIs
- **Maintenance:** `GET /api/v1/maintenance/summary`, `GET /api/v1/maintenance/requests/:id`, `POST /api/v1/maintenance/requests/:id/approve`, `POST /api/v1/maintenance/requests/:id/assign`, `PATCH /api/v1/maintenance/requests/:id/progress`, `POST /api/v1/maintenance/requests/:id/parts`, `POST /api/v1/maintenance/requests/:id/inspect`.
- **Transfers:** `GET /api/v1/transfers/destination-zones`, `GET /api/v1/transfers`, `POST /api/v1/transfers`, `GET /api/v1/transfers/:id`, `POST /api/v1/transfers/:id/approve`, `POST /api/v1/transfers/:id/dispatch`, `POST /api/v1/transfers/:id/receive`, `POST /api/v1/transfers/:id/cancel`.

## Phase 7 Monitoring APIs
- `GET /api/v1/monitoring/summary` (role & zone scoped KPIs across workforce, work orders, tasks, independent asset dimensions, maintenance, transfers, and truthful `ble_monitoring.status: 'NOT_MONITORED'`)
- `GET /api/v1/monitoring/exceptions` (computed attention queue with deterministic IDs, severity, `source_event_at`, `drill_down_url`)
- `GET /api/v1/monitoring/freshness` (`generated_at`, `polling_recommended_seconds: 60`, `background_evaluator_scheduled: false`, `ble_monitoring_status: 'NOT_MONITORED'`)
- `POST /api/v1/monitoring/evaluate` (Admin / Ops Manager manual trigger for idempotent evaluation)

## Phase 8 BLE Monitoring APIs
- **Gateway-authenticated (`Authorization: Bearer macgw_...`):** `POST /api/v1/ble/ingest/heartbeat`, `POST /api/v1/ble/ingest/observations`.
- **User-authenticated:** `GET/POST /api/v1/ble/gateways`, `POST /api/v1/ble/gateways/:id/rotate`, `POST /api/v1/ble/gateways/:id/revoke`, `GET/POST /api/v1/ble/tags`, `POST /api/v1/ble/tags/:id/deactivate`, `GET /api/v1/ble/exceptions`, `POST /api/v1/ble/exceptions/:id/resolve`.

## Phase 9 Notifications, Worker & Scheduled Report APIs
- `GET /api/v1/notifications`, `GET /api/v1/notifications/unread-count`, `POST /api/v1/notifications/:id/read`, `POST /api/v1/notifications/:id/acknowledge`
- `GET/PUT /api/v1/notifications/preferences`
- `GET/POST /api/v1/notifications/rules` (Admin write, allowlisted events/roles)
- `GET /api/v1/notifications/worker/runs`, `POST /api/v1/notifications/worker/run` (Admin/Ops Manager)
- `GET/POST /api/v1/notifications/scheduled-reports` (Admin/Ops Manager; `EMAIL` marked `NOT_CONFIGURED`)
