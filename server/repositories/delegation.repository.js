const { connect } = require('../db/database');

class DelegationRepository {
    async listByOrganization(organizationId) {
        const db = connect();
        return await db.all(
            `SELECT d.*,
                    du.email as delegator_email,
                    tu.email as delegate_email,
                    tr.name as delegate_role,
                    z.name as zone_name
             FROM responsibility_delegations d
             JOIN users du ON d.delegator_user_id = du.id
             JOIN users tu ON d.delegate_user_id = tu.id
             JOIN roles tr ON tu.role_id = tr.id
             LEFT JOIN zones z ON d.zone_id = z.id
             WHERE d.organization_id = ?
             ORDER BY d.created_at DESC, d.id DESC`,
            [organizationId]
        );
    }

    async findById(id, organizationId) {
        const db = connect();
        return await db.get(
            'SELECT * FROM responsibility_delegations WHERE id = ? AND organization_id = ?',
            [Number(id), organizationId]
        );
    }

    async create(entry) {
        const db = connect();
        const res = await db.run(
            `INSERT INTO responsibility_delegations (
                organization_id, delegator_user_id, delegate_user_id, zone_id,
                responsibilities_json, starts_at, ends_at, reason, approved_by_user_id, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
            [
                entry.organization_id,
                entry.delegator_user_id,
                entry.delegate_user_id,
                entry.zone_id ?? null,
                entry.responsibilities_json,
                entry.starts_at,
                entry.ends_at,
                entry.reason,
                entry.approved_by_user_id ?? null
            ]
        );
        return res.lastInsertRowid;
    }

    async findOverlapping(organizationId, zoneId, startsAt, endsAt) {
        const db = connect();
        if (zoneId != null) {
            return await db.all(
                `SELECT * FROM responsibility_delegations
                 WHERE organization_id = ? AND status = 'ACTIVE'
                   AND (zone_id = ? OR zone_id IS NULL)
                   AND starts_at < ? AND ends_at > ?`,
                [organizationId, Number(zoneId), endsAt, startsAt]
            );
        }
        return await db.all(
            `SELECT * FROM responsibility_delegations
             WHERE organization_id = ? AND status = 'ACTIVE'
               AND starts_at < ? AND ends_at > ?`,
            [organizationId, endsAt, startsAt]
        );
    }

    async findActiveForZoneAndOperation(organizationId, zoneId, operationType, nowIso) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        const rows = await db.all(
            `SELECT d.*, tu.email as delegate_email, tr.name as delegate_role_name,
                    te.id as delegate_employee_id, te.first_name as delegate_first_name, te.last_name as delegate_last_name
             FROM responsibility_delegations d
             JOIN users tu ON d.delegate_user_id = tu.id
             JOIN roles tr ON tu.role_id = tr.id
             LEFT JOIN employees te ON tu.id = te.user_id
             WHERE d.organization_id = ? AND d.status = 'ACTIVE'
               AND tu.is_active = ?
               AND UPPER(tr.name) IN ('OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR')
               AND (d.zone_id = ? OR d.zone_id IS NULL)
               AND d.starts_at <= ? AND d.ends_at > ?
             ORDER BY d.zone_id DESC, d.created_at DESC, d.id DESC`,
            [organizationId, activeVal, Number(zoneId), nowIso, nowIso]
        );

        for (const row of rows) {
            try {
                const list = JSON.parse(row.responsibilities_json || '[]');
                if (Array.isArray(list) && list.includes(operationType)) {
                    return row;
                }
            } catch (_) {}
        }
        return null;
    }

    async findActiveForDelegate(organizationId, delegateUserId, nowIso) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        return await db.all(
            `SELECT d.*
             FROM responsibility_delegations d
             JOIN users tu ON d.delegate_user_id = tu.id
             WHERE d.organization_id = ? AND d.delegate_user_id = ?
               AND d.status = 'ACTIVE' AND tu.is_active = ?
               AND d.starts_at <= ? AND d.ends_at > ?`,
            [organizationId, delegateUserId, activeVal, nowIso, nowIso]
        );
    }

    async revoke(id, organizationId, revokedByUserId) {
        const db = connect();
        await db.run(
            `UPDATE responsibility_delegations
             SET status = 'REVOKED', revoked_by_user_id = ?, revoked_at = CURRENT_TIMESTAMP
             WHERE id = ? AND organization_id = ? AND status = 'ACTIVE'`,
            [revokedByUserId, Number(id), organizationId]
        );
    }

    async revokeByUser(organizationId, userId, revokedByUserId) {
        const db = connect();
        await db.run(
            `UPDATE responsibility_delegations
             SET status = 'REVOKED', revoked_by_user_id = ?, revoked_at = CURRENT_TIMESTAMP
             WHERE organization_id = ? AND status = 'ACTIVE'
               AND (delegator_user_id = ? OR delegate_user_id = ?)`,
            [revokedByUserId, organizationId, userId, userId]
        );
    }
}

module.exports = new DelegationRepository();
