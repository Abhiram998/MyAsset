-- Phase 8: BLE-Based Asset Monitoring, Gateway Management & Movement Exceptions (PostgreSQL)

CREATE TABLE IF NOT EXISTS ble_gateways (
    id SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    zone_id INTEGER NOT NULL REFERENCES zones(id) ON DELETE RESTRICT,
    gateway_code TEXT NOT NULL,
    name TEXT NOT NULL,
    credential_hash TEXT NOT NULL,
    credential_prefix TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ENABLED' CHECK (status IN ('ENABLED', 'DISABLED', 'REVOKED')),
    scanner_status TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (scanner_status IN ('UNKNOWN', 'OK', 'ERROR', 'ADAPTER_UNAVAILABLE')),
    last_heartbeat_at TIMESTAMPTZ,
    scan_interval_seconds INTEGER NOT NULL DEFAULT 10,
    upload_interval_seconds INTEGER NOT NULL DEFAULT 15,
    missing_threshold_seconds INTEGER NOT NULL DEFAULT 300,
    created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ble_gateways_org_code ON ble_gateways(organization_id, gateway_code);
CREATE INDEX IF NOT EXISTS idx_ble_gateways_prefix ON ble_gateways(credential_prefix);

CREATE TABLE IF NOT EXISTS ble_tags (
    id SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    tag_identifier TEXT NOT NULL,
    tag_profile TEXT NOT NULL DEFAULT 'IBEACON' CHECK (tag_profile IN ('IBEACON', 'EDDYSTONE_UID', 'GENERIC_ADV')),
    label TEXT,
    asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
    enrollment_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (enrollment_status IN ('ACTIVE', 'INACTIVE', 'REPLACED', 'FAULTY')),
    last_seen_at TIMESTAMPTZ,
    last_gateway_id INTEGER REFERENCES ble_gateways(id) ON DELETE SET NULL,
    last_zone_id INTEGER REFERENCES zones(id) ON DELETE SET NULL,
    last_rssi INTEGER,
    created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ble_tags_active_ident ON ble_tags(organization_id, tag_identifier) WHERE enrollment_status = 'ACTIVE';
CREATE UNIQUE INDEX IF NOT EXISTS idx_ble_tags_active_asset ON ble_tags(organization_id, asset_id) WHERE enrollment_status = 'ACTIVE' AND asset_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS ble_observations (
    id SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    gateway_id INTEGER NOT NULL REFERENCES ble_gateways(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES ble_tags(id) ON DELETE CASCADE,
    asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
    zone_id INTEGER NOT NULL REFERENCES zones(id) ON DELETE RESTRICT,
    idempotency_key TEXT NOT NULL,
    observed_at TIMESTAMPTZ NOT NULL,
    server_received_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    rssi INTEGER,
    signal_quality TEXT,
    scanner_status TEXT NOT NULL DEFAULT 'OK'
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ble_obs_idempotency ON ble_observations(gateway_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_ble_obs_tag_time ON ble_observations(organization_id, tag_id, observed_at);

CREATE TABLE IF NOT EXISTS ble_monitoring_exceptions (
    id SERIAL PRIMARY KEY,
    organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    exception_type TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH')),
    confidence TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (confidence IN ('LOW', 'MEDIUM', 'HIGH')),
    asset_id INTEGER REFERENCES assets(id) ON DELETE SET NULL,
    tag_id INTEGER REFERENCES ble_tags(id) ON DELETE SET NULL,
    gateway_id INTEGER REFERENCES ble_gateways(id) ON DELETE SET NULL,
    expected_zone_id INTEGER,
    observed_zone_id INTEGER,
    transfer_id INTEGER REFERENCES asset_transfers(id) ON DELETE SET NULL,
    dedup_key TEXT NOT NULL,
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
    detected_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    resolved_at TIMESTAMPTZ,
    resolved_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    resolution_notes TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ble_exc_open_dedup ON ble_monitoring_exceptions(organization_id, dedup_key) WHERE status = 'OPEN';
