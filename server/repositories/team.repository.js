const { connect } = require('../db/database');

class TeamRepository {
    async listByOrg(orgId) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        const teams = await db.all(
            `SELECT t.*, z.name as zone_name, l.name as location_name,
                    (SELECT COUNT(*) FROM team_memberships tm WHERE tm.team_id = t.id AND tm.is_active = ?) as member_count
             FROM teams t
             LEFT JOIN zones z ON t.zone_id = z.id
             LEFT JOIN locations l ON z.location_id = l.id
             WHERE t.organization_id = ?
             ORDER BY t.is_active DESC, t.name ASC`,
            [activeVal, orgId]
        );
        const memberships = await db.all(
            `SELECT tm.*, e.first_name, e.last_name, e.employment_status, u.email, r.name as role_name
             FROM team_memberships tm
             JOIN employees e ON tm.employee_id = e.id
             LEFT JOIN users u ON e.user_id = u.id
             LEFT JOIN roles r ON u.role_id = r.id
             WHERE tm.organization_id = ? AND tm.is_active = ?
             ORDER BY tm.is_lead DESC, e.first_name ASC`,
            [orgId, activeVal]
        );
        const byTeam = new Map();
        for (const m of memberships) {
            if (!byTeam.has(m.team_id)) byTeam.set(m.team_id, []);
            byTeam.get(m.team_id).push(m);
        }
        return teams.map(t => ({ ...t, members: byTeam.get(t.id) || [] }));
    }

    async findById(id, orgId) {
        const db = connect();
        const team = await db.get(
            `SELECT t.*, z.name as zone_name
             FROM teams t
             LEFT JOIN zones z ON t.zone_id = z.id
             WHERE t.id = ? AND t.organization_id = ?`,
            [Number(id), orgId]
        );
        if (!team) return null;
        const activeVal = db.isPostgres ? true : 1;
        team.members = await db.all(
            `SELECT tm.*, e.first_name, e.last_name, e.employment_status, u.email, r.name as role_name
             FROM team_memberships tm
             JOIN employees e ON tm.employee_id = e.id
             LEFT JOIN users u ON e.user_id = u.id
             LEFT JOIN roles r ON u.role_id = r.id
             WHERE tm.team_id = ? AND tm.organization_id = ? AND tm.is_active = ?
             ORDER BY tm.is_lead DESC, e.first_name ASC`,
            [team.id, orgId, activeVal]
        );
        return team;
    }

    async create({ organization_id, name, description, zone_id, created_by_user_id }) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        const res = await db.run(
            `INSERT INTO teams (organization_id, name, description, zone_id, is_active, created_by_user_id)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [organization_id, name, description ?? null, zone_id ?? null, activeVal, created_by_user_id]
        );
        return res.lastInsertRowid;
    }

    async update(id, orgId, { name, description, zone_id, is_active }) {
        const db = connect();
        const existing = await this.findById(id, orgId);
        if (!existing) return false;
        const activeVal = is_active !== undefined ? (db.isPostgres ? Boolean(is_active) : (is_active ? 1 : 0)) : null;
        await db.run(
            `UPDATE teams
             SET name = COALESCE(?, name),
                 description = ?,
                 zone_id = ?,
                 is_active = COALESCE(?, is_active),
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND organization_id = ?`,
            [
                name !== undefined ? name : null,
                description !== undefined ? description : existing.description,
                zone_id !== undefined ? zone_id : existing.zone_id,
                activeVal,
                Number(id),
                orgId
            ]
        );
        return true;
    }

    async upsertMembership(orgId, teamId, employeeId, isLead) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        const leadVal = db.isPostgres ? Boolean(isLead) : (isLead ? 1 : 0);
        const existing = await db.get(
            `SELECT * FROM team_memberships WHERE organization_id = ? AND team_id = ? AND employee_id = ? AND is_active = ?`,
            [orgId, Number(teamId), Number(employeeId), activeVal]
        );
        if (existing) {
            await db.run(
                `UPDATE team_memberships SET is_lead = ? WHERE id = ?`,
                [leadVal, existing.id]
            );
            return existing.id;
        }
        const res = await db.run(
            `INSERT INTO team_memberships (organization_id, team_id, employee_id, is_lead, is_active)
             VALUES (?, ?, ?, ?, ?)`,
            [orgId, Number(teamId), Number(employeeId), leadVal, activeVal]
        );
        return res.lastInsertRowid;
    }

    async deactivateMembership(orgId, teamId, employeeId) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        const inactiveVal = db.isPostgres ? false : 0;
        const res = await db.run(
            `UPDATE team_memberships
             SET is_active = ?, left_at = CURRENT_TIMESTAMP
             WHERE organization_id = ? AND team_id = ? AND employee_id = ? AND is_active = ?`,
            [inactiveVal, orgId, Number(teamId), Number(employeeId), activeVal]
        );
        return res.changes > 0;
    }
}

module.exports = new TeamRepository();
