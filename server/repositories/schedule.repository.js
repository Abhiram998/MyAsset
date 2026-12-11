const { connect } = require('../db/database');

class ScheduleRepository {
    async listByOrg(orgId) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        const schedules = await db.all(
            `SELECT ws.*, z.name as zone_name, l.name as location_name, u.email as responsible_email
             FROM work_schedules ws
             LEFT JOIN zones z ON ws.zone_id = z.id
             LEFT JOIN locations l ON z.location_id = l.id
             LEFT JOIN users u ON ws.responsible_user_id = u.id
             WHERE ws.organization_id = ?
             ORDER BY ws.status ASC, ws.effective_start_date DESC, ws.id DESC`,
            [orgId]
        );
        const assignments = await db.all(
            `SELECT sa.*,
                    e.first_name || ' ' || e.last_name as employee_name,
                    t.name as team_name
             FROM schedule_assignments sa
             LEFT JOIN employees e ON sa.employee_id = e.id
             LEFT JOIN teams t ON sa.team_id = t.id
             WHERE sa.organization_id = ? AND sa.is_active = ?
             ORDER BY sa.start_date DESC`,
            [orgId, activeVal]
        );
        const bySchedule = new Map();
        for (const a of assignments) {
            if (!bySchedule.has(a.schedule_id)) bySchedule.set(a.schedule_id, []);
            bySchedule.get(a.schedule_id).push(a);
        }
        return schedules.map(s => ({ ...s, assignments: bySchedule.get(s.id) || [] }));
    }

    async findById(id, orgId) {
        const db = connect();
        const schedule = await db.get(
            `SELECT ws.*, z.name as zone_name, l.name as location_name
             FROM work_schedules ws
             LEFT JOIN zones z ON ws.zone_id = z.id
             LEFT JOIN locations l ON z.location_id = l.id
             WHERE ws.id = ? AND ws.organization_id = ?`,
            [Number(id), orgId]
        );
        if (!schedule) return null;
        const activeVal = db.isPostgres ? true : 1;
        schedule.assignments = await db.all(
            `SELECT sa.*,
                    e.first_name || ' ' || e.last_name as employee_name,
                    t.name as team_name
             FROM schedule_assignments sa
             LEFT JOIN employees e ON sa.employee_id = e.id
             LEFT JOIN teams t ON sa.team_id = t.id
             WHERE sa.schedule_id = ? AND sa.organization_id = ? AND sa.is_active = ?`,
            [schedule.id, orgId, activeVal]
        );
        return schedule;
    }

    async listActiveSchedulesForEmployee(orgId, employeeId) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        return await db.all(
            `SELECT DISTINCT ws.*, sa.start_date as assign_start_date, sa.end_date as assign_end_date,
                    z.name as zone_name, z.latitude as zone_latitude, z.longitude as zone_longitude, z.geofence_radius_m
             FROM schedule_assignments sa
             JOIN work_schedules ws ON sa.schedule_id = ws.id
             LEFT JOIN zones z ON ws.zone_id = z.id
             WHERE sa.organization_id = ? AND sa.is_active = ? AND ws.status = 'ACTIVE'
               AND (
                   sa.employee_id = ?
                   OR sa.team_id IN (
                       SELECT team_id FROM team_memberships WHERE organization_id = ? AND employee_id = ? AND is_active = ?
                   )
               )
             ORDER BY ws.start_time ASC`,
            [orgId, activeVal, Number(employeeId), orgId, Number(employeeId), activeVal]
        );
    }

    async create(entry) {
        const db = connect();
        const res = await db.run(
            `INSERT INTO work_schedules (
                organization_id, name, zone_id, start_time, end_time, timezone,
                effective_start_date, effective_end_date, recurrence_days,
                break_minutes, grace_minutes, status, responsible_user_id, created_by_user_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                entry.organization_id,
                entry.name,
                entry.zone_id ?? null,
                entry.start_time,
                entry.end_time,
                entry.timezone,
                entry.effective_start_date,
                entry.effective_end_date ?? null,
                entry.recurrence_days ?? null,
                entry.break_minutes ?? 0,
                entry.grace_minutes ?? 15,
                entry.status || 'ACTIVE',
                entry.responsible_user_id ?? null,
                entry.created_by_user_id
            ]
        );
        return res.lastInsertRowid;
    }

    async update(id, orgId, updates) {
        const db = connect();
        const existing = await this.findById(id, orgId);
        if (!existing) return false;
        await db.run(
            `UPDATE work_schedules
             SET name = COALESCE(?, name),
                 zone_id = ?,
                 start_time = COALESCE(?, start_time),
                 end_time = COALESCE(?, end_time),
                 timezone = COALESCE(?, timezone),
                 effective_start_date = COALESCE(?, effective_start_date),
                 effective_end_date = ?,
                 recurrence_days = ?,
                 break_minutes = COALESCE(?, break_minutes),
                 grace_minutes = COALESCE(?, grace_minutes),
                 status = COALESCE(?, status),
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND organization_id = ?`,
            [
                updates.name ?? null,
                updates.zone_id !== undefined ? updates.zone_id : existing.zone_id,
                updates.start_time ?? null,
                updates.end_time ?? null,
                updates.timezone ?? null,
                updates.effective_start_date ?? null,
                updates.effective_end_date !== undefined ? updates.effective_end_date : existing.effective_end_date,
                updates.recurrence_days !== undefined ? updates.recurrence_days : existing.recurrence_days,
                updates.break_minutes ?? null,
                updates.grace_minutes ?? null,
                updates.status ?? null,
                Number(id),
                orgId
            ]
        );
        return true;
    }

    async createAssignment({ organization_id, schedule_id, employee_id, team_id, start_date, end_date }) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        const res = await db.run(
            `INSERT INTO schedule_assignments (organization_id, schedule_id, employee_id, team_id, start_date, end_date, is_active)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [organization_id, Number(schedule_id), employee_id ? Number(employee_id) : null, team_id ? Number(team_id) : null, start_date, end_date ?? null, activeVal]
        );
        return res.lastInsertRowid;
    }

    async deactivateAssignment(orgId, assignmentId) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        const inactiveVal = db.isPostgres ? false : 0;
        const res = await db.run(
            `UPDATE schedule_assignments SET is_active = ?, end_date = COALESCE(end_date, DATE('now')) WHERE id = ? AND organization_id = ? AND is_active = ?`,
            [inactiveVal, Number(assignmentId), orgId, activeVal]
        );
        return res.changes > 0;
    }
}

module.exports = new ScheduleRepository();
