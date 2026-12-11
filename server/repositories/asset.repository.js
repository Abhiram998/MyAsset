const crypto = require('crypto');
const { connect } = require('../db/database');
const { deriveAllocationStatus, normalizeLifecycle, normalizeCondition } = require('../policies/assetState.policy');
const responsibilityService = require('../services/responsibility.service');

class AssetRepository {
    async getTypes(orgId) {
        const db = connect();
        return await db.prepare('SELECT * FROM asset_types WHERE organization_id = ? ORDER BY name ASC').all(orgId);
    }

    async createType(orgId, name) {
        const db = connect();
        return await db.prepare('INSERT INTO asset_types (organization_id, name) VALUES (?, ?)').run(orgId, name);
    }

    async getCustomFields(typeId) {
        const db = connect();
        return await db.prepare('SELECT * FROM asset_custom_fields WHERE asset_type_id = ? ORDER BY id ASC').all(typeId);
    }

    async findAll(user, filters = {}) {
        const db = connect();
        let query = `
            SELECT a.*, at.name as type_name, z.name as zone_name, l.name as location_name,
                   (
                       SELECT e.first_name || ' ' || e.last_name
                       FROM assignments asn
                       JOIN employees e ON asn.employee_id = e.id
                       WHERE asn.asset_id = a.id AND asn.returned_at IS NULL
                       ORDER BY asn.assigned_at DESC LIMIT 1
                   ) as assigned_to_name,
                   (
                       SELECT asn.employee_id
                       FROM assignments asn
                       WHERE asn.asset_id = a.id AND asn.returned_at IS NULL
                       ORDER BY asn.assigned_at DESC LIMIT 1
                   ) as assigned_to_id,
                   (
                       SELECT act.created_at
                       FROM activity act
                       WHERE act.asset_id = a.id
                       ORDER BY act.created_at DESC LIMIT 1
                   ) as last_activity_at
            FROM assets a
            JOIN asset_types at ON a.asset_type_id = at.id
            LEFT JOIN zones z ON a.zone_id = z.id
            LEFT JOIN locations l ON z.location_id = l.id
            WHERE a.organization_id = ?
        `;
        const params = [user.organization_id];

        // Do not return archived assets unless explicitly asked
        if (filters.status === 'ARCHIVED') {
            query += ` AND a.status = 'ARCHIVED'`;
        } else if (filters.includeArchived) {
            // include all
        } else {
            query += ` AND (a.status != 'ARCHIVED' OR a.status IS NULL)`;
        }

        // Role-based visibility
        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const effectiveZones = await responsibilityService.getEffectiveZonesForUser(user);
            if (!effectiveZones.length) {
                return [];
            }
            const ph = effectiveZones.map(() => '?').join(',');
            query += ` AND (
                a.zone_id IN (${ph})
                OR a.id IN (
                    SELECT asset_id FROM assignments
                    WHERE employee_id IN (
                        SELECT employee_id FROM employee_zones
                        WHERE zone_id IN (${ph})
                    ) AND returned_at IS NULL
                )
            )`;
            params.push(...effectiveZones, ...effectiveZones);
        } else if (user.role_name === 'MAINTENANCE STAFF') {
            query += ` AND (
                a.id IN (SELECT asset_id FROM maintenance_schedules)
                OR a.id IN (SELECT asset_id FROM maintenance_requests)
                OR a.id IN (SELECT asset_id FROM maintenance_records)
                OR a.status = 'IN_MAINTENANCE'
                OR COALESCE(a.operational_condition, 'SERVICEABLE') != 'SERVICEABLE'
            )`;
        } else if (user.role_name === 'FIELD WORKER') {
            // Field Worker sees strictly their own currently or previously assigned assets
            if (filters.scope === 'history') {
                query += ` AND a.id IN (SELECT asset_id FROM assignments WHERE employee_id = ? AND returned_at IS NOT NULL)`;
                params.push(user.employee_id);
            } else if (filters.scope === 'all' || filters.include_history === 'true' || filters.includeHistory) {
                query += ` AND a.id IN (SELECT asset_id FROM assignments WHERE employee_id = ?)`;
                params.push(user.employee_id);
            } else {
                // Default: current active assigned assets
                query += ` AND a.id IN (SELECT asset_id FROM assignments WHERE employee_id = ? AND returned_at IS NULL)`;
                params.push(user.employee_id);
            }
        }

