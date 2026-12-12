# MyAsset V2.0 — Database Schema Reference (Phase 1)

> **Dialects:** SQLite (`server/db/migrations/*.sql`) and PostgreSQL (`server/db/migrations_pg/*.sql`).
> **Status:** SQLite migrations 001–004 verified via automated tests. PostgreSQL migrations 001–003 statically parity-checked; live PostgreSQL execution pending isolated PG test DB.

---

## Migration Sequence

| SQLite Migration | PostgreSQL Migration | Scope |
|---|---|---|
| `001_initial_schema.sql` | `001_postgres_schema.sql` | Core tables (`organizations`, `roles`, `users`, `employees`, `employee_zones`, `locations`, `zones`, `asset_types`, `asset_custom_fields`, `assets`, `asset_custom_values`, `assignments`, `tasks`, `task_checklists`, `maintenance_schedules`, `maintenance_records`, `maintenance_requests`, `alerts`, `activity`, `gps_logs`, `settings`, `rfid_devices`). |
| `002_schema_enhancements.sql` | Included in `001_postgres_schema.sql` | Enhancements & indexes on V1 tables. |
| `003_phase1_auth_and_roles.sql` | `002_phase1_auth_and_roles.sql` | Idempotent 5-role seed (`ADMIN`, `OPERATIONS MANAGER`, `SITE / CREW SUPERVISOR`, `MAINTENANCE STAFF`, `FIELD WORKER`); `users.is_active`, `users.token_version`, `users.updated_at`, `idx_users_org_active`. |
| `004_phase1_audit_and_config.sql` | `003_phase1_audit_and_config.sql` | `audit_logs` + append-only triggers (`trg_audit_logs_no_update`, `trg_audit_logs_no_delete`); `organization_configs`; `location_types`; `work_types`. |

---

## Phase 1 Added Tables & Columns

### `users` (Updated in Phase 1.1)
- `is_active` (`BOOLEAN NOT NULL DEFAULT 1 / TRUE`) — Enables account deactivation without deleting historical records.
- `token_version` (`INTEGER NOT NULL DEFAULT 1`) — Incremented on role change or deactivation to immediately revoke active JWT sessions.
- `updated_at` (`DATETIME / TIMESTAMPTZ`)

### `audit_logs` (Added in Phase 1.7)
- `id` (PK), `organization_id` (FK -> `organizations`), `actor_user_id` (FK -> `users`, `ON DELETE SET NULL`), `actor_role`, `action`, `entity_type`, `entity_id`, `previous_state` (JSON text, sanitized), `new_state` (JSON text, sanitized), `reason`, `correlation_id`, `created_at`.
- **Append-Only Protection:** Application layer exposes read-only `GET /api/v1/audit` (no `POST`/`PUT`/`PATCH`/`DELETE`). Database triggers abort `UPDATE` and `DELETE` on `audit_logs` in both SQLite and PostgreSQL.

### `organization_configs`, `location_types`, `work_types` (Added in Phase 1.8)
- `organization_configs`: `organization_id` (PK/FK), `industry_preset`, `terminology_json`, `modules_json`, `policies_json`, `updated_at`.
- `location_types` & `work_types`: Per-organization configurable types with `UNIQUE(organization_id, name)` and `is_active`.

| `005_phase2_roles_and_delegation.sql` | `004_phase2_roles_and_delegation.sql` | `location_responsibilities` (with partial unique active primary index), `responsibility_delegations`, and `organization_configs.role_labels_json`. |
| `006_phase3_universal_assets.sql` | `005_phase3_universal_assets.sql` | Extends `asset_types`, `asset_custom_fields`, `asset_custom_values` (historical snapshots), `assets` (`description`, `manufacturer`, `model`, `purchase_date`, `purchase_value`, `lifecycle_status`, `operational_condition`, `monitoring_status`, `qr_token`), `assignments` (custody/condition/discrepancy), and creates `asset_reservations`. |
| `007_phase4_workforce_attendance.sql` | `006_phase4_workforce_attendance.sql` | Extends `employees`, `employee_zones`, and `zones` (geofence coords/radius); creates `employee_location_history`, `teams`, `team_memberships`, `work_schedules`, `schedule_assignments`, `attendance_sessions`, `attendance_events` (idempotency unique index), and `attendance_corrections`. |
| `008_phase5_work_orders_verification.sql` | `007_phase5_work_orders_verification.sql` | Creates `work_orders`, `work_order_resources`, `task_submissions`, `task_verification_history`, `work_offline_events` (idempotency unique index), and `work_exception_requests`; extends `tasks` (canonical states + `work_order_id`, `verification_requirements_json`) and `task_evidence` (private storage metadata). |

## Phase 6 Schema Additions (`009` SQLite / `008` PostgreSQL)
- Extended `assets` (`safety_clearance_required`).
- Extended `maintenance_requests` (`organization_id`, `zone_id`, `request_source`, `severity`, `is_safety_hazard`, `requires_approval`, `approved_by_user_id`, `approved_at`, `diagnosis`, `repair_summary`, `hold_reason`, `rejected_reason`, `cancelled_reason`, `downtime_start`, `downtime_end`, `repair_duration_minutes`, `labor_cost`, `external_service_cost`, `currency_code`, `service_provider`, `clearance_required`, `updated_at`).
- Extended `maintenance_schedules` (`organization_id`, `interval_days`, `timezone`, `assigned_staff_id`, `last_service_at`, `next_service_at`, `restrict_on_overdue`, `is_recurring`, `updated_at`) and `maintenance_records` (`organization_id`, `labor_cost`, `external_service_cost`, `parts_cost`, `total_cost`, `currency_code`, `downtime_minutes`, `service_provider`).
- Added `maintenance_parts`, `maintenance_inspections`, `asset_transfers`, and `transfer_events`.

## Phase 8 Schema Additions (`010` SQLite / `009` PostgreSQL)
- `ble_gateways` (SHA-256 `credential_hash`, `credential_prefix`, `status`, `scanner_status`, `last_heartbeat_at`, intervals).
- `ble_tags` (`tag_identifier`, `tag_profile`, unique active identifier & asset link, `last_seen_at`, `last_gateway_id`, `last_zone_id`, `last_rssi`).
- `ble_observations` (unique `(gateway_id, idempotency_key)`, `observed_at`, `rssi`, `signal_quality`).
- `ble_monitoring_exceptions` (unique open `(organization_id, dedup_key)`, `UNEXPECTED_ZONE_OBSERVATION`, resolution metadata).

## Phase 9 Schema Additions (`011` SQLite / `010` PostgreSQL)
- `notifications` (unique `(organization_id, recipient_user_id, dedup_key)`, `delivery_status`, `read_at`, `acknowledged_at`, `is_mandatory`).
- `notification_preferences`, `automation_rules` (allowlisted event types & roles), `worker_job_runs` (lease & summary history), `scheduled_reports` (truthful `NOT_CONFIGURED`/`NOT_SCHEDULED` delivery status).
