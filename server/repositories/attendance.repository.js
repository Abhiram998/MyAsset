const { connect } = require('../db/database');

class AttendanceRepository {
    async findEventByIdempotencyKey(orgId, key) {
        const db = connect();
        return await db.get(
            `SELECT * FROM attendance_events WHERE organization_id = ? AND idempotency_key = ?`,
            [orgId, String(key)]
        );
    }

    async findActiveSessionForEmployee(orgId, employeeId) {
        const db = connect();
        return await db.get(
            `SELECT * FROM attendance_sessions
             WHERE organization_id = ? AND employee_id = ? AND status IN ('CHECKED_IN', 'ON_BREAK')
             ORDER BY check_in_at DESC LIMIT 1`,
            [orgId, Number(employeeId)]
        );
    }

    async findSessionById(id, orgId) {
        const db = connect();
        return await db.get(
            `SELECT s.*, e.first_name || ' ' || e.last_name as employee_name, z.name as zone_name, ws.name as schedule_name
             FROM attendance_sessions s
             JOIN employees e ON s.employee_id = e.id
             LEFT JOIN zones z ON s.zone_id = z.id
             LEFT JOIN work_schedules ws ON s.schedule_id = ws.id
             WHERE s.id = ? AND s.organization_id = ?`,
            [Number(id), orgId]
        );
    }

    async listSessions(orgId, filters = {}) {
        const db = connect();
        let sql = `
            SELECT s.*, e.first_name || ' ' || e.last_name as employee_name,
                   z.name as zone_name, ws.name as schedule_name
            FROM attendance_sessions s
            JOIN employees e ON s.employee_id = e.id
            LEFT JOIN zones z ON s.zone_id = z.id
            LEFT JOIN work_schedules ws ON s.schedule_id = ws.id
            WHERE s.organization_id = ?
        `;
        const params = [orgId];
        if (filters.employee_id) {
            sql += ' AND s.employee_id = ?';
            params.push(Number(filters.employee_id));
        }
        if (filters.work_date) {
            sql += ' AND s.work_date = ?';
            params.push(filters.work_date);
        }
        if (filters.status) {
            sql += ' AND s.status = ?';
            params.push(filters.status);
        }
        if (filters.verification_status) {
            sql += ' AND s.verification_status = ?';
            params.push(filters.verification_status);
        }
        sql += ' ORDER BY s.check_in_at DESC, s.id DESC LIMIT 200';
        return await db.all(sql, params);
    }

    async createSession(entry) {
        const db = connect();
        const isLateVal = db.isPostgres ? Boolean(entry.is_late) : (entry.is_late ? 1 : 0);
        const res = await db.run(
            `INSERT INTO attendance_sessions (
                organization_id, employee_id, zone_id, schedule_id, work_date, status,
                check_in_at, is_late, late_minutes, verification_status, responsible_user_id, notes
            ) VALUES (?, ?, ?, ?, ?, 'CHECKED_IN', ?, ?, ?, ?, ?, ?)`,
            [
                entry.organization_id,
                entry.employee_id,
                entry.zone_id ?? null,
                entry.schedule_id ?? null,
                entry.work_date,
                entry.check_in_at,
                isLateVal,
                entry.late_minutes || 0,
                entry.verification_status,
                entry.responsible_user_id ?? null,
                entry.notes ?? null
            ]
        );
        return res.lastInsertRowid;
    }

    async createEvent(entry) {
        const db = connect();
        const offlineVal = db.isPostgres ? Boolean(entry.is_offline_sync) : (entry.is_offline_sync ? 1 : 0);
        const res = await db.run(
            `INSERT INTO attendance_events (
                organization_id, employee_id, session_id, zone_id, schedule_id,
                event_type, idempotency_key, client_timestamp, latitude, longitude,
                accuracy_m, distance_m, verification_outcome, verification_reason, is_offline_sync, source
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                entry.organization_id,
                entry.employee_id,
                entry.session_id ?? null,
                entry.zone_id ?? null,
                entry.schedule_id ?? null,
                entry.event_type,
                entry.idempotency_key,
                entry.client_timestamp,
                entry.latitude ?? null,
                entry.longitude ?? null,
                entry.accuracy_m ?? null,
                entry.distance_m ?? null,
                entry.verification_outcome,
                entry.verification_reason ?? null,
                offlineVal,
                entry.source || 'WEB'
            ]
        );
        return res.lastInsertRowid;
    }

    async listEventsForSession(sessionId, orgId) {
        const db = connect();
        return await db.all(
            `SELECT * FROM attendance_events WHERE session_id = ? AND organization_id = ? ORDER BY client_timestamp ASC`,
            [Number(sessionId), orgId]
        );
    }

    async createCorrection(entry) {
        const db = connect();
        const res = await db.run(
            `INSERT INTO attendance_corrections (
                organization_id, session_id, employee_id, requested_by_user_id, reason,
                requested_check_in_at, requested_check_out_at, requested_break_minutes, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING')`,
            [
                entry.organization_id,
                entry.session_id,
                entry.employee_id,
                entry.requested_by_user_id,
                entry.reason,
                entry.requested_check_in_at ?? null,
                entry.requested_check_out_at ?? null,
                entry.requested_break_minutes ?? null
            ]
        );
        return res.lastInsertRowid;
    }

    async findCorrectionById(id, orgId) {
        const db = connect();
        return await db.get(
            `SELECT ac.*, s.zone_id, s.check_in_at, s.check_out_at, s.total_break_minutes,
                    e.first_name || ' ' || e.last_name as employee_name
             FROM attendance_corrections ac
             JOIN attendance_sessions s ON ac.session_id = s.id
             JOIN employees e ON ac.employee_id = e.id
             WHERE ac.id = ? AND ac.organization_id = ?`,
            [Number(id), orgId]
        );
    }

    async listCorrections(orgId, filters = {}) {
        const db = connect();
        let sql = `
            SELECT ac.*, s.work_date, s.zone_id, s.check_in_at, s.check_out_at,
                   e.first_name || ' ' || e.last_name as employee_name,
                   ru.email as requested_by_email,
                   rev.email as reviewed_by_email
            FROM attendance_corrections ac
            JOIN attendance_sessions s ON ac.session_id = s.id
            JOIN employees e ON ac.employee_id = e.id
            JOIN users ru ON ac.requested_by_user_id = ru.id
            LEFT JOIN users rev ON ac.reviewed_by_user_id = rev.id
            WHERE ac.organization_id = ?
        `;
        const params = [orgId];
        if (filters.employee_id) {
            sql += ' AND ac.employee_id = ?';
            params.push(Number(filters.employee_id));
        }
        if (filters.status) {
            sql += ' AND ac.status = ?';
            params.push(filters.status);
        }
        sql += ' ORDER BY ac.created_at DESC, ac.id DESC LIMIT 200';
        return await db.all(sql, params);
    }
}

module.exports = new AttendanceRepository();
