const { connect } = require('../db/database');

class AuditRepository {
    async create(entry) {
        const db = connect();
        const res = await db.run(
            `INSERT INTO audit_logs (
                organization_id, actor_user_id, actor_role, action,
                entity_type, entity_id, previous_state, new_state,
                reason, correlation_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                entry.organization_id,
                entry.actor_user_id ?? null,
                entry.actor_role ?? null,
                entry.action,
                entry.entity_type,
                entry.entity_id != null ? String(entry.entity_id) : null,
                entry.previous_state ?? null,
                entry.new_state ?? null,
                entry.reason ?? null,
                entry.correlation_id ?? null
            ]
        );
        return res.lastInsertRowid;
    }

    async findByOrganization(organizationId, filters = {}) {
        const db = connect();
        let sql = `
            SELECT al.*, u.email as actor_email
            FROM audit_logs al
            LEFT JOIN users u ON al.actor_user_id = u.id
            WHERE al.organization_id = ?
        `;
        const params = [organizationId];

        if (filters.action) {
            sql += ' AND al.action = ?';
            params.push(filters.action);
        }
        if (filters.entity_type) {
            sql += ' AND al.entity_type = ?';
            params.push(filters.entity_type);
        }
        if (filters.entity_id) {
            sql += ' AND al.entity_id = ?';
            params.push(String(filters.entity_id));
        }

        const limit = Math.min(Math.max(Number(filters.limit) || 100, 1), 500);
        sql += ` ORDER BY al.created_at DESC, al.id DESC LIMIT ${limit}`;
        return await db.all(sql, params);
    }
}

module.exports = new AuditRepository();
