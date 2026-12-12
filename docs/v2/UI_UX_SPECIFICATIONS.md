# MyAsset V2.0 — UI/UX Specifications (Phase 2)

## 1. Shared Application Shell (`client/js/shell.js` & `client/js/core.js`)
- Single unified web application with role-aware navigation, landing pages, and configured role display labels (`window.MyAsset.getRoleLabel(roleName)`).
- Strict CSP (`script-src 'self'`, `script-src-attr 'none'`). Zero inline scripts or `on*=` attributes.
- Default landing pages by role:
  - `ADMIN` -> `overview.html`
  - `OPERATIONS MANAGER` -> `overview.html`
  - `SITE / CREW SUPERVISOR` -> `locations.html` (My Location / Team / Tasks / Equipment / Verification / Issues)
  - `MAINTENANCE STAFF` -> `maintenance.html` (Overview / Repair Jobs / Service Schedule / Service History)
  - `FIELD WORKER` -> `field.html` (Mobile-first Home / My Tasks / My Equipment / Profile + Report Issue)

## 2. Role-Specific Navigation & Interface Principles
- **Admin (Desktop-first):** Overview, Assets, Workforce, Locations, Security, Reports, Settings. Shows real asset/employee/location/task/maintenance/alert/audit metrics and Responsibility & Delegation / Role Label management inside Workforce & Settings.
- **Operations Manager (Desktop-first):** Overview, Work Planning (`tasks` / `assignments`), Workforce, Equipment (`assets`), Location Monitoring (`locations`), Alerts & Requests (`alerts`, `requests`).
- **Site / Crew Supervisor (Tablet & Mobile-friendly):** My Location (`locations.html`), My Team (`employees.html`), Tasks (`tasks.html` / verification), Equipment (`assignments.html`), Work Verification, Issues (`requests.html` / `alerts.html`).
- **Maintenance Staff (Task-oriented):** Overview, Repair Jobs (`requests.html`), Service Schedule (`maintenance.html`), Service History.
- **Field Worker (Mobile-first):** Bottom tab navigation (`Home`, `My Tasks`, `My Equipment`, `Profile`) + prominent `Report Issue` quick action (`POST /api/v1/maintenance/requests` / fault alert). Prioritizes the next available task/action without complex charts or admin terminology.

## Phase 6.5 Maintenance UI Screens
- `/pages/maintenance.html` now supports: summary KPIs, Maintenance Requests & Safety Clearance table with status filtering, Report Fault/Hazard modal, Manage/Inspect drawer (Approve/Assign, Diagnosis/Progress/Costs/Duration, Parts Consumed, Formal Safety Inspection & Clearance with attempt history), and Recurring Preventive Schedule drawer (`is_recurring`, `interval_days`, `timezone`, `restrict_on_overdue`).
- `/pages/transfers.html` supports full authorized transfer workflow (`REQUESTED` → `APPROVED` → `IN_TRANSIT` → `COMPLETED` / `DISPUTED` / `CANCELLED`).
