-- Phase 8: BLE-Based Asset Monitoring, Gateway Management & Movement Exceptions (SQLite)
-- Kept logically independent of legacy rfid_devices table.

CREATE TABLE IF NOT EXISTS ble_gateways (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    zone_id INTEGER NOT NULL,
    gateway_code TEXT NOT NULL,
    name TEXT NOT NULL,
    credential_hash TEXT NOT NULL,
    credential_prefix TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'ENABLED' CHECK (status IN ('ENABLED', 'DISABLED', 'REVOKED')),
    scanner_status TEXT NOT NULL DEFAULT 'UNKNOWN' CHECK (scanner_status IN ('UNKNOWN', 'OK', 'ERROR', 'ADAPTER_UNAVAILABLE')),
    last_heartbeat_at DATETIME,
    scan_interval_seconds INTEGER NOT NULL DEFAULT 10,
    upload_interval_seconds INTEGER NOT NULL DEFAULT 15,
    missing_threshold_seconds INTEGER NOT NULL DEFAULT 300,
    created_by_user_id INTEGER,
    revoked_at DATETIME,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE RESTRICT,
    FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ble_gateways_org_code ON ble_gateways(organization_id, gateway_code);
CREATE INDEX IF NOT EXISTS idx_ble_gateways_prefix ON ble_gateways(credential_prefix);

CREATE TABLE IF NOT EXISTS ble_tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    tag_identifier TEXT NOT NULL,
    tag_profile TEXT NOT NULL DEFAULT 'IBEACON' CHECK (tag_profile IN ('IBEACON', 'EDDYSTONE_UID', 'GENERIC_ADV')),
    label TEXT,
    asset_id INTEGER,
    enrollment_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (enrollment_status IN ('ACTIVE', 'INACTIVE', 'REPLACED', 'FAULTY')),
    last_seen_at DATETIME,
    last_gateway_id INTEGER,
    last_zone_id INTEGER,
    last_rssi INTEGER,
    created_by_user_id INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE SET NULL,
    FOREIGN KEY (last_gateway_id) REFERENCES ble_gateways(id) ON DELETE SET NULL,
    FOREIGN KEY (last_zone_id) REFERENCES zones(id) ON DELETE SET NULL,
    FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ble_tags_active_ident ON ble_tags(organization_id, tag_identifier) WHERE enrollment_status = 'ACTIVE';
CREATE UNIQUE INDEX IF NOT EXISTS idx_ble_tags_active_asset ON ble_tags(organization_id, asset_id) WHERE enrollment_status = 'ACTIVE' AND asset_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS ble_observations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    gateway_id INTEGER NOT NULL,
    tag_id INTEGER NOT NULL,
    asset_id INTEGER,
    zone_id INTEGER NOT NULL,
    idempotency_key TEXT NOT NULL,
    observed_at DATETIME NOT NULL,
    server_received_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    rssi INTEGER,
    signal_quality TEXT,
    scanner_status TEXT NOT NULL DEFAULT 'OK',
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (gateway_id) REFERENCES ble_gateways(id) ON DELETE CASCADE,
    FOREIGN KEY (tag_id) REFERENCES ble_tags(id) ON DELETE CASCADE,
    FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE SET NULL,
    FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE RESTRICT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ble_obs_idempotency ON ble_observations(gateway_id, idempotency_key);
CREATE INDEX IF NOT EXISTS idx_ble_obs_tag_time ON ble_observations(organization_id, tag_id, observed_at);

CREATE TABLE IF NOT EXISTS ble_monitoring_exceptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    organization_id INTEGER NOT NULL,
    exception_type TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH')),
    confidence TEXT NOT NULL DEFAULT 'MEDIUM' CHECK (confidence IN ('LOW', 'MEDIUM', 'HIGH')),
    asset_id INTEGER,
    tag_id INTEGER,
    gateway_id INTEGER,
    expected_zone_id INTEGER,
    observed_zone_id INTEGER,
    transfer_id INTEGER,
    dedup_key TEXT NOT NULL,
    message TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACKNOWLEDGED', 'RESOLVED')),
    detected_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    resolved_at DATETIME,
    resolved_by_user_id INTEGER,
    resolution_notes TEXT,
    FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE CASCADE,
    FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE SET NULL,
    FOREIGN KEY (tag_id) REFERENCES ble_tags(id) ON DELETE SET NULL,
    FOREIGN KEY (gateway_id) REFERENCES ble_gateways(id) ON DELETE SET NULL,
    FOREIGN KEY (transfer_id) REFERENCES asset_transfers(id) ON DELETE SET NULL,
    FOREIGN KEY (resolved_by_user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ble_exc_open_dedup ON ble_monitoring_exceptions(organization_id, dedup_key) WHERE status = 'OPEN';
