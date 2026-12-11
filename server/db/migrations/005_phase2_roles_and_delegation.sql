-- Phase 2: Location Responsibilities, Temporary Delegations, and Configurable Role Display Names (SQLite)

CREATE TABLE IF NOT EXISTS location_responsibilities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    zone_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    responsibility_role TEXT NOT NULL CHECK (responsibility_role IN ('SUPERVISOR', 'OPERATIONS_MANAGER')),
    is_primary BOOLEAN NOT NULL DEFAULT 1,
    assigned_by_user_id INTEGER,
    assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    ended_at DATETIME,
    is_active BOOLEAN NOT NULL DEFAULT 1,
    reason TEXT,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE CASCADE,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (assigned_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_loc_resp_org_zone_active
    ON location_responsibilities(organization_id, zone_id, is_active, responsibility_role);

CREATE UNIQUE INDEX IF NOT EXISTS idx_loc_resp_unique_active_primary
    ON location_responsibilities(zone_id, responsibility_role)
    WHERE is_active = 1 AND is_primary = 1;

CREATE TABLE IF NOT EXISTS responsibility_delegations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    delegator_user_id INTEGER NOT NULL,
    delegate_user_id INTEGER NOT NULL,
    zone_id INTEGER,
    responsibilities_json TEXT NOT NULL DEFAULT '["SUPERVISORY_COORDINATION","WORK_VERIFICATION","EQUIPMENT_ISSUANCE"]',
    starts_at DATETIME NOT NULL,
    ends_at DATETIME NOT NULL,
    reason TEXT NOT NULL,
    approved_by_user_id INTEGER,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED', 'EXPIRED')),
    revoked_by_user_id INTEGER,
    revoked_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (delegator_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (delegate_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE CASCADE,
    FOREIGN KEY (approved_by_user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (revoked_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_delegations_org_status
    ON responsibility_delegations(organization_id, status, delegate_user_id, zone_id);

ALTER TABLE organization_configs ADD COLUMN role_labels_json TEXT NOT NULL DEFAULT '{}';