        // Additional filters
        if (filters.status && filters.status !== 'all' && filters.status !== 'ARCHIVED') {
            query += ` AND a.status = ?`;
            params.push(filters.status);
        }
        if (filters.type_id) {
            query += ` AND a.asset_type_id = ?`;
            params.push(filters.type_id);
        }
        if (filters.zone_id) {
            query += ` AND a.zone_id = ?`;
            params.push(filters.zone_id);
        }
        if (filters.lifecycle_status) {
            query += ` AND COALESCE(a.lifecycle_status, CASE WHEN a.status = 'ARCHIVED' THEN 'RETIRED' ELSE 'ACTIVE' END) = ?`;
            params.push(filters.lifecycle_status);
        }
        if (filters.operational_condition) {
            query += ` AND COALESCE(a.operational_condition, 'SERVICEABLE') = ?`;
            params.push(filters.operational_condition);
        }
        if (filters.search) {
            query += ` AND (a.name LIKE ? OR a.tag_id LIKE ? OR a.serial_number LIKE ? OR COALESCE(a.manufacturer, '') LIKE ? OR COALESCE(a.model, '') LIKE ?)`;
            const term = `%${filters.search}%`;
            params.push(term, term, term, term, term);
        }

        query += ` ORDER BY a.created_at DESC`;
        const assets = await db.prepare(query).all(...params);

        const nowIso = new Date().toISOString();
        const activeReservationRows = await db.prepare(`
            SELECT asset_id FROM asset_reservations
            WHERE organization_id = ? AND status IN ('ACTIVE', 'PENDING') AND starts_at <= ? AND ends_at > ?
        `).all(user.organization_id, nowIso, nowIso);
        const reservedAssetIds = new Set(activeReservationRows.map(r => r.asset_id));

        const enrichedAssets = assets.map(asset => {
            const lifecycle_status = normalizeLifecycle(asset.lifecycle_status || (asset.status === 'ARCHIVED' ? 'RETIRED' : 'ACTIVE'));
            const operational_condition = normalizeCondition(asset.operational_condition || asset.condition);
            const allocation_status = deriveAllocationStatus({
                ...asset,
                lifecycle_status,
                operational_condition
            }, {
                hasActiveAssignment: Boolean(asset.assigned_to_id),
                hasActiveReservationNow: reservedAssetIds.has(asset.id)
            });

            if (user.role_name === 'FIELD WORKER' && asset.assigned_to_id && asset.assigned_to_id !== user.employee_id) {
                return {
                    ...asset,
                    lifecycle_status,
                    operational_condition,
                    allocation_status,
                    monitoring_status: asset.monitoring_status || 'NOT_MONITORED',
                    assigned_to_name: null,
                    assigned_to_id: null
                };
            }

            return {
                ...asset,
                lifecycle_status,
                operational_condition,
                allocation_status,
                monitoring_status: asset.monitoring_status || 'NOT_MONITORED'
            };
        });

