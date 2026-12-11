# MyAsset V2.0 — Workflow Specifications (Phase 2)

## 1. Flexible Supervisor Responsibility Resolution
Every operational location (`zone_id`) in an organization can have **zero or one primary active Supervisor** (and optionally a designated Operations Manager) tracked in `location_responsibilities`.

### Deterministic Resolution Algorithm (`ResponsibilityService.resolveResponsibleUser`)
Given `(organizationId, zoneId, operationType)`:
1. **Active Temporary Delegation Check:** Query `responsibility_delegations` where `organization_id = ?`, `(zone_id = ? OR zone_id IS NULL)`, `status = 'ACTIVE'`, `starts_at <= NOW()`, `ends_at > NOW()`, and the delegate user is `is_active = 1` with a valid non-`FIELD WORKER` operational role. If an active delegation covers `operationType`, return the delegate (`source: 'DELEGATION'`).
2. **Assigned Site / Crew Supervisor (Scenario A):** Query `location_responsibilities` (and fallback to `employee_zones` for active `SITE / CREW SUPERVISOR` users if no explicit primary row exists) ordered deterministically by `is_primary DESC, assigned_at ASC, user_id ASC`. If an active `SITE / CREW SUPERVISOR` exists, return that user (`source: 'ASSIGNED_SUPERVISOR'`).
3. **Operations Manager Fallback (Scenario B):** When no eligible Supervisor is assigned to the zone, resolve the zone's assigned primary `OPERATIONS MANAGER` from `location_responsibilities`, or if none is pinned to the zone, the organization's earliest active `OPERATIONS MANAGER` (`ORDER BY id ASC`, deterministic). Return that user (`source: 'OPS_MANAGER_FALLBACK'`).
4. **Configuration Gap Flag:** If no active `OPERATIONS MANAGER` exists in the organization, do **not** silently grant `ADMIN` automatic operational ownership. Return `{ resolved: false, reason: 'NO_ELIGIBLE_OPERATIONS_MANAGER', alertAdmin: true }`.

## 2. Temporary Responsibility Delegation Lifecycle
- **Creation:** Authorized delegator (`ADMIN` or `OPERATIONS MANAGER`, or `SITE / CREW SUPERVISOR` within their own assigned zone for short-term coverage approved by Ops Manager/Admin) creates a delegation specifying `delegate_user_id`, optional `zone_id`, `responsibilities_json`, `starts_at`, `ends_at`, and `reason`.
- **Conflict & Scope Guards:** Rejects cross-organization users, `FIELD WORKER` privilege escalations, org-wide `ADMIN` grants, expired/invalid windows (`ends_at <= starts_at`), and overlapping active delegations for the same `(zone_id, responsibility)`.
- **Enforcement & Expiration:** Checked on every backend operation against server time (`CURRENT_TIMESTAMP`). Expired or revoked delegations immediately cease to authorize actions, and routing automatically reverts to the zone's Supervisor or Operations Manager fallback.

## 3. Role Display Names
- Stored in `organization_configs.role_labels_json` keyed by fixed internal role IDs (`ADMIN`, `OPERATIONS MANAGER`, `SITE / CREW SUPERVISOR`, `MAINTENANCE STAFF`, `FIELD WORKER`).
- Validated for length (2–40 chars), safe text (no HTML tags), and uniqueness within the organization.
- Backend authorization always checks `user.role_name` (the fixed internal identifier), never the display label.
