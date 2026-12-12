-- Phase 6: Universal Maintenance Management, Equipment Safety Clearance & Authorized Asset Transfers (SQLite)

-- 1. Extend assets with safety clearance lock flag
ALTER TABLE assets ADD COLUMN safety_clearance_required BOOLEAN NOT NULL DEFAULT 0;

-- 2. Extend maintenance_requests for full lifecycle, safety, diagnosis, cost & downtime
ALTER TABLE maintenance_requests ADD COLUMN organization_id INTEGER;
ALTER TABLE maintenance_requests ADD COLUMN zone_id INTEGER;
ALTER TABLE maintenance_requests ADD COLUMN request_source TEXT NOT NULL DEFAULT 'INTERNAL';
ALTER TABLE maintenance_requests ADD COLUMN severity TEXT NOT NULL DEFAULT 'MEDIUM';
ALTER TABLE maintenance_requests ADD COLUMN is_safety_hazard BOOLEAN NOT NULL DEFAULT 0;
ALTER TABLE maintenance_requests ADD COLUMN requires_approval BOOLEAN NOT NULL DEFAULT 1;
ALTER TABLE maintenance_requests ADD COLUMN approved_by_user_id INTEGER;
ALTER TABLE maintenance_requests ADD COLUMN approved_at DATETIME;
ALTER TABLE maintenance_requests ADD COLUMN diagnosis TEXT;
ALTER TABLE maintenance_requests ADD COLUMN repair_summary TEXT;
ALTER TABLE maintenance_requests ADD COLUMN hold_reason TEXT;
ALTER TABLE maintenance_requests ADD COLUMN rejected_reason TEXT;
ALTER TABLE maintenance_requests ADD COLUMN cancelled_reason TEXT;
ALTER TABLE maintenance_requests ADD COLUMN downtime_start DATETIME;
ALTER TABLE maintenance_requests ADD COLUMN downtime_end DATETIME;
ALTER TABLE maintenance_requests ADD COLUMN repair_duration_minutes INTEGER DEFAULT 0;
ALTER TABLE maintenance_requests ADD COLUMN labor_cost REAL NOT NULL DEFAULT 0;
ALTER TABLE maintenance_requests ADD COLUMN external_service_cost REAL NOT NULL DEFAULT 0;
ALTER TABLE maintenance_requests ADD COLUMN currency_code TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE maintenance_requests ADD COLUMN service_provider TEXT;
ALTER TABLE maintenance_requests ADD COLUMN clearance_required BOOLEAN NOT NULL DEFAULT 0;
ALTER TABLE maintenance_requests ADD COLUMN updated_at DATETIME;

UPDATE maintenance_requests
SET organization_id = (SELECT a.organization_id FROM assets a WHERE a.id = maintenance_requests.asset_id),
    zone_id = (SELECT a.zone_id FROM assets a WHERE a.id = maintenance_requests.asset_id)
WHERE organization_id IS NULL;

-- 3. Extend maintenance_schedules for recurring preventive maintenance
ALTER TABLE maintenance_schedules ADD COLUMN organization_id INTEGER;
ALTER TABLE maintenance_schedules ADD COLUMN interval_days INTEGER;
ALTER TABLE maintenance_schedules ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC';
ALTER TABLE maintenance_schedules ADD COLUMN assigned_staff_id INTEGER;
ALTER TABLE maintenance_schedules ADD COLUMN last_service_at DATETIME;
ALTER TABLE maintenance_schedules ADD COLUMN next_service_at DATETIME;
ALTER TABLE maintenance_schedules ADD COLUMN restrict_on_overdue BOOLEAN NOT NULL DEFAULT 0;
ALTER TABLE maintenance_schedules ADD COLUMN is_recurring BOOLEAN NOT NULL DEFAULT 0;
ALTER TABLE maintenance_schedules ADD COLUMN updated_at DATETIME;

UPDATE maintenance_schedules
SET organization_id = (SELECT a.organization_id FROM assets a WHERE a.id = maintenance_schedules.asset_id)
WHERE organization_id IS NULL;

