-- Phase 3: Universal Asset Management (SQLite)

-- 1. Extend asset_types (categories)
ALTER TABLE asset_types ADD COLUMN description TEXT;
ALTER TABLE asset_types ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT 1;
ALTER TABLE asset_types ADD COLUMN created_at DATETIME;
ALTER TABLE asset_types ADD COLUMN updated_at DATETIME;

CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_types_org_name_unique
    ON asset_types(organization_id, LOWER(name));

-- 2. Extend asset_custom_fields (attributes)
ALTER TABLE asset_custom_fields ADD COLUMN options_json TEXT;
ALTER TABLE asset_custom_fields ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT 1;
ALTER TABLE asset_custom_fields ADD COLUMN display_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE asset_custom_fields ADD COLUMN created_at DATETIME;

-- 3. Extend asset_custom_values (preserve historical attribute definitions)
ALTER TABLE asset_custom_values ADD COLUMN attribute_name_snapshot TEXT;
ALTER TABLE asset_custom_values ADD COLUMN field_type_snapshot TEXT;
ALTER TABLE asset_custom_values ADD COLUMN updated_at DATETIME;

-- 4. Extend assets with universal metadata, independent state dimensions & QR token
ALTER TABLE assets ADD COLUMN description TEXT;
ALTER TABLE assets ADD COLUMN manufacturer TEXT;
ALTER TABLE assets ADD COLUMN model TEXT;
ALTER TABLE assets ADD COLUMN purchase_date DATE;
ALTER TABLE assets ADD COLUMN purchase_value REAL;
ALTER TABLE assets ADD COLUMN lifecycle_status TEXT NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE assets ADD COLUMN operational_condition TEXT NOT NULL DEFAULT 'SERVICEABLE';
ALTER TABLE assets ADD COLUMN monitoring_status TEXT NOT NULL DEFAULT 'NOT_MONITORED';
ALTER TABLE assets ADD COLUMN qr_token TEXT;
ALTER TABLE assets ADD COLUMN updated_at DATETIME;

CREATE UNIQUE INDEX IF NOT EXISTS idx_assets_qr_token ON assets(qr_token) WHERE qr_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_assets_org_lifecycle ON assets(organization_id, lifecycle_status, operational_condition);

-- Backfill existing assets cleanly without data loss
UPDATE assets
SET lifecycle_status = 'RETIRED'
WHERE UPPER(COALESCE(status, '')) IN ('RETIRED', 'ARCHIVED');

UPDATE assets
SET operational_condition = 'UNDER_MAINTENANCE'
WHERE UPPER(COALESCE(status, '')) = 'IN_MAINTENANCE';

UPDATE assets
SET operational_condition = 'FAULTY'
WHERE UPPER(COALESCE(condition, '')) IN ('POOR', 'DAMAGED')
  AND operational_condition = 'SERVICEABLE';

UPDATE assets
SET qr_token = lower(hex(randomblob(16)))
WHERE qr_token IS NULL;

-- 5. Asset Reservations
CREATE TABLE IF NOT EXISTS asset_reservations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    asset_id INTEGER NOT NULL,
    requested_by_user_id INTEGER NOT NULL,
    responsible_user_id INTEGER,
    zone_id INTEGER,
    work_reference TEXT,
    starts_at DATETIME NOT NULL,
    ends_at DATETIME NOT NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CANCELLED', 'FULFILLED', 'EXPIRED')),
    notes TEXT,
    cancelled_by_user_id INTEGER,
    cancelled_at DATETIME,
    cancel_reason TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE,
    FOREIGN KEY (requested_by_user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (responsible_user_id) REFERENCES users(id) ON DELETE SET NULL,
    FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE SET NULL,
    FOREIGN KEY (cancelled_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_reservations_org_asset_active
    ON asset_reservations(organization_id, asset_id, status, starts_at, ends_at);

-- 6. Extend assignments for custody & condition tracking
ALTER TABLE assignments ADD COLUMN received_by_user_id INTEGER;
ALTER TABLE assignments ADD COLUMN condition_at_issue TEXT;
ALTER TABLE assignments ADD COLUMN condition_at_return TEXT;
ALTER TABLE assignments ADD COLUMN return_notes TEXT;
ALTER TABLE assignments ADD COLUMN discrepancy_reported BOOLEAN NOT NULL DEFAULT 0;
ALTER TABLE assignments ADD COLUMN discrepancy_notes TEXT;
