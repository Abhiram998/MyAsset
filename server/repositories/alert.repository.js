const { connect } = require('../db/database');

class AlertRepository {
    _scopeClause(user, params) {
        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            params.push(user.employee_id, user.employee_id);
            return ` AND (
                al.related_entity_id IN (SELECT zone_id FROM employee_zones WHERE employee_id = ?)
                OR al.related_entity_id IN (
                    SELECT a2.id FROM assets a2
                    WHERE a2.organization_id = al.organization_id
                      AND a2.zone_id IN (SELECT zone_id FROM employee_zones WHERE employee_id = ?)
                )
            )`;
        }
        if (user.role_name === 'MAINTENANCE STAFF') {
            return ` AND al.type = 'MAINTENANCE_DUE'`;
        }
        return '';
    }

    async getAlerts(user, filters = {}) {
        const db = connect();
        let query = `
            SELECT al.*, u.email as resolved_by_email,
                   a.name as asset_name, a.tag_id as asset_tag,
                   z.name as zone_name
            FROM alerts al
            LEFT JOIN users u ON al.resolved_by_id = u.id
            LEFT JOIN assets a ON al.related_entity_id = a.id
            LEFT JOIN zones z ON a.zone_id = z.id
            WHERE al.organization_id = ?
        `;
        const params = [user.organization_id];
        query += this._scopeClause(user, params);

        if (filters.status === 'unresolved') {
            query += ` AND al.is_resolved = 0`;
        } else if (filters.status === 'resolved') {
            query += ` AND al.is_resolved = 1`;
        }

        if (filters.severity) {
            query += ` AND al.severity = ?`;
            params.push(filters.severity);
        }

        query += ` ORDER BY al.created_at DESC LIMIT 100`;
        return await db.prepare(query).all(...params);
    }

    async createAlert(alertData) {
        const db = connect();
        const { organization_id, type, severity, message, related_entity_id } = alertData;

        // Deduplication: prevent duplicate unresolved alerts for the same entity and type
        if (related_entity_id) {
            const existing = await db.prepare(`
                SELECT id FROM alerts 
                WHERE organization_id = ? AND type = ? AND related_entity_id = ? AND is_resolved = 0
            `).get(organization_id, type, related_entity_id);
            if (existing) {
                return { id: existing.id, isDuplicate: true };
            }
        }

        const result = await db.prepare(`
            INSERT INTO alerts (organization_id, type, severity, message, related_entity_id, is_resolved)
            VALUES (?, ?, ?, ?, ?, FALSE)
        `).run(organization_id, type, severity || 'MEDIUM', message, related_entity_id || null);
        return { id: result.lastInsertRowid, isDuplicate: false };
    }

    async getStats(user) {
        const db = connect();
        const orgId = user.organization_id;
        const scopeParams = [orgId];
        const scopeSql = this._scopeClause(user, scopeParams);

        const totalRow = await db.prepare(`SELECT COUNT(*) as count FROM alerts al WHERE al.organization_id = ? ${scopeSql}`).get(...scopeParams);
        const total = totalRow?.count || 0;

        const unresolvedRow = await db.prepare(`SELECT COUNT(*) as count FROM alerts al WHERE al.organization_id = ? AND al.is_resolved = FALSE ${scopeSql}`).get(...scopeParams);
        const unresolved = unresolvedRow?.count || 0;

        const resolvedRow = await db.prepare(`SELECT COUNT(*) as count FROM alerts al WHERE al.organization_id = ? AND al.is_resolved = TRUE ${scopeSql}`).get(...scopeParams);
        const resolved = resolvedRow?.count || 0;

        const highSeverityRow = await db.prepare(`SELECT COUNT(*) as count FROM alerts al WHERE al.organization_id = ? AND al.is_resolved = FALSE AND al.severity = 'HIGH' ${scopeSql}`).get(...scopeParams);
        const highSeverity = highSeverityRow?.count || 0;

        return {
            total,
            unresolved,
            resolved,
            highSeverity
        };
    }

    async resolveAlert(id, userId, orgId, user = null) {
        const db = connect();
        if (user && user.role_name === 'SITE / CREW SUPERVISOR') {
            const params = [orgId, id];
            const scopeSql = this._scopeClause(user, params);
            const allowed = await db.prepare(`SELECT al.id FROM alerts al WHERE al.organization_id = ? AND al.id = ? ${scopeSql}`).get(...params);
            if (!allowed) return false;
        }
        const result = await db.prepare(`
            UPDATE alerts 
            SET is_resolved = TRUE, resolved_at = CURRENT_TIMESTAMP, resolved_by_id = ?
            WHERE id = ? AND organization_id = ?
        `).run(userId, id, orgId);
        return result.changes > 0;
    }
}

module.exports = new AlertRepository();
