const crypto = require('crypto');
const { connect } = require('../db/database');
const auditService = require('./audit.service');
const responsibilityService = require('./responsibility.service');
const { assertZoneInOrg, assertAssetInOrg } = require('../utils/tenantScope');
const { isStagingDemoSimulatorEnabled } = require('../config/envIsolation');

const MAX_BATCH_SIZE = 100;
const STALE_AFTER_MS = 2 * 60 * 1000;
const OFFLINE_AFTER_MS = 5 * 60 * 1000;

function hashToken(token) {
    return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function generateGatewayToken() {
    const prefix = crypto.randomBytes(4).toString('hex');
    const secret = crypto.randomBytes(24).toString('base64url');
    const token = `macgw_${prefix}_${secret}`;
    return { prefix, token, hash: hashToken(token) };
}

function rssiToSignalQuality(rssi) {
    if (rssi === null || rssi === undefined || Number.isNaN(Number(rssi))) return 'UNKNOWN';
    const val = Number(rssi);
    if (val >= -60) return 'STRONG';
    if (val >= -75) return 'MODERATE';
    if (val >= -88) return 'WEAK';
    return 'VERY_WEAK';
}

function deriveGatewayHealth(gw, now = new Date()) {
    if (gw.status === 'REVOKED') return 'REVOKED';
    if (gw.status === 'DISABLED') return 'DISABLED';
    if (gw.scanner_status === 'ERROR' || gw.scanner_status === 'ADAPTER_UNAVAILABLE') return 'SCANNER_ERROR';
    if (!gw.last_heartbeat_at) return 'OFFLINE';
    const age = now - new Date(gw.last_heartbeat_at);
    if (age <= STALE_AFTER_MS) return 'ONLINE';
    if (age <= OFFLINE_AFTER_MS) return 'STALE';
    return 'OFFLINE';
}

class BleService {
    async authenticateGatewayToken(authHeader) {
        const raw = String(authHeader || '').trim();
        if (!raw.startsWith('Bearer macgw_')) {
            const err = new Error('Valid gateway Bearer credential required');
            err.status = 401;
            throw err;
        }
        const token = raw.slice('Bearer '.length).trim();
        const parts = token.split('_');
        if (parts.length < 3) {
            const err = new Error('Malformed gateway credential');
            err.status = 401;
            throw err;
        }
        const prefix = parts[1];
        const db = connect();
        const gw = await db.get('SELECT * FROM ble_gateways WHERE credential_prefix = ?', [prefix]);
        if (!gw) {
            const err = new Error('Invalid gateway credential');
            err.status = 401;
            throw err;
        }
        const actualHash = Buffer.from(hashToken(token), 'hex');
        const expectedHash = Buffer.from(gw.credential_hash, 'hex');
        if (actualHash.length !== expectedHash.length || !crypto.timingSafeEqual(actualHash, expectedHash)) {
            const err = new Error('Invalid gateway credential');
            err.status = 401;
            throw err;
        }
        if (gw.status !== 'ENABLED') {
            const err = new Error(`Gateway credential is ${gw.status}`);
            err.status = 401;
            throw err;
        }
        return gw;
    }

    async enrollGateway(actor, payload = {}) {
        if (actor.role_name !== 'ADMIN') {
            const err = new Error('Only Admins can enroll BLE gateways');
            err.status = 403;
            throw err;
        }
        const { name, zone_id, gateway_code = null, scan_interval_seconds = 10, upload_interval_seconds = 15, missing_threshold_seconds = 300 } = payload;
        if (!name || !String(name).trim() || !zone_id) {
            const err = new Error('name and zone_id are required');
            err.status = 400;
            throw err;
        }
        const db = connect();
        const zone = await assertZoneInOrg(db, zone_id, actor.organization_id);
        const countRow = await db.get('SELECT COUNT(*) as cnt FROM ble_gateways WHERE organization_id = ?', [actor.organization_id]);
        const code = gateway_code ? String(gateway_code).trim().toUpperCase() : `GW-${String(Number(countRow?.cnt || 0) + 1).padStart(3, '0')}`;
        const { prefix, token, hash } = generateGatewayToken();

        const res = await db.run(
            `INSERT INTO ble_gateways (
                organization_id, zone_id, gateway_code, name, credential_hash, credential_prefix,
                status, scan_interval_seconds, upload_interval_seconds, missing_threshold_seconds, created_by_user_id
            ) VALUES (?, ?, ?, ?, ?, ?, 'ENABLED', ?, ?, ?, ?)`,
            [actor.organization_id, zone.id, code, String(name).trim(), hash, prefix, Number(scan_interval_seconds), Number(upload_interval_seconds), Number(missing_threshold_seconds), actor.id]
        );
        await auditService.record({
            actor,
            action: 'ENROLLED_BLE_GATEWAY',
            entityType: 'ble_gateway',
            entityId: res.lastInsertRowid,
            newState: { gateway_code: code, name: String(name).trim(), zone_id: zone.id, credential_prefix: prefix }
        });
        const gw = await db.get('SELECT id, organization_id, zone_id, gateway_code, name, credential_prefix, status, scanner_status, scan_interval_seconds, upload_interval_seconds, missing_threshold_seconds, created_at FROM ble_gateways WHERE id = ?', [res.lastInsertRowid]);
        // Return plaintext credential ONCE at enrollment
        return { gateway: gw, credential_token: token, warning: 'Store this credential securely; it will not be shown again.' };
    }

    async rotateCredential(actor, gatewayId) {
        if (actor.role_name !== 'ADMIN') {
            const err = new Error('Only Admins can rotate gateway credentials');
            err.status = 403;
            throw err;
        }
        const db = connect();
        const gw = await db.get('SELECT * FROM ble_gateways WHERE id = ? AND organization_id = ?', [Number(gatewayId), actor.organization_id]);
        if (!gw) {
            const err = new Error('Gateway not found');
            err.status = 404;
            throw err;
        }
        if (gw.status === 'REVOKED') {
            const err = new Error('Cannot rotate credential for a revoked gateway');
            err.status = 409;
            throw err;
        }
        const { prefix, token, hash } = generateGatewayToken();
        await db.run(`UPDATE ble_gateways SET credential_hash = ?, credential_prefix = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [hash, prefix, gw.id]);
        await auditService.record({ actor, action: 'ROTATED_BLE_GATEWAY_CREDENTIAL', entityType: 'ble_gateway', entityId: gw.id, newState: { credential_prefix: prefix } });
        return { gateway_id: gw.id, credential_token: token, credential_prefix: prefix };
    }

    async revokeGateway(actor, gatewayId, reason = '') {
        if (actor.role_name !== 'ADMIN') {
            const err = new Error('Only Admins can revoke BLE gateways');
            err.status = 403;
            throw err;
        }
        const db = connect();
        const gw = await db.get('SELECT * FROM ble_gateways WHERE id = ? AND organization_id = ?', [Number(gatewayId), actor.organization_id]);
        if (!gw) {
            const err = new Error('Gateway not found');
            err.status = 404;
            throw err;
        }
        await db.run(`UPDATE ble_gateways SET status = 'REVOKED', revoked_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [gw.id]);
        await auditService.record({ actor, action: 'REVOKED_BLE_GATEWAY', entityType: 'ble_gateway', entityId: gw.id, previousState: { status: gw.status }, newState: { status: 'REVOKED' }, reason: reason || 'Revoked by Admin' });
        return { id: gw.id, status: 'REVOKED' };
    }

    async listGateways(user) {
        const db = connect();
        let rows = await db.all(
            `SELECT g.id, g.organization_id, g.zone_id, g.gateway_code, g.name, g.credential_prefix,
                    g.status, g.scanner_status, g.last_heartbeat_at, g.scan_interval_seconds,
                    g.upload_interval_seconds, g.missing_threshold_seconds, g.revoked_at, g.created_at,
                    z.name as zone_name
             FROM ble_gateways g
             LEFT JOIN zones z ON g.zone_id = z.id
             WHERE g.organization_id = ?
             ORDER BY g.id DESC`,
            [user.organization_id]
        );
        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(user);
            rows = rows.filter(r => zones.includes(Number(r.zone_id)));
        }
        const now = new Date();
        return rows.map(r => ({ ...r, health_status: deriveGatewayHealth(r, now) }));
    }

    async registerTag(actor, payload = {}) {
        if (!['ADMIN', 'OPERATIONS MANAGER'].includes(actor.role_name)) {
            const err = new Error('Only Admins or Operations Managers can register BLE tags');
            err.status = 403;
            throw err;
        }
        const { tag_identifier, tag_profile = 'IBEACON', label = null, asset_id = null } = payload;
        if (!tag_identifier || !String(tag_identifier).trim()) {
            const err = new Error('tag_identifier is required');
            err.status = 400;
            throw err;
        }
        const cleanIdent = String(tag_identifier).trim().toUpperCase();
        const cleanProfile = ['IBEACON', 'EDDYSTONE_UID', 'GENERIC_ADV'].includes(String(tag_profile).toUpperCase()) ? String(tag_profile).toUpperCase() : 'IBEACON';
        const db = connect();
        if (asset_id) await assertAssetInOrg(db, asset_id, actor.organization_id);

        try {
            const res = await db.run(
                `INSERT INTO ble_tags (organization_id, tag_identifier, tag_profile, label, asset_id, enrollment_status, created_by_user_id)
                 VALUES (?, ?, ?, ?, ?, 'ACTIVE', ?)`,
                [actor.organization_id, cleanIdent, cleanProfile, label ? String(label).trim() : null, asset_id ? Number(asset_id) : null, actor.id]
            );
            await auditService.record({ actor, action: 'REGISTERED_BLE_TAG', entityType: 'ble_tag', entityId: res.lastInsertRowid, newState: { tag_identifier: cleanIdent, asset_id: asset_id ? Number(asset_id) : null } });
            return await db.get('SELECT * FROM ble_tags WHERE id = ?', [res.lastInsertRowid]);
        } catch (err) {
            if (String(err.message).includes('UNIQUE')) {
                const cErr = new Error('Active BLE tag identifier or asset link already exists');
                cErr.status = 409;
                throw cErr;
            }
            throw err;
        }
    }

    async deactivateTag(actor, tagId) {
        if (!['ADMIN', 'OPERATIONS MANAGER'].includes(actor.role_name)) {
            const err = new Error('Only Admins or Operations Managers can deactivate BLE tags');
            err.status = 403;
            throw err;
        }
        const db = connect();
        const tag = await db.get('SELECT * FROM ble_tags WHERE id = ? AND organization_id = ?', [Number(tagId), actor.organization_id]);
        if (!tag) {
            const err = new Error('BLE tag not found');
            err.status = 404;
            throw err;
        }
        await db.run(`UPDATE ble_tags SET enrollment_status = 'INACTIVE', asset_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [tag.id]);
        await auditService.record({ actor, action: 'DEACTIVATED_BLE_TAG', entityType: 'ble_tag', entityId: tag.id, previousState: { enrollment_status: tag.enrollment_status }, newState: { enrollment_status: 'INACTIVE' } });
        return { id: tag.id, enrollment_status: 'INACTIVE' };
    }

    async listTags(user) {
        const db = connect();
        let rows = await db.all(
            `SELECT t.*, a.name as asset_name, a.tag_id as asset_tag, a.zone_id as asset_zone_id,
                    g.name as last_gateway_name, g.status as last_gateway_status, g.last_heartbeat_at as last_gateway_heartbeat, g.scanner_status as last_gateway_scanner,
                    z.name as last_zone_name
             FROM ble_tags t
             LEFT JOIN assets a ON t.asset_id = a.id
             LEFT JOIN ble_gateways g ON t.last_gateway_id = g.id
             LEFT JOIN zones z ON t.last_zone_id = z.id
             WHERE t.organization_id = ?
             ORDER BY t.id DESC`,
            [user.organization_id]
        );
        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(user);
            rows = rows.filter(r => (r.asset_zone_id && zones.includes(Number(r.asset_zone_id))) || (r.last_zone_id && zones.includes(Number(r.last_zone_id))));
        } else if (user.role_name === 'FIELD WORKER') {
            const myAssets = await db.all('SELECT asset_id FROM assignments WHERE employee_id = ? AND returned_at IS NULL', [user.employee_id || -1]);
            const ids = new Set(myAssets.map(a => Number(a.asset_id)));
            rows = rows.filter(r => r.asset_id && ids.has(Number(r.asset_id)));
        }
        const now = new Date();
        return rows.map(r => {
            let detection_status = 'NOT_MONITORED';
            if (r.enrollment_status === 'ACTIVE') {
                if (r.last_seen_at) {
                    const age = now - new Date(r.last_seen_at);
                    detection_status = age <= OFFLINE_AFTER_MS ? 'DETECTED' : 'NOT_RECENTLY_DETECTED';
                } else {
                    detection_status = 'NOT_RECENTLY_DETECTED';
                }
            }
            return { ...r, detection_status, signal_quality: rssiToSignalQuality(r.last_rssi) };
        });
    }

    async ingestHeartbeat(gateway, { scanner_status = 'OK' } = {}) {
        const cleanScanner = ['OK', 'ERROR', 'ADAPTER_UNAVAILABLE'].includes(String(scanner_status).toUpperCase()) ? String(scanner_status).toUpperCase() : 'OK';
        const db = connect();
        await db.run(
            `UPDATE ble_gateways SET last_heartbeat_at = CURRENT_TIMESTAMP, scanner_status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [cleanScanner, gateway.id]
        );
        return { gateway_id: gateway.id, status: 'OK', server_received_at: new Date().toISOString() };
    }

    async ingestObservations(gateway, observations = []) {
        if (!Array.isArray(observations) || observations.length === 0) {
            const err = new Error('observations array is required');
            err.status = 400;
            throw err;
        }
        if (observations.length > MAX_BATCH_SIZE) {
            const err = new Error(`Batch exceeds maximum size of ${MAX_BATCH_SIZE}`);
            err.status = 413;
            throw err;
        }

        const db = connect();
        const now = new Date();
        let accepted = 0;
        let duplicates = 0;
        let rejected = 0;
        let exceptions_raised = 0;

        await db.run(`UPDATE ble_gateways SET last_heartbeat_at = CURRENT_TIMESTAMP, scanner_status = 'OK', updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [gateway.id]);

        for (const obs of observations) {
            const ident = String(obs.tag_identifier || '').trim().toUpperCase();
            const key = String(obs.idempotency_key || '').trim();
            if (!ident || !key) { rejected++; continue; }

            const rssi = obs.rssi !== undefined && obs.rssi !== null ? Number(obs.rssi) : null;
            if (rssi !== null && (Number.isNaN(rssi) || rssi > 0 || rssi < -120)) { rejected++; continue; }

            const observedAt = obs.observed_at ? new Date(obs.observed_at) : now;
            if (Number.isNaN(observedAt.getTime()) || (observedAt - now) > 5 * 60 * 1000) { rejected++; continue; }

            const tag = await db.get(
                `SELECT * FROM ble_tags WHERE organization_id = ? AND tag_identifier = ? AND enrollment_status = 'ACTIVE'`,
                [gateway.organization_id, ident]
            );
            if (!tag) { rejected++; continue; }

            const existing = await db.get(
                `SELECT id FROM ble_observations WHERE gateway_id = ? AND idempotency_key = ?`,
                [gateway.id, key]
            );
            if (existing) { duplicates++; continue; }

            const signalQuality = rssiToSignalQuality(rssi);
            const isStale = (now - observedAt) > 10 * 60 * 1000;

            await db.run(
                `INSERT INTO ble_observations (organization_id, gateway_id, tag_id, asset_id, zone_id, idempotency_key, observed_at, rssi, signal_quality, scanner_status)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [gateway.organization_id, gateway.id, tag.id, tag.asset_id, gateway.zone_id, key, observedAt.toISOString(), rssi, signalQuality, 'OK']
            );
            accepted++;

            // Only update last-seen if observation is newer than existing
            if (!tag.last_seen_at || observedAt >= new Date(tag.last_seen_at)) {
                await db.run(
                    `UPDATE ble_tags SET last_seen_at = ?, last_gateway_id = ?, last_zone_id = ?, last_rssi = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
                    [observedAt.toISOString(), gateway.id, gateway.zone_id, rssi, tag.id]
                );
                if (tag.asset_id) {
                    await db.run(`UPDATE assets SET monitoring_status = 'DETECTED', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND organization_id = ?`, [tag.asset_id, gateway.organization_id]);
                }
            }

            // Transfer-aware unexpected zone movement detection (never marks transfer complete or confirms theft)
            if (!isStale && tag.asset_id) {
                const asset = await db.get('SELECT id, name, zone_id FROM assets WHERE id = ? AND organization_id = ?', [tag.asset_id, gateway.organization_id]);
                if (asset && asset.zone_id && Number(asset.zone_id) !== Number(gateway.zone_id)) {
                    const authTransfer = await db.get(
                        `SELECT id FROM asset_transfers
                         WHERE organization_id = ? AND asset_id = ?
                           AND status IN ('APPROVED', 'READY_FOR_DISPATCH', 'IN_TRANSIT')
                           AND (destination_zone_id = ? OR source_zone_id = ?)`,
                        [gateway.organization_id, asset.id, gateway.zone_id, gateway.zone_id]
                    );
                    if (!authTransfer) {
                        const dedupKey = `unexpected-zone-${tag.id}-${gateway.zone_id}`;
                        const existingExc = await db.get(
                            `SELECT id FROM ble_monitoring_exceptions WHERE organization_id = ? AND dedup_key = ? AND status = 'OPEN'`,
                            [gateway.organization_id, dedupKey]
                        );
                        if (!existingExc) {
                            await db.run(
                                `INSERT INTO ble_monitoring_exceptions (
                                    organization_id, exception_type, severity, confidence, asset_id, tag_id, gateway_id,
                                    expected_zone_id, observed_zone_id, dedup_key, message
                                ) VALUES (?, 'UNEXPECTED_ZONE_OBSERVATION', 'MEDIUM', 'MEDIUM', ?, ?, ?, ?, ?, ?, ?)`,
                                [
                                    gateway.organization_id, asset.id, tag.id, gateway.id,
                                    asset.zone_id, gateway.zone_id, dedupKey,
                                    `Potential movement requiring review: tag ${ident} (${asset.name}) observed by gateway ${gateway.gateway_code} outside expected zone without an active authorized transfer.`
                                ]
                            );
                            exceptions_raised++;
                        }
                    }
                }
            }
        }

        return { accepted, duplicates, rejected, exceptions_raised, server_received_at: now.toISOString() };
    }

    async listExceptions(user) {
        const db = connect();
        let rows = await db.all(
            `SELECT e.*, a.name as asset_name, t.tag_identifier, g.gateway_code,
                    ez.name as expected_zone_name, oz.name as observed_zone_name
             FROM ble_monitoring_exceptions e
             LEFT JOIN assets a ON e.asset_id = a.id
             LEFT JOIN ble_tags t ON e.tag_id = t.id
             LEFT JOIN ble_gateways g ON e.gateway_id = g.id
             LEFT JOIN zones ez ON e.expected_zone_id = ez.id
             LEFT JOIN zones oz ON e.observed_zone_id = oz.id
             WHERE e.organization_id = ?
             ORDER BY e.detected_at DESC, e.id DESC`,
            [user.organization_id]
        );
        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(user);
            rows = rows.filter(r =>
                (r.expected_zone_id && zones.includes(Number(r.expected_zone_id))) ||
                (r.observed_zone_id && zones.includes(Number(r.observed_zone_id)))
            );
        }
        return rows;
    }

    async resolveException(actor, id, { notes = '' } = {}) {
        if (!['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR'].includes(actor.role_name)) {
            const err = new Error('Forbidden');
            err.status = 403;
            throw err;
        }
        if (!String(notes || '').trim()) {
            const err = new Error('resolution notes are required');
            err.status = 400;
            throw err;
        }
        const db = connect();
        const ex = await db.get('SELECT * FROM ble_monitoring_exceptions WHERE id = ? AND organization_id = ?', [Number(id), actor.organization_id]);
        if (!ex) {
            const err = new Error('Monitoring exception not found');
            err.status = 404;
            throw err;
        }
        await db.run(
            `UPDATE ble_monitoring_exceptions SET status = 'RESOLVED', resolved_at = CURRENT_TIMESTAMP, resolved_by_user_id = ?, resolution_notes = ? WHERE id = ?`,
            [actor.id, String(notes).trim(), ex.id]
        );
        await auditService.record({ actor, action: 'RESOLVED_BLE_EXCEPTION', entityType: 'ble_monitoring_exception', entityId: ex.id, newState: { status: 'RESOLVED' }, reason: String(notes).trim() });
        return await db.get('SELECT * FROM ble_monitoring_exceptions WHERE id = ?', [ex.id]);
    }

    getSimulatorStatus(actor) {
        return {
            enabled: Boolean(actor && actor.role_name === 'ADMIN' && isStagingDemoSimulatorEnabled())
        };
    }

    async simulateObservation(actor, { gateway_id, tag_identifier, rssi = -55 } = {}) {
        if (!isStagingDemoSimulatorEnabled()) {
            const err = new Error('Staging BLE simulator is disabled in production');
            err.status = 403;
            throw err;
        }
        if (!actor || actor.role_name !== 'ADMIN') {
            const err = new Error('Only Admins can run the staging BLE simulator');
            err.status = 403;
            throw err;
        }
        const gwId = Number(gateway_id);
        const ident = String(tag_identifier || '').trim().toUpperCase();
        if (!gwId || !ident) {
            const err = new Error('gateway_id and tag_identifier are required');
            err.status = 400;
            throw err;
        }

        const db = connect();
        const gw = await db.get('SELECT * FROM ble_gateways WHERE id = ? AND organization_id = ?', [gwId, actor.organization_id]);
        if (!gw) {
            const err = new Error('Gateway not found');
            err.status = 404;
            throw err;
        }
        if (gw.status !== 'ENABLED') {
            const err = new Error(`Gateway is ${gw.status}`);
            err.status = 409;
            throw err;
        }

        const tag = await db.get(
            `SELECT id, tag_identifier, asset_id FROM ble_tags WHERE organization_id = ? AND tag_identifier = ? AND enrollment_status = 'ACTIVE'`,
            [actor.organization_id, ident]
        );
        if (!tag) {
            const err = new Error('Active BLE tag not found in organization');
            err.status = 404;
            throw err;
        }

        const parsedRssi = Number(rssi);
        const safeRssi = Number.isFinite(parsedRssi) && parsedRssi <= 0 && parsedRssi >= -120 ? parsedRssi : -55;
        const result = await this.ingestObservations(gw, [{
            idempotency_key: `sim-${crypto.randomUUID()}`,
            tag_identifier: tag.tag_identifier,
            rssi: safeRssi,
            observed_at: new Date().toISOString()
        }]);

        await auditService.record({
            actor,
            action: 'SIMULATED_BLE_OBSERVATION',
            entityType: 'ble_gateway',
            entityId: gw.id,
            newState: {
                is_simulated: true,
                gateway_code: gw.gateway_code,
                zone_id: gw.zone_id,
                tag_identifier: tag.tag_identifier,
                accepted: result.accepted,
                exceptions_raised: result.exceptions_raised
            }
        });

        return {
            simulated: true,
            disclaimer: 'SIMULATED observation processed by backend ingestion (not a physical BLE scan).',
            gateway: { id: gw.id, gateway_code: gw.gateway_code, name: gw.name, zone_id: gw.zone_id },
            ...result
        };
    }
}

module.exports = new BleService();
module.exports.rssiToSignalQuality = rssiToSignalQuality;
module.exports.deriveGatewayHealth = deriveGatewayHealth;
