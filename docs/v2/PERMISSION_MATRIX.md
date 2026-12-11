# MyAsset V2.0 — Comprehensive Permission Matrix (Phase 2)

Enforced centrally on the backend (**deny-by-default**) via `server/policies/authorization.policy.js`, `server/services/responsibility.service.js`, `server/services/delegation.service.js`, and `server/utils/tenantScope.js`.
All permissions are strictly scoped to the caller's `organization_id` (`tenantScope`). Role display names never affect backend permissions.

---

## Permission Verbs
- **View** | **Create** | **Update** | **Assign** | **Approve** | **Verify** | **Resolve** | **Archive** | **Configure** | **Export**

---

## Matrix by Resource & Operation

| Resource / Operation | `ADMIN` | `OPERATIONS MANAGER` | `SITE / CREW SUPERVISOR` | `MAINTENANCE STAFF` | `FIELD WORKER` |
|---|---|---|---|---|---|
| **Org Config & Display Names** (`GET /config`) | View (org) | View (org) | View (org) | View (org) | View (org) |
| **Org Config & Display Names** (`PUT /config`, `/apply-preset`, `/role-labels`) | Configure (org, audited) | Deny (403) | Deny (403) | Deny (403) | Deny (403) |
| **Users & Roles** (`GET/POST /users`, `PATCH role/status`) | View, Create, Assign, Update (org; last-admin protected) | Deny (403) | Deny (403) | Deny (403) | Deny (403) |
| **Audit Logs** (`GET /audit`) | View (org) | View (org) | Deny (403) | Deny (403) | Deny (403) |
| **Location Responsibilities** (`GET /responsibilities`, `/resolve`) | View, Assign, Update (org) | View, Assign, Update (org) | View (assigned zones) | Deny (403) | Deny (403) |
| **Temporary Delegations** (`POST/PATCH/GET /delegations`) | View, Create, Approve, Resolve/Revoke (org) | View, Create, Approve, Revoke (org ops scope) | View (own/received), Create request | Deny (403) | Deny (403) |
| **Locations & Zones** (`GET /locations`, `GET /zones`) | View (org) | View (org) | View (assigned zones + delegated) | View (zones w/ maint assets) | View (assigned zone) |
| **Locations & Zones** (`POST/PATCH /locations`, `/zones`) | Create, Update (org) | Create, Update (org) | Deny (403) | Deny (403) | Deny (403) |
| **Employees** (`GET /employees`) | View (org) | View (org) | View (assigned zones + delegated) | Deny (403) | View (self only) |
| **Employees** (`POST/PATCH /employees`) | Create, Update, Assign (org) | Create, Update, Assign (non-role fields, org) | Deny (403) | Deny (403) | Deny (403) |
| **Assets** (`GET /assets`, `GET /:id/history`) | View (org) | View (org) | View (assigned zones + delegated) | View (maint queue / org assets) | View (own active/historical custody) |
| **Assets** (`POST/PATCH/DELETE/restore`) | Create, Update, Archive (org) | Create, Update, Archive (org) | Deny (403) | Update condition/unsafe flag only (Phase 2.5+) | Deny (403) |
| **Assignments** (`POST /assignments/checkout`) | Assign (org override w/ reason) | Assign (org) | Assign (assigned zones/crew + delegated) | Deny (403) | Deny (403) |
| **Assignments** (`POST /assignments/:id/return`) | Update/Resolve (org) | Update/Resolve (org) | Update/Resolve (assigned zones + delegated) | **Deny (403)** | Update (own active custody only) |
| **Tasks** (`GET /tasks`) | View (org) | View (org) | View (assigned zones/crew + delegated) | Deny (403) | View (own assigned tasks) |
| **Tasks** (`POST /tasks`, `DELETE /tasks/:id`) | Create, Archive (org) | Create, Archive (org) | Create (assigned zones/crew + delegated) | Deny (403) | Deny (403) |
| **Tasks** (`PATCH /tasks/:id/status`) | Update, Verify (`COMPLETED`) | Update, Verify (`COMPLETED`) | Update, Verify (`COMPLETED` in assigned zones + delegated) | Deny (403) | Update (`IN PROGRESS`, `VERIFICATION` on own tasks; **Deny `COMPLETED` 403**) |
| **Task Checklists** (`PATCH /tasks/checklist/:itemId`) | Update (org) | Update (org) | Update (assigned zones + delegated) | Deny (403) | Update (own assigned task only) |
| **Maintenance Schedules** (`GET`, `POST`, `POST /:id/complete`) | View, Create, Resolve (org) | View, Create, Approve, Resolve (org) | View, Create request (assigned zones) | View, Update, Resolve/Complete | Deny (403) |
| **Maintenance Requests** (`GET`, `POST`, `PATCH /:id/status`) | View, Create, Approve, Resolve (org) | View, Create, Approve, Resolve (org) | View, Create, Approve/Update (assigned zones + delegated) | View, Update, Resolve (assigned/org) | View (own), Create (issue/fault report); **Deny status update (403)** |
| **Alerts** (`GET`, `POST`, `PATCH /:id/resolve`) | View, Create, Resolve (org) | View, Create, Resolve (org) | View, Create, Resolve (assigned zones + delegated) | View, Resolve (maint-related) | Create (missing/fault report); Deny View/Resolve (403) |
| **Reports & CSV Exports** (`GET /reports/*`) | View, Export (org) | View, Export (org) | View, Export (assigned zones) | View (maint stats only) | Deny (403) |
| **Asset Categories & Attributes** (`/categories/*`) | Create, Update, Delete (org) | Create, Update, Delete (org) | View | View | View (403 on write) |
| **Asset Lifecycle** (`PATCH /assets/:id/lifecycle`) | Transition w/ reason (org) | Transition w/ reason (org) | Deny (403) | Deny (403) | Deny (403) |
| **Asset Condition** (`PATCH /assets/:id/condition`) | Update (org) | Update (org) | Deny (403) | Update (maint-scoped assets) | Deny (403) |
| **Asset Reservations** (`/reservations/*`) | View, Create, Cancel (org) | View, Create, Cancel (org) | View, Create, Cancel (assigned/delegated zones) | View (403 on write) | View own (403 on write) |
| **QR Label & Lookup** (`GET /assets/:id/qr`, `GET /assets/qr/:token`) | View (org) | View (org) | View (assigned/delegated zones) | View (maint-scoped assets) | View (assigned assets only; 404 otherwise) |
| **Teams & Memberships** (`/teams/*`) | Full CRUD (org) | Full CRUD (org) | Add/remove members (assigned/delegated zones) | View own teams | View own teams |
| **Work Schedules** (`/schedules/*`) | Full CRUD & Assign (org) | Full CRUD & Assign (org) | View (assigned/delegated zones) | View own schedules | View own schedules |
| **Self Attendance** (`POST /attendance/events`, `/sync`) | Record own (if employee) | Record own (if employee) | Record own (if employee) | Record own | Record own |
| **Attendance Confirm & Overview** (`/attendance/overview`, `/sessions/:id/confirm`) | View, Confirm (org) | View, Confirm (org) | View, Confirm (assigned/delegated zones) | Deny (403) | Deny (403) |
| **Attendance Corrections** (`/attendance/corrections/*`) | Request, Review (org, not self) | Request, Review (org/resolved, not self) | Request, Review (assigned/delegated zones, not self) | Request own (403 on review) | Request own (403 on review) |
| **Work Orders** (`/work-orders/*`) | View, Create, Hold/Cancel, Distribute (org) | View, Create, Hold/Cancel, Distribute (org) | View, Distribute Tasks (assigned/delegated zones) | View own/team WO | View own/team WO (403 on create) |
| **Task Verification & Evidence** (`/tasks/:id/submit`, `/verify`, `/evidence/*`) | View, Verify, Download (org, not self) | View, Verify, Download (org/resolved, not self) | View, Verify, Download (assigned/delegated zones, not self) | Execute/Upload/Submit own (403 on verify) | Execute/Upload/Submit own (403 on verify) |