        return enrichedAssets;
    }

    async findById(id, user) {
        const db = connect();
        let query = `
            SELECT a.*, at.name as type_name, z.name as zone_name, l.name as location_name,
                   (
                       SELECT e.first_name || ' ' || e.last_name
                       FROM assignments asn
                       JOIN employees e ON asn.employee_id = e.id
                       WHERE asn.asset_id = a.id AND asn.returned_at IS NULL
                       ORDER BY asn.assigned_at DESC LIMIT 1
                   ) as assigned_to_name,
                   (
                       SELECT asn.employee_id
                       FROM assignments asn
                       WHERE asn.asset_id = a.id AND asn.returned_at IS NULL
                       ORDER BY asn.assigned_at DESC LIMIT 1
                   ) as assigned_to_id
            FROM assets a
            JOIN asset_types at ON a.asset_type_id = at.id
            LEFT JOIN zones z ON a.zone_id = z.id
            LEFT JOIN locations l ON z.location_id = l.id
            WHERE a.id = ? AND a.organization_id = ?
        `;
        const params = [id, user.organization_id];

        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(user);
            if (!zones || zones.length === 0) {
                query += ` AND 1 = 0`;
            } else {
                const placeholders = zones.map(() => '?').join(',');
                query += ` AND (
                    a.zone_id IN (${placeholders})
                    OR a.id IN (
                        SELECT asset_id FROM assignments 
                        WHERE employee_id IN (
                            SELECT employee_id FROM employee_zones 
                            WHERE zone_id IN (${placeholders})
                        ) AND returned_at IS NULL
                    )
                )`;
                params.push(...zones, ...zones);
            }
        } else if (user.role_name === 'MAINTENANCE STAFF') {
            query += ` AND (
                a.id IN (SELECT asset_id FROM maintenance_schedules)
                OR a.id IN (SELECT asset_id FROM maintenance_requests)
                OR a.id IN (SELECT asset_id FROM maintenance_records)
                OR a.status = 'IN_MAINTENANCE'
                OR COALESCE(a.operational_condition, 'SERVICEABLE') != 'SERVICEABLE'
            )`;
        } else if (user.role_name === 'FIELD WORKER') {
            // Field worker can only view asset details if it is currently or previously assigned to them
            query += ` AND a.id IN (SELECT asset_id FROM assignments WHERE employee_id = ?)`;
            params.push(user.employee_id);
        }

        const asset = await db.prepare(query).get(...params);

        if (asset) {
            // Mask other worker's identity if asset is currently reassigned to another person
            if (user.role_name === 'FIELD WORKER' && asset.assigned_to_id && asset.assigned_to_id !== user.employee_id) {
                asset.assigned_to_name = null;
                asset.assigned_to_id = null;
            }

            asset.customValues = await db.prepare(`
                SELECT acv.field_id,
                       COALESCE(acf.name, acv.attribute_name_snapshot) as name,
                       COALESCE(acf.field_type, acv.field_type_snapshot) as field_type,
                       acv.attribute_name_snapshot,
                       acv.field_type_snapshot,
                       acv.value
                FROM asset_custom_values acv
                LEFT JOIN asset_custom_fields acf ON acv.field_id = acf.id
                WHERE acv.asset_id = ?
            `).all(asset.id);

            const nowIso = new Date().toISOString();
            const activeRes = await db.get(
                `SELECT id, starts_at, ends_at FROM asset_reservations
                 WHERE organization_id = ? AND asset_id = ? AND status = 'ACTIVE' AND starts_at <= ? AND ends_at > ?
                 LIMIT 1`,
                [user.organization_id, asset.id, nowIso, nowIso]
            );
            asset.active_reservation = activeRes || null;
            asset.allocation_status = deriveAllocationStatus(asset, {
                hasActiveAssignment: Boolean(asset.assigned_to_id),
                hasActiveReservationNow: Boolean(activeRes)
            });
        }

        return asset;
    }

    async findByQrToken(qrToken, user) {
        const db = connect();
        const row = await db.get(
            'SELECT id FROM assets WHERE qr_token = ? AND organization_id = ?',
            [String(qrToken || '').trim(), user.organization_id]
        );
        if (!row) return null;
        return await this.findById(row.id, user);
    }

    async create(assetData) {
        const db = connect();
        const {
            organization_id, asset_type_id, name, tag_id, zone_id, condition,
            serial_number, notes, custom_values, description, manufacturer,
            model, purchase_date, purchase_value, lifecycle_status, operational_condition
        } = assetData;
        const qrToken = crypto.randomBytes(16).toString('hex');
        const condNorm = operational_condition || 'SERVICEABLE';
        const lifeNorm = lifecycle_status || 'ACTIVE';
        const legacyStatus = lifeNorm !== 'ACTIVE' ? 'RETIRED' : (condNorm === 'UNDER_MAINTENANCE' ? 'IN_MAINTENANCE' : 'AVAILABLE');

        let assetId;
        const createTx = db.transaction(async () => {
            const result = await db.prepare(`
                INSERT INTO assets (
                    organization_id, asset_type_id, name, tag_id, status, zone_id,
                    condition, serial_number, notes, description, manufacturer, model,
                    purchase_date, purchase_value, lifecycle_status, operational_condition,
                    monitoring_status, qr_token, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'NOT_MONITORED', ?, CURRENT_TIMESTAMP)
            `).run(
                organization_id, asset_type_id, name, tag_id, legacyStatus, zone_id || null,
                condition || 'GOOD', serial_number || null, notes || null,
                description || null, manufacturer || null, model || null,
                purchase_date || null, purchase_value != null ? Number(purchase_value) : null,
                lifeNorm, condNorm, qrToken
            );

            assetId = result.lastInsertRowid;

            if (custom_values && Array.isArray(custom_values)) {
                for (const cv of custom_values) {
                    if (cv.field_id && cv.value !== undefined) {
                        await db.prepare(`
                            INSERT INTO asset_custom_values (asset_id, field_id, value, attribute_name_snapshot, field_type_snapshot, updated_at)
                            VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                        `).run(assetId, cv.field_id, String(cv.value), cv.attribute_name_snapshot || null, cv.field_type_snapshot || null);
                    }
                }
            }
        });

        await createTx();
        return assetId;
    }

    async update(id, assetData, user) {
        const db = connect();
        const {
            name, asset_type_id, tag_id, status, zone_id, condition, serial_number,
            notes, custom_values, description, manufacturer, model, purchase_date,
            purchase_value, lifecycle_status, operational_condition
        } = assetData;

        const existing = await this.findById(id, user);
        if (!existing) return false;

        const updateTx = db.transaction(async () => {
            await db.prepare(`
                UPDATE assets
                SET name = COALESCE(?, name),
                    asset_type_id = COALESCE(?, asset_type_id),
                    tag_id = COALESCE(?, tag_id),
                    status = COALESCE(?, status),
                    zone_id = ?,
                    condition = COALESCE(?, condition),
                    serial_number = COALESCE(?, serial_number),
                    notes = COALESCE(?, notes),
                    description = COALESCE(?, description),
                    manufacturer = COALESCE(?, manufacturer),
                    model = COALESCE(?, model),
                    purchase_date = COALESCE(?, purchase_date),
                    purchase_value = COALESCE(?, purchase_value),
                    lifecycle_status = COALESCE(?, lifecycle_status),
                    operational_condition = COALESCE(?, operational_condition),
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND organization_id = ?
            `).run(
                name !== undefined ? name : null,
                asset_type_id !== undefined ? asset_type_id : null,
                tag_id !== undefined ? tag_id : null,
                status !== undefined ? status : null,
                zone_id !== undefined ? zone_id : existing.zone_id,
                condition !== undefined ? condition : null,
                serial_number !== undefined ? serial_number : null,
                notes !== undefined ? notes : null,
                description !== undefined ? description : null,
                manufacturer !== undefined ? manufacturer : null,
                model !== undefined ? model : null,
                purchase_date !== undefined ? purchase_date : null,
                purchase_value !== undefined ? (purchase_value === null ? null : Number(purchase_value)) : null,
                lifecycle_status !== undefined ? lifecycle_status : null,
                operational_condition !== undefined ? operational_condition : null,
                id,
                user.organization_id
            );

            if (custom_values && Array.isArray(custom_values)) {
                for (const cv of custom_values) {
                    if (cv.field_id && cv.value !== undefined) {
                        await db.prepare(`
                            INSERT INTO asset_custom_values (asset_id, field_id, value, attribute_name_snapshot, field_type_snapshot, updated_at)
                            VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                            ON CONFLICT(asset_id, field_id) DO UPDATE SET
                                value = excluded.value,
                                attribute_name_snapshot = COALESCE(excluded.attribute_name_snapshot, asset_custom_values.attribute_name_snapshot),
                                field_type_snapshot = COALESCE(excluded.field_type_snapshot, asset_custom_values.field_type_snapshot),
                                updated_at = CURRENT_TIMESTAMP
                        `).run(id, cv.field_id, String(cv.value), cv.attribute_name_snapshot || null, cv.field_type_snapshot || null);
                    }
                }
            }
        });

        await updateTx();
        return true;
    }

    async archive(id, user) {
        const db = connect();
        const result = await db.prepare(`
            UPDATE assets 
            SET status = 'ARCHIVED', archived_at = CURRENT_TIMESTAMP
            WHERE id = ? AND organization_id = ?
        `).run(id, user.organization_id);
        return result.changes > 0;
    }

    async restore(id, user) {
        const db = connect();
        const result = await db.prepare(`
            UPDATE assets
            SET lifecycle_status = 'ACTIVE',
                status = CASE
                    WHEN COALESCE(operational_condition, 'SERVICEABLE') != 'SERVICEABLE' THEN 'IN_MAINTENANCE'
                    ELSE 'AVAILABLE'
                END,
                archived_at = NULL,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND organization_id = ?
        `).run(id, user.organization_id);
        return result.changes > 0;
    }

    async getAssetHistory(id, user) {
        const db = connect();
        const asset = await this.findById(id, user);
        if (!asset) return null;

        let assignmentsQuery = `
            SELECT asn.*, e.first_name || ' ' || e.last_name as employee_name,
                   u.email as assigned_by_email,
                   z.name as zone_name
            FROM assignments asn
            JOIN employees e ON asn.employee_id = e.id
            JOIN users u ON asn.assigned_by_id = u.id
            LEFT JOIN assets a ON asn.asset_id = a.id
            LEFT JOIN zones z ON a.zone_id = z.id
            WHERE asn.asset_id = ?
        `;
        const assignmentParams = [id];

        if (user.role_name === 'FIELD WORKER') {
            // Worker sees ONLY their own personal assignment records
            assignmentsQuery += ` AND asn.employee_id = ?`;
            assignmentParams.push(user.employee_id);
        } else if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(user);
            if (!zones || zones.length === 0) {
                assignmentsQuery += ` AND 1 = 0`;
            } else {
                const placeholders = zones.map(() => '?').join(',');
                assignmentsQuery += ` AND asn.employee_id IN (
                    SELECT employee_id FROM employee_zones WHERE zone_id IN (${placeholders})
                )`;
                assignmentParams.push(...zones);
            }
        }

        assignmentsQuery += ` ORDER BY asn.assigned_at DESC`;
        const assignments = await db.prepare(assignmentsQuery).all(...assignmentParams);

        let reservations = [];
        if (user.role_name === 'FIELD WORKER') {
            reservations = await db.prepare(`
                SELECT r.*, u.email as requested_by_email,
                       e.first_name || ' ' || e.last_name as requested_by_name,
                       z.name as zone_name
                FROM asset_reservations r
                JOIN users u ON r.requested_by_user_id = u.id
                LEFT JOIN employees e ON u.id = e.user_id AND e.organization_id = r.organization_id
                LEFT JOIN zones z ON r.zone_id = z.id
                WHERE r.asset_id = ? AND r.organization_id = ? AND r.requested_by_user_id = ?
                ORDER BY r.starts_at DESC
            `).all(id, user.organization_id, user.id);
        } else {
            reservations = await db.prepare(`
                SELECT r.*, u.email as requested_by_email,
                       e.first_name || ' ' || e.last_name as requested_by_name,
                       z.name as zone_name
                FROM asset_reservations r
                JOIN users u ON r.requested_by_user_id = u.id
                LEFT JOIN employees e ON u.id = e.user_id AND e.organization_id = r.organization_id
                LEFT JOIN zones z ON r.zone_id = z.id
                WHERE r.asset_id = ? AND r.organization_id = ?
                ORDER BY r.starts_at DESC
            `).all(id, user.organization_id);
        }

        let maintenance = [];
        let schedules = [];
        let alerts = [];
        let auditLogs = [];

        // Field Workers are strictly excluded from technical maintenance logs and security alerts
        if (user.role_name !== 'FIELD WORKER') {
            maintenance = await db.prepare(`
                SELECT mr.*, e.first_name || ' ' || e.last_name as technician_name
                FROM maintenance_records mr
                JOIN employees e ON mr.staff_id = e.id
                WHERE mr.asset_id = ?
                ORDER BY mr.completed_at DESC
            `).all(id);

            schedules = await db.prepare(`
                SELECT ms.*
                FROM maintenance_schedules ms
                WHERE ms.asset_id = ?
                ORDER BY ms.due_date ASC
            `).all(id);

            alerts = await db.prepare(`
                SELECT * FROM alerts
                WHERE related_entity_id = ? AND organization_id = ?
                ORDER BY created_at DESC
            `).all(id, user.organization_id);
        }

        if (user.role_name === 'ADMIN' || user.role_name === 'OPERATIONS MANAGER') {
            auditLogs = await db.prepare(`
                SELECT al.*, u.email as actor_email
                FROM audit_logs al
                LEFT JOIN users u ON al.actor_user_id = u.id
                WHERE al.organization_id = ? AND LOWER(al.entity_type) = 'asset' AND al.entity_id = ?
                ORDER BY al.created_at DESC
                LIMIT 100
            `).all(user.organization_id, id);
        }

        let activityQuery = `
            SELECT act.*, e.first_name || ' ' || e.last_name as employee_name, z.name as zone_name
            FROM activity act
            LEFT JOIN employees e ON act.employee_id = e.id
            LEFT JOIN zones z ON act.zone_id = z.id
            WHERE act.asset_id = ?
        `;
        const activityParams = [id];

        if (user.role_name === 'FIELD WORKER') {
            // Worker sees ONLY their own activity events
            activityQuery += ` AND act.employee_id = ?`;
            activityParams.push(user.employee_id);
        }

        activityQuery += ` ORDER BY act.created_at DESC`;
        const activity = await db.prepare(activityQuery).all(...activityParams);

        return {
            asset,
            assignments,
            reservations,
            maintenance,
            schedules,
            activity,
            alerts,
            auditLogs
        };
    }
}

module.exports = new AssetRepository();
