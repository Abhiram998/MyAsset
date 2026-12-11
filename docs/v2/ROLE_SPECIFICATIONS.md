# MyAsset V2.0 — Role Specifications (Phase 2)

MyAsset retains **exactly five fixed underlying system roles**. Organizations may customize role display names (e.g., Operations Manager -> "Project Manager", Site / Crew Supervisor -> "Team Lead", Field Worker -> "Operator") without changing backend authorization rules.

---

## 1. `ADMIN` (Organization Management & Strategic Oversight)
- **Primary Responsibility:** Organization configuration, user/role governance, asset master registry, locations, security policies, audit review, and exceptional administrative overrides.
- **Navigation:** Overview, Assets, Workforce, Locations, Security, Reports, Settings.
- **Restrictions:** Not the default operator for routine daily task distribution, equipment issuance, or routine work verification. Exceptional overrides require a documented reason and server-side audit record. Cannot deactivate/demote the last active `ADMIN`.

## 2. `OPERATIONS MANAGER` (Operational Planning & Coordination)
- **Primary Responsibility:** Create work plans/tasks, allocate employees and assets, coordinate locations, manage operational assignments, approve maintenance requests, investigate alerts/exceptions, and **automatically assume supervisory responsibilities when no eligible Supervisor is assigned to a location/zone**.
- **Navigation:** Overview, Work Planning, Workforce, Equipment, Location Monitoring, Alerts & Requests.
- **Restrictions:** Cannot promote users to `ADMIN`, modify organization-wide security policies/config, permanently delete critical records, access other organizations, or alter audit logs.

## 3. `SITE / CREW SUPERVISOR` (Daily Site Coordination — Optional Role)
- **Primary Responsibility:** Manage daily operations within assigned locations/zones: view assigned team and plans, distribute tasks, issue/return allocated equipment, verify submitted work (or request corrections), report faults/issues, request maintenance/transfers, and investigate assigned-location alerts.
- **Navigation:** My Location, My Team, Tasks, Equipment, Work Verification, Issues.
- **Restrictions:** Scoped strictly to assigned locations/zones (plus active valid delegations). Cannot access unrelated locations/employees, create unrestricted org-wide plans, independently authorize inter-location transfers, modify org policies, or self-assign locations.

## 4. `MAINTENANCE STAFF` (Equipment Reliability & Safety)
- **Primary Responsibility:** View assigned/queued maintenance jobs, receive equipment for inspection, record diagnoses/repair activities/parts/costs, perform safety checks, complete maintenance, view service history, and flag equipment as unsafe.
- **Navigation:** Overview, Repair Jobs, Service Schedule, Service History.
- **Restrictions:** Cannot allocate operational assets to workers, bypass equipment return workflows, manage employee accounts, modify org settings, or resolve unrelated alerts/incidents.

## 5. `FIELD WORKER` (Task Execution & Field Reporting)
- **Primary Responsibility:** Mobile-first execution: view assigned location, view/start assigned tasks, update progress, submit work for verification, view assigned equipment, confirm receipt/return of own equipment, report faults/missing assets/issues, and view own profile/history.
- **Navigation (Mobile-First):** Home, My Tasks, My Equipment, Profile (+ prominent Report Issue quick action).
- **Restrictions:** Cannot approve/verify own work (`VERIFICATION -> COMPLETED` forbidden), assign tasks, modify own role, view unrelated employees, authorize transfers, or alter protected records.