-- 4. Extend maintenance_records for real cost & downtime tracking
ALTER TABLE maintenance_records ADD COLUMN organization_id INTEGER;
ALTER TABLE maintenance_records ADD COLUMN labor_cost REAL NOT NULL DEFAULT 0;
ALTER TABLE maintenance_records ADD COLUMN external_service_cost REAL NOT NULL DEFAULT 0;
ALTER TABLE maintenance_records ADD COLUMN parts_cost REAL NOT NULL DEFAULT 0;
ALTER TABLE maintenance_records ADD COLUMN total_cost REAL NOT NULL DEFAULT 0;
ALTER TABLE maintenance_records ADD COLUMN currency_code TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE maintenance_records ADD COLUMN downtime_minutes INTEGER DEFAULT 0;
ALTER TABLE maintenance_records ADD COLUMN service_provider TEXT;

UPDATE maintenance_records
SET organization_id = (SELECT a.organization_id FROM assets a WHERE a.id = maintenance_records.asset_id)
WHERE organization_id IS NULL;

-- 5. Maintenance Parts Consumed
CREATE TABLE IF NOT EXISTS maintenance_parts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    request_id INTEGER,
    record_id INTEGER,
    part_name TEXT NOT NULL,
    part_code TEXT,
    quantity REAL NOT NULL CHECK (quantity > 0),
    unit_cost REAL NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
    total_cost REAL NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
    currency_code TEXT NOT NULL DEFAULT 'USD',
    added_by_user_id INTEGER NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (request_id) REFERENCES maintenance_requests(id) ON DELETE CASCADE,
    FOREIGN KEY (record_id) REFERENCES maintenance_records(id) ON DELETE SET NULL,
    FOREIGN KEY (added_by_user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_maint_parts_req ON maintenance_parts(organization_id, request_id);

-- 6. Formal Safety Inspection & Clearance History
CREATE TABLE IF NOT EXISTS maintenance_inspections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    request_id INTEGER NOT NULL,
    asset_id INTEGER NOT NULL,
    inspector_user_id INTEGER NOT NULL,
    checklist_json TEXT,
    functional_test_passed BOOLEAN NOT NULL DEFAULT 0,
    safety_test_passed BOOLEAN NOT NULL DEFAULT 0,
    measurements_json TEXT,
    decision TEXT NOT NULL CHECK (decision IN ('PASSED', 'FAILED', 'CLEARED', 'REJECTED')),
    notes TEXT NOT NULL,
    evidence_ids_json TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (request_id) REFERENCES maintenance_requests(id) ON DELETE CASCADE,
    FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE,
    FOREIGN KEY (inspector_user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_maint_insp_req ON maintenance_inspections(organization_id, request_id);

-- 7. Authorized Inter-Location Asset Transfers
CREATE TABLE IF NOT EXISTS asset_transfers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    code TEXT NOT NULL,
    asset_id INTEGER NOT NULL,
    source_zone_id INTEGER,
    destination_zone_id INTEGER NOT NULL,
    requested_by_user_id INTEGER NOT NULL,
    approved_by_user_id INTEGER,
    source_custodian_id INTEGER,
    destination_custodian_id INTEGER,
    window_starts_at DATETIME,
    expected_arrival_at DATETIME,
    status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (status IN (
        'REQUESTED', 'APPROVED', 'READY_FOR_DISPATCH', 'IN_TRANSIT',
        'RECEIVED', 'COMPLETED', 'REJECTED', 'CANCELLED', 'DISPUTED'
    )),
    departed_at DATETIME,
    received_at DATETIME,
    condition_at_departure TEXT,
    condition_at_arrival TEXT,
    reason TEXT,
    exception_notes TEXT,
    approved_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE,
    FOREIGN KEY (source_zone_id) REFERENCES zones(id) ON DELETE SET NULL,
    FOREIGN KEY (destination_zone_id) REFERENCES zones(id) ON DELETE RESTRICT,
    FOREIGN KEY (requested_by_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (approved_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (source_custodian_id) REFERENCES employees(id) ON DELETE SET NULL,
    FOREIGN KEY (destination_custodian_id) REFERENCES employees(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_transfers_org_code ON asset_transfers(organization_id, code);
CREATE INDEX IF NOT EXISTS idx_asset_transfers_asset_status ON asset_transfers(organization_id, asset_id, status);

-- 8. Transfer Handover & Audit Events
CREATE TABLE IF NOT EXISTS transfer_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    transfer_id INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    actor_user_id INTEGER NOT NULL,
    previous_status TEXT,
    new_status TEXT,
    condition_reported TEXT,
    notes TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (transfer_id) REFERENCES asset_transfers(id) ON DELETE CASCADE,
    FOREIGN KEY (actor_user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_transfer_events_tx ON transfer_events(organization_id, transfer_id);
