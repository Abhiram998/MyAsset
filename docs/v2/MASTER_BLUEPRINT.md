# MyAsset V2.0 — Master Blueprint

> **Document Status:** Initial Baseline Draft (Phase 0.5) — Clearly distinguishes **Verified Existing Functionality** from **Approved Target Architecture** and **Planned Features**.

---

## 1. Product Vision
**MyAsset** is a universal, industry-independent **Intelligent Asset & Workforce Management Platform** enabling organizations to manage physical assets across their full lifecycle, coordinate employees and teams, plan and verify operational work remotely, record GPS-verified attendance, track custody and inter-location transfers, monitor equipment maintenance, and detect potential unauthorized asset movement via BLE proximity gateways.

---

## 2. Industry-Independent Configuration Layer (Planned — Phase 1+)
- **Current Verified State:** Only `settings` (`company_name`, `notification_preferences`) and `asset_types` (6 hardcoded default names seeded on org registration) exist.
- **Approved Target:**
  - Organization profile and optional industry presets (Construction, Manufacturing, Warehousing, Facility Management, Healthcare, Education, Logistics, Landscaping, Hospitality, Field Services, General Business).
  - Configurable asset categories & category-specific attributes (extending `asset_types` & `asset_custom_fields`).
  - Configurable location types, work types, and role display names.
  - Configurable attendance policies (manual, GPS-verified, supervisor-confirmed, shift-based).
  - Configurable work verification rules (photos, checklists, text notes, attachments, readings, QR scans, supervisor confirmation).
  - Configurable maintenance, asset security policies, and module feature toggles with dependency validation.

---

## 3. Five Fixed System Roles & Flexible Supervisor Model
| System Role | Core Responsibility | Baseline Verified Status | Target V2.0 Scope |
|---|---|---|---|
| `ADMIN` | Org setup, policies, assets, users/roles, BLE gateways, audit, overrides | Partial (users/roles/assets/settings/RFID stub) | Overview, Assets, Workforce, Locations, Security, Reports, Settings |
| `OPERATIONS MANAGER` | Work planning, scheduling, allocations, transfers, maintenance approvals, exceptions | Partial (shares most Admin views; lacks work orders/transfers/approvals) | Overview, Work Planning, Workforce, Equipment, Location Monitoring, Alerts & Requests |
| `SITE / CREW SUPERVISOR` | Daily site execution, task distribution, equipment issue/return, verification | Partial (zone-scoped queries; missing optional fallback & verification UI) | My Location, My Team, Tasks, Equipment, Work Verification, Issues |
| `MAINTENANCE STAFF` | Diagnostics, repair jobs, parts/costs, safety checks, unsafe clearance | Partial (schedules & requests; UI/status mismatches) | Overview, Repair Jobs, Service Schedule, Service History |
| `FIELD WORKER` | Mobile-first check-in/out, tasks, evidence upload, equipment receipt/return, issue reporting | Broken UI (`field.html` 404 `/auth/me`, CSP-blocked, missing self-approval guard) | Home, My Tasks, My Equipment, Profile + prominent Report Issue |

**Flexible Supervisor Mechanism (Planned — Phase 2):**
- Each location optionally designates one or more Supervisors.
- When no Supervisor is assigned, supervisory tasks, equipment handoff, work verification, and operational requests route automatically to the Operations Manager.
- Temporary responsibility delegation requires an explicit audit record.

---

## 4. Universal Asset State Architecture (Planned — Phase 3)
Replace the single overloaded `assets.status` column (`AVAILABLE`, `ASSIGNED`, `IN_MAINTENANCE`, `ARCHIVED`, `MISSING`) with independent dimensions plus authoritative incident records:
1. **Lifecycle:** `Active`, `Retired`, `Disposed`
2. **Operational Condition:** `Serviceable`, `Faulty`, `Under Maintenance`, `Unsafe` *(blocks allocation until cleared)*
3. **Allocation:** `Available`, `Reserved`, `Assigned`, `In Use`, `In Transit` *(derived/validated atomically with active assignments/transfers)*
4. **Monitoring:** `Detected`, `Weak Signal`, `Undetected`, `Monitoring Unavailable`, `Not Monitored`
5. **Security Incidents:** Authoritative `security_incidents` records (`Open`, `Investigating`, `Resolved`) rather than redundant status copies on `assets`.

---

## 5. Core Operational & IoT Modules (Planned — Phases 4–9)
- **Workforce & Attendance (Phase 4):** Teams, schedules, availability, check-in/out, smartphone GPS boundary validation (never claiming continuous background web GPS tracking), break recording, audited manual verification & corrections.
- **Work Orders & Verification (Phase 5):** Work orders containing tasks (`Created → Assigned → In Progress → Submitted → Verified/Completed`, plus `Correction Requested`, `On Hold`, `Cancelled`, dynamic overdue calculation), configurable evidence, private object storage, rejection history.
- **Maintenance & Transfers (Phase 6):** Parts, costs, downtime, safety clearance gating, inter-location transfer authorization with expiring departure windows and destination receipt confirmation.
- **Remote Monitoring (Phase 7):** Role-scoped live operational overview distinguishing sensor observations from last-reported worker/task updates with explicit freshness timestamps.
- **BLE Security & `MyAsset Connect` (Phase 8):** Python 3.12 + Bleak local gateway agent with SQLite buffering, iBeacon-compatible primary tag format, signal-loss confirmation delay, authorized-transfer exclusion, `Gateway Offline` vs `Tag Undetected` distinction, and deduplicated incidents.
- **Unified Requests, Notifications & Reporting (Phase 9):** Single approval engine (transfers, replacements, maintenance, attendance corrections, reassignments, task extensions, exceptions), role/scope-aware notifications with escalation, and DB-backed filtered/CSV-safe reports.
