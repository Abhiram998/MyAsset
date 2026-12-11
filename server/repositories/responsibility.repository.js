const { connect } = require('../db/database');

class ResponsibilityRepository {
    async listByOrganization(organizationId, zoneId = null) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        let sql = `
            SELECT lr.*, z.name as zone_name, u.email as user_email, r.name as system_role,
                   e.first_name, e.last_name
            FROM location_responsibilities lr
            JOIN zones z ON lr.zone_id = z.id
            JOIN users u ON lr.user_id = u.id
            JOIN roles r ON u.role_id = r.id
            LEFT JOIN employees e ON u.id = e.user_id
            WHERE lr.organization_id = ? AND lr.is_active = ?
        `;
        const params = [organizationId, activeVal];
        if (zoneId) {
            sql += ' AND lr.zone_id = ?';
            params.push(Number(zoneId));
        }
        sql += ' ORDER BY z.name ASC, lr.responsibility_role ASC, lr.assigned_at ASC';
        return await db.all(sql, params);
    }

    async deactivateZoneRole(organizationId, zoneId, responsibilityRole) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        const inactiveVal = db.isPostgres ? false : 0;
        await db.run(
            `UPDATE location_responsibilities
             SET is_active = ?, ended_at = CURRENT_TIMESTAMP
             WHERE organization_id = ? AND zone_id = ? AND responsibility_role = ? AND is_active = ?`,
            [inactiveVal, organizationId, zoneId, responsibilityRole, activeVal]
        );
    }

    async deactivateByUser(organizationId, userId, reason = null) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        const inactiveVal = db.isPostgres ? false : 0;
        await db.run(
            `UPDATE location_responsibilities
             SET is_active = ?, ended_at = CURRENT_TIMESTAMP, reason = COALESCE(?, reason)
             WHERE organization_id = ? AND user_id = ? AND is_active = ?`,
            [inactiveVal, reason, organizationId, userId, activeVal]
        );
    }

    async create({ organization_id, zone_id, user_id, responsibility_role, is_primary = true, assigned_by_user_id, reason = null }) {
        const db = connect();
        const primaryVal = db.isPostgres ? Boolean(is_primary) : (is_primary ? 1 : 0);
        const activeVal = db.isPostgres ? true : 1;
        const res = await db.run(
            `INSERT INTO location_responsibilities (
                organization_id, zone_id, user_id, responsibility_role,
                is_primary, assigned_by_user_id, is_active, reason
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [organization_id, zone_id, user_id, responsibility_role, primaryVal, assigned_by_user_id, activeVal, reason]
        );
        return res.lastInsertRowid;
    }

    async findActiveAssignedUser(organizationId, zoneId, responsibilityRole, expectedSystemRole) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        return await db.get(
            `SELECT u.id as user_id, u.email, r.name as role_name, e.id as employee_id, e.first_name, e.last_name,
                    lr.id as responsibility_id, lr.assigned_at
             FROM location_responsibilities lr
             JOIN users u ON lr.user_id = u.id
             JOIN roles r ON u.role_id = r.id
             LEFT JOIN employees e ON u.id = e.user_id
             WHERE lr.organization_id = ? AND lr.zone_id = ? AND lr.responsibility_role = ?
               AND lr.is_active = ? AND u.is_active = ? AND UPPER(r.name) = ?
             ORDER BY lr.is_primary DESC, lr.assigned_at ASC, lr.user_id ASC
             LIMIT 1`,
            [organizationId, zoneId, responsibilityRole, activeVal, activeVal, expectedSystemRole]
        );
    }

    async findZoneSupervisorViaEmployeeZones(organizationId, zoneId) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        return await db.get(
            `SELECT u.id as user_id, u.email, r.name as role_name, e.id as employee_id, e.first_name, e.last_name
             FROM employee_zones ez
             JOIN employees e ON ez.employee_id = e.id
             JOIN users u ON e.user_id = u.id
             JOIN roles r ON u.role_id = r.id
             WHERE u.organization_id = ? AND ez.zone_id = ? AND u.is_active = ? AND UPPER(r.name) = 'SITE / CREW SUPERVISOR'
             ORDER BY u.id ASC
             LIMIT 1`,
            [organizationId, zoneId, activeVal]
        );
    }

    async findFallbackOperationsManager(organizationId) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        return await db.get(
            `SELECT u.id as user_id, u.email, r.name as role_name, e.id as employee_id, e.first_name, e.last_name
             FROM users u
             JOIN roles r ON u.role_id = r.id
             LEFT JOIN employees e ON u.id = e.user_id
             WHERE u.organization_id = ? AND u.is_active = ? AND UPPER(r.name) = 'OPERATIONS MANAGER'
             ORDER BY u.id ASC
             LIMIT 1`,
            [organizationId, activeVal]
        );
    }
}

module.exports = new ResponsibilityRepository();
