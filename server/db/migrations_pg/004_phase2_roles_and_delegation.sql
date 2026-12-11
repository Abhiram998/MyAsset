-- Phase 2: Location Responsibilities, Temporary Delegations, and Configurable Role Display Names (PostgreSQL)

CREATE TABLE IF NOT EXISTS location_responsibilities (
    id SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    zone_id INTEGER NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    responsibility_role TEXT NOT NULL CHECK (responsibility_role IN ('SUPERVISOR', 'OPERATIONS_MANAGER')),
    is_primary BOOLEAN NOT NULL DEFAULT TRUE,
    assigned_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    assigned_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    ended_at TIMESTAMPTZ,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_loc_resp_org_zone_active
    ON location_responsibilities(organization_id, zone_id, is_active, responsibility_role);

CREATE UNIQUE INDEX IF NOT EXISTS idx_loc_resp_unique_active_primary
    ON location_responsibilities(zone_id, responsibility_role)
    WHERE is_active = TRUE AND is_primary = TRUE;

CREATE TABLE IF NOT EXISTS responsibility_delegations (
    id SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    delegator_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    delegate_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    zone_id INTEGER REFERENCES zones(id) ON DELETE CASCADE,
    responsibilities_json TEXT NOT NULL DEFAULT '["SUPERVISORY_COORDINATION","WORK_VERIFICATION","EQUIPMENT_ISSUANCE"]',
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    reason TEXT NOT NULL,
    approved_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED', 'EXPIRED')),
    revoked_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_delegations_org_status
    ON responsibility_delegations(organization_id, status, delegate_user_id, zone_id);

ALTER TABLE organization_configs ADD COLUMN IF NOT EXISTS role_labels_json TEXT NOT NULL DEFAULT '{}';
