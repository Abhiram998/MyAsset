-- Phase 3: Universal Asset Management (PostgreSQL)

-- 1. Extend asset_types (categories)
ALTER TABLE asset_types ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE asset_types ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE asset_types ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE asset_types ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_asset_types_org_name_unique
    ON asset_types(organization_id, LOWER(name));

-- 2. Extend asset_custom_fields (attributes)
ALTER TABLE asset_custom_fields ADD COLUMN IF NOT EXISTS options_json TEXT;
ALTER TABLE asset_custom_fields ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE asset_custom_fields ADD COLUMN IF NOT EXISTS display_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE asset_custom_fields ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP;

-- 3. Extend asset_custom_values (preserve historical attribute definitions)
ALTER TABLE asset_custom_values ADD COLUMN IF NOT EXISTS attribute_name_snapshot TEXT;
ALTER TABLE asset_custom_values ADD COLUMN IF NOT EXISTS field_type_snapshot TEXT;
ALTER TABLE asset_custom_values ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;

-- 4. Extend assets with universal metadata, independent state dimensions & QR token
ALTER TABLE assets ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS manufacturer TEXT;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS model TEXT;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS purchase_date DATE;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS purchase_value DOUBLE PRECISION;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS lifecycle_status TEXT NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE assets ADD COLUMN IF NOT EXISTS operational_condition TEXT NOT NULL DEFAULT 'SERVICEABLE';
ALTER TABLE assets ADD COLUMN IF NOT EXISTS monitoring_status TEXT NOT NULL DEFAULT 'NOT_MONITORED';
ALTER TABLE assets ADD COLUMN IF NOT EXISTS qr_token TEXT;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_assets_qr_token ON assets(qr_token) WHERE qr_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_assets_org_lifecycle ON assets(organization_id, lifecycle_status, operational_condition);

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
SET qr_token = md5(random()::text || clock_timestamp()::text || id::text)
WHERE qr_token IS NULL;

-- 5. Asset Reservations
CREATE TABLE IF NOT EXISTS asset_reservations (
    id SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    asset_id INTEGER NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    requested_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    responsible_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    zone_id INTEGER REFERENCES zones(id) ON DELETE SET NULL,
    work_reference TEXT,
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'CANCELLED', 'FULFILLED', 'EXPIRED')),
    notes TEXT,
    cancelled_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    cancelled_at TIMESTAMPTZ,
    cancel_reason TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_reservations_org_asset_active
    ON asset_reservations(organization_id, asset_id, status, starts_at, ends_at);

-- 6. Extend assignments for custody & condition tracking
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS received_by_user_id INTEGER;
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS condition_at_issue TEXT;
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS condition_at_return TEXT;
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS return_notes TEXT;
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS discrepancy_reported BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE assignments ADD COLUMN IF NOT EXISTS discrepancy_notes TEXT;
