# MyAsset V2.0 — Workflow Specifications (Phase 2)

## 1. Flexible Supervisor Responsibility Resolution
Every operational location (`zone_id`) in an organization can have **zero or one primary active Supervisor** (and optionally a designated Operations Manager) tracked in `location_responsibilities`.

### Deterministic Resolution Algorithm (`ResponsibilityService.resolveResponsibleUser`)
Given `(organizationId, zoneId, operationType)`:
1. **Active Temporary Delegation Check:** Query `responsibility_delegations` where `organization_id = ?`, `(zone_id = ? OR zone_id IS NULL)`, `status = 'ACTIVE'`, `starts_at <= NOW()`, `ends_at > NOW()`, and the delegate user is `is_active = 1` with a valid non-`FIELD WORKER` operational role. If an active delegation covers `operationType`, return the delegate (`source: 'DELEGATION'`).
2. **Assigned Site / Crew Supervisor (Scenario A):** Query `location_responsibilities` (and fallback to `employee_zones` for active `SITE / CREW SUPERVISOR` users if no explicit primary row exists) ordered deterministically by `is_primary DESC, assigned_at ASC, user_id ASC`. If an active `SITE / CREW SUPERVISOR` exists, return that user (`source: 'ASSIGNED_SUPERVISOR'`).
3. **Operations Manager Fallback (Scenario B):**
   - Prefer an explicitly assigned active primary `OPERATIONS MANAGER` for the zone (`location_responsibilities` with `responsibility_role = 'OPERATIONS_MANAGER'`, returning `source: 'ASSIGNED_OPERATIONS_MANAGER'`).
   - If no explicit assignment exists and **exactly one** eligible (`is_active = 1`) `OPERATIONS MANAGER` exists in the organization, permit automatic fallback (`source: 'OPS_MANAGER_FALLBACK'`).
   - If **multiple** eligible `OPERATIONS MANAGER` users exist without an explicit assignment, return `{ resolved: false, source: 'UNRESOLVED', reason: 'RESPONSIBILITY_ASSIGNMENT_REQUIRED', alertAdmin: true }`. Never assign operational authority solely using the smallest user ID.
4. **Configuration Gap Flag:** If zero eligible `OPERATIONS MANAGER` users exist, do **not** silently grant `ADMIN` automatic operational ownership. Return `{ resolved: false, source: 'UNRESOLVED', reason: 'NO_ELIGIBLE_OPERATIONS_MANAGER', alertAdmin: true }`.

## 2. Temporary Responsibility Delegation Lifecycle
- **Creation & Revocation:** Implemented on the backend via `/api/v1/delegations` (API-only in Phase 2; dedicated Delegation management UI deferred to a later phase). Authorized delegator (`ADMIN` or `OPERATIONS MANAGER`, or `SITE / CREW SUPERVISOR` within their own assigned zone) creates a delegation specifying `delegate_user_id`, optional `zone_id`, `responsibilities_json`, `starts_at`, `ends_at`, and `reason`.
- **Conflict & Scope Guards:** Rejects cross-organization users, `FIELD WORKER` privilege escalations, org-wide `ADMIN` grants, expired/invalid windows (`ends_at <= starts_at`), and overlapping active delegations for the same `(zone_id, responsibility)`.
- **Enforcement & Expiration:** Checked on every backend operation against server time (`CURRENT_TIMESTAMP`). Expired or revoked delegations immediately cease to authorize actions, and routing automatically reverts to the zone's Supervisor or Operations Manager fallback.

## 3. Role Display Names
- Stored in `organization_configs.role_labels_json` keyed by fixed internal role IDs (`ADMIN`, `OPERATIONS MANAGER`, `SITE / CREW SUPERVISOR`, `MAINTENANCE STAFF`, `FIELD WORKER`).
- Validated for length (2–40 chars), safe text (no HTML tags), and uniqueness within the organization.
- Backend authorization always checks `user.role_name` (the fixed internal identifier), never the display label.

## Phase 5 Work Order & Task Verification Lifecycle (Implemented)
- **Work Order States:** `DRAFT` → `PLANNED` → `ACTIVE` → `PENDING_VERIFICATION` → `COMPLETED`, plus `ON_HOLD` and `CANCELLED` (requiring documented reasons).
- **Canonical Task States:** `CREATED`, `ASSIGNED`, `IN_PROGRESS`, `SUBMITTED`, `CORRECTION_REQUESTED`, `VERIFIED`/`COMPLETED`, `ON_HOLD`, `CANCELLED` (legacy `'IN PROGRESS'` and `'VERIFICATION'` normalized on migration).
- **Progress Calculation Formula:** `active_total = total_tasks - cancelled`; `percent_verified = active_total > 0 ? Math.round((verified_completed / active_total) * 100) : 0`. Overdue is computed independently (`due_date < now` and status not in `VERIFIED`, `COMPLETED`, `CANCELLED`).
- **Verification & Responsibility Routing:** Worker self-verification is blocked (`403`). Verification routes via `ResponsibilityService` (assigned Supervisor → delegation → single Ops Manager fallback → `RESPONSIBILITY_ASSIGNMENT_REQUIRED` / `NO_ELIGIBLE_OPERATIONS_MANAGER`).

## Phase 6 Maintenance & Transfer Lifecycles (Implemented)
- **Maintenance:** `REPORTED` → `TRIAGED` → `APPROVED` → `ASSIGNED` → `IN_PROGRESS` → `REPAIR_COMPLETED` → `INSPECTION_PENDING` → `CLEARED` → `CLOSED` (+ `ON_HOLD`, `REJECTED`, `CANCELLED`). Legacy `OPEN`/`IN PROGRESS`/`COMPLETED` mapped canonically.
- **Asset Transfers:** `REQUESTED` → `APPROVED` → `READY_FOR_DISPATCH` → `IN_TRANSIT` → `RECEIVED` → `COMPLETED` (+ `REJECTED`, `CANCELLED`, `DISPUTED`). Asset `zone_id` moves only upon serviceable destination receipt. Overdue status is derived (`expected_arrival_at < now`). BLE proximity monitoring remains a planned Phase 8 integration (contract snapshot fields exposed only).
