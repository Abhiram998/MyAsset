# MyAsset V2.0 — Initial Permission Matrix (Phase 1)

Enforced centrally on the backend by `server/policies/authorization.policy.js`, `server/middleware/auth.js`, and `server/utils/tenantScope.js`. All access is **organization-isolated** and **deny-by-default**.

| Resource / Action | ADMIN | OPERATIONS MANAGER | SITE / CREW SUPERVISOR | MAINTENANCE STAFF | FIELD WORKER |
|---|---|---|---|---|---|
| **Org Config (`PUT /config`, `/apply-preset`)** | Allow (own org) | Deny (403) | Deny (403) | Deny (403) | Deny (403) |
| **Settings (`PUT /settings`)** | Allow (own org) | Deny (403) | Deny (403) | Deny (403) | Deny (403) |
| **Users (`GET/POST /users`, `PATCH role/status`)** | Allow (own org; last-admin protected) | Deny (403) | Deny (403) | Deny (403) | Deny (403) |
| **Audit Logs (`GET /audit`)** | Allow (own org) | Allow (own org) | Deny (403) | Deny (403) | Deny (403) |
| **Assets (`POST/PATCH/DELETE/restore`)** | Allow (own org) | Allow (own org) | Deny (403) | Deny (403) | Deny (403) |
| **Assets (`GET /assets`, `GET /:id/history`)** | All in org | All in org | Assigned zones + assigned | All/Maint queue in org | Assigned/historical own only |
| **Assignments (`POST /checkout`)** | Allow (own org) | Allow (own org) | Allow (assigned crew/zones) | Deny (403) | Deny (403) |
| **Assignments (`POST /:id/return`)** | Allow (own org) | Allow (own org) | Allow (assigned zones) | Deny (403) | Allow (own active checkout only) |
| **Tasks (`POST /tasks`, `DELETE`)** | Allow (own org) | Allow (own org) | Allow (assigned zones/crew) | Deny (403) | Deny (403) |
| **Tasks (`PATCH /:id/status` -> `COMPLETED`)** | Allow (own org) | Allow (own org) | Allow (assigned zones) | Deny (403) | **Deny (403 — cannot self-approve)** |
| **Tasks (`PATCH /:id/status` -> `IN PROGRESS` / `VERIFICATION`)** | Allow | Allow | Allow (assigned) | Deny | Allow (own assigned task only) |
| **Checklists (`PATCH /tasks/checklist/:itemId`)** | Allow | Allow | Allow (assigned zone) | Deny | Allow (own assigned task only) |
| **Maintenance Schedules & Completion** | Allow | Allow | View / Request | Allow | View/Submit Request only |
| **Maintenance Requests (`PATCH /:id/status`)** | Allow | Allow | Allow (assigned zone) | Allow | Deny (403) |
| **Alerts (`GET`, `PATCH /:id/resolve`)** | Allow (own org) | Allow (own org) | Allow (assigned zones) | Allow (maintenance-related) | Deny (403) |
| **RFID Devices (`/rfid`)** | Allow (own org) | Allow (own org) | Deny (403) | Deny (403) | Deny (403) |
| **Reports (`/reports/*`)** | Allow (own org) | Allow (own org) | Scoped to assigned zones | Maintenance stats only | Deny (403) |
