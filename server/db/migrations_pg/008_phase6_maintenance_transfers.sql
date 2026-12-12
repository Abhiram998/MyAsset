-- Phase 6: Universal Maintenance Management, Equipment Safety Clearance & Authorized Asset Transfers (PostgreSQL)

ALTER TABLE assets ADD COLUMN IF NOT EXISTS safety_clearance_required BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS zone_id INTEGER REFERENCES zones(id) ON DELETE SET NULL;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS request_source TEXT NOT NULL DEFAULT 'INTERNAL';
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS severity TEXT NOT NULL DEFAULT 'MEDIUM';
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS is_safety_hazard BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS requires_approval BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS approved_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS diagnosis TEXT;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS repair_summary TEXT;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS hold_reason TEXT;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS rejected_reason TEXT;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS cancelled_reason TEXT;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS downtime_start TIMESTAMPTZ;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS downtime_end TIMESTAMPTZ;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS repair_duration_minutes INTEGER DEFAULT 0;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS labor_cost NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS external_service_cost NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS currency_code TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS service_provider TEXT;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS clearance_required BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE maintenance_requests ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE maintenance_schedules ADD COLUMN IF NOT EXISTS organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE maintenance_schedules ADD COLUMN IF NOT EXISTS interval_days INTEGER;
ALTER TABLE maintenance_schedules ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'UTC';
ALTER TABLE maintenance_schedules ADD COLUMN IF NOT EXISTS assigned_staff_id INTEGER REFERENCES employees(id) ON DELETE SET NULL;
ALTER TABLE maintenance_schedules ADD COLUMN IF NOT EXISTS last_service_at TIMESTAMPTZ;
ALTER TABLE maintenance_schedules ADD COLUMN IF NOT EXISTS next_service_at TIMESTAMPTZ;
ALTER TABLE maintenance_schedules ADD COLUMN IF NOT EXISTS restrict_on_overdue BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE maintenance_schedules ADD COLUMN IF NOT EXISTS is_recurring BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE maintenance_schedules ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS organization_id INTEGER REFERENCES organizations(id) ON DELETE CASCADE;
ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS labor_cost NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS external_service_cost NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS parts_cost NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS total_cost NUMERIC(12,2) NOT NULL DEFAULT 0;
ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS currency_code TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS downtime_minutes INTEGER DEFAULT 0;
ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS service_provider TEXT;

CREATE TABLE IF NOT EXISTS maintenance_parts (
    id SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    request_id INTEGER REFERENCES maintenance_requests(id) ON DELETE CASCADE,
    record_id INTEGER REFERENCES maintenance_records(id) ON DELETE SET NULL,
    part_name TEXT NOT NULL,
    part_code TEXT,
    quantity NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
    unit_cost NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
    total_cost NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (total_cost >= 0),
    currency_code TEXT NOT NULL DEFAULT 'USD',
    added_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_maint_parts_req ON maintenance_parts(organization_id, request_id);

CREATE TABLE IF NOT EXISTS maintenance_inspections (
    id SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    request_id INTEGER NOT NULL REFERENCES maintenance_requests(id) ON DELETE CASCADE,
    asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    inspector_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    checklist_json TEXT,
    functional_test_passed BOOLEAN NOT NULL DEFAULT FALSE,
    safety_test_passed BOOLEAN NOT NULL DEFAULT FALSE,
    measurements_json TEXT,
    decision TEXT NOT NULL CHECK (decision IN ('PASSED', 'FAILED', 'CLEARED', 'REJECTED')),
    notes TEXT NOT NULL,
    evidence_ids_json TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_maint_insp_req ON maintenance_inspections(organization_id, request_id);

CREATE TABLE IF NOT EXISTS asset_transfers (
    id SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    source_zone_id INTEGER REFERENCES zones(id) ON DELETE SET NULL,
    destination_zone_id INTEGER NOT NULL REFERENCES zones(id) ON DELETE RESTRICT,
    requested_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    approved_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    source_custodian_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
    destination_custodian_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
    window_starts_at TIMESTAMPTZ,
    expected_arrival_at TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (status IN (
        'REQUESTED', 'APPROVED', 'READY_FOR_DISPATCH', 'IN_TRANSIT',
        'RECEIVED', 'COMPLETED', 'REJECTED', 'CANCELLED', 'DISPUTED'
    )),
    departed_at TIMESTAMPTZ,
    received_at TIMESTAMPTZ,
    condition_at_departure TEXT,
    condition_at_arrival TEXT,
    reason TEXT,
    exception_notes TEXT,
    approved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_transfers_org_code ON asset_transfers(organization_id, code);
CREATE INDEX IF NOT EXISTS idx_asset_transfers_asset_status ON asset_transfers(organization_id, asset_id, status);

CREATE TABLE IF NOT EXISTS transfer_events (
    id SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    transfer_id INTEGER NOT NULL REFERENCES asset_transfers(id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    actor_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    previous_status TEXT,
    new_status TEXT,
    condition_reported TEXT,
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_transfer_events_tx ON transfer_events(organization_id, transfer_id);
