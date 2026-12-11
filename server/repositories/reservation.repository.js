const { connect } = require('../db/database');

class ReservationRepository {
    async expirePast(organizationId, nowIso) {
        const db = connect();
        await db.run(
            `UPDATE asset_reservations
             SET status = 'EXPIRED'
             WHERE organization_id = ? AND status = 'ACTIVE' AND ends_at <= ?`,
            [organizationId, nowIso]
        );
    }

    async listByOrganization(user, filters = {}) {
        const db = connect();
        let sql = `
            SELECT ar.*,
                   a.name as asset_name, a.tag_id as asset_tag, a.zone_id as asset_zone_id,
                   z.name as zone_name,
                   ru.email as requested_by_email,
                   resp.email as responsible_email
            FROM asset_reservations ar
            JOIN assets a ON ar.asset_id = a.id
            LEFT JOIN zones z ON COALESCE(ar.zone_id, a.zone_id) = z.id
            JOIN users ru ON ar.requested_by_user_id = ru.id
            LEFT JOIN users resp ON ar.responsible_user_id = resp.id
            WHERE ar.organization_id = ?
        `;
        const params = [user.organization_id];

        if (user.role_name === 'FIELD WORKER') {
            sql += ' AND ar.requested_by_user_id = ?';
            params.push(user.id);
        }
        if (filters.asset_id) {
            sql += ' AND ar.asset_id = ?';
            params.push(Number(filters.asset_id));
        }
        if (filters.status) {
            sql += ' AND ar.status = ?';
            params.push(filters.status);
        }
        sql += ' ORDER BY ar.starts_at DESC, ar.id DESC';
        return await db.all(sql, params);
    }

    async findById(id, organizationId) {
        const db = connect();
        return await db.get(
            'SELECT * FROM asset_reservations WHERE id = ? AND organization_id = ?',
            [Number(id), organizationId]
        );
    }

    async findOverlappingActive(organizationId, assetId, startsAtIso, endsAtIso) {
        const db = connect();
        return await db.all(
            `SELECT * FROM asset_reservations
             WHERE organization_id = ? AND asset_id = ? AND status = 'ACTIVE'
               AND starts_at < ? AND ends_at > ?`,
            [organizationId, Number(assetId), endsAtIso, startsAtIso]
        );
    }

    async findActiveForAssetNow(organizationId, assetId, nowIso) {
        const db = connect();
        return await db.get(
            `SELECT * FROM asset_reservations
             WHERE organization_id = ? AND asset_id = ? AND status = 'ACTIVE'
               AND starts_at <= ? AND ends_at > ?
             ORDER BY starts_at ASC LIMIT 1`,
            [organizationId, Number(assetId), nowIso, nowIso]
        );
    }

    async create(entry) {
        const db = connect();
        const res = await db.run(
            `INSERT INTO asset_reservations (
                organization_id, asset_id, requested_by_user_id, responsible_user_id,
                zone_id, work_reference, starts_at, ends_at, status, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?)`,
            [
                entry.organization_id,
                entry.asset_id,
                entry.requested_by_user_id,
                entry.responsible_user_id ?? null,
                entry.zone_id ?? null,
                entry.work_reference ?? null,
                entry.starts_at,
                entry.ends_at,
                entry.notes ?? null
            ]
        );
        return res.lastInsertRowid;
    }

    async cancel(id, organizationId, cancelledByUserId, reason) {
        const db = connect();
        await db.run(
            `UPDATE asset_reservations
             SET status = 'CANCELLED', cancelled_by_user_id = ?, cancelled_at = CURRENT_TIMESTAMP, cancel_reason = ?
             WHERE id = ? AND organization_id = ? AND status = 'ACTIVE'`,
            [cancelledByUserId, reason || null, Number(id), organizationId]
        );
    }
}

module.exports = new ReservationRepository();
