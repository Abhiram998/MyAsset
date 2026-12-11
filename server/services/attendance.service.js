const crypto = require('crypto');
const { connect } = require('../db/database');
const attendanceRepository = require('../repositories/attendance.repository');
const scheduleService = require('./schedule.service');
const configService = require('./config.service');
const responsibilityService = require('./responsibility.service');
const auditService = require('./audit.service');
const { evaluateAttendanceGeofence } = require('../policies/geofence.policy');
const { assertZoneInOrg } = require('../utils/tenantScope');

const ALLOWED_EVENTS = new Set(['CHECK_IN', 'BREAK_START', 'BREAK_END', 'CHECK_OUT']);

function computeMinutesBetween(startIso, endIso) {
    const ms = new Date(endIso).getTime() - new Date(startIso).getTime();
    return Math.max(0, Math.round(ms / 60000));
}

class AttendanceService {
    async resolveEffectiveAttendancePolicy(orgId, zone) {
        const cfg = await configService.getOrganizationConfig(orgId);
        const base = cfg.policies?.attendance || { mode: 'manual', gps_radius_meters: 150, gps_accuracy_tolerance_meters: 200, allow_breaks: true };
        if (zone && zone.attendance_policy_override) {
            try {
                const ov = typeof zone.attendance_policy_override === 'string'
                    ? JSON.parse(zone.attendance_policy_override)
                    : zone.attendance_policy_override;
                return { ...base, ...ov };
            } catch (_) {}
        }
        return base;
    }

    async recordEvent(actor, payload = {}, { isOfflineSync = false } = {}) {
        if (!actor.employee_id) {
            const err = new Error('An employee profile is required to record attendance');
            err.status = 403;
            throw err;
        }
        const eventType = String(payload.event_type || '').trim().toUpperCase();
        if (!ALLOWED_EVENTS.has(eventType)) {
            const err = new Error(`Invalid event_type. Allowed: ${[...ALLOWED_EVENTS].join(', ')}`);
            err.status = 400;
            throw err;
        }

        const idempotencyKey = payload.idempotency_key ? String(payload.idempotency_key).trim().slice(0, 120) : crypto.randomUUID();
        const existingEvent = await attendanceRepository.findEventByIdempotencyKey(actor.organization_id, idempotencyKey);
        if (existingEvent) {
            const session = existingEvent.session_id
                ? await attendanceRepository.findSessionById(existingEvent.session_id, actor.organization_id)
                : null;
            return { duplicate: true, event: existingEvent, session };
        }

        const now = new Date();
        let eventDate = now;
        if (payload.client_timestamp) {
            const parsed = new Date(payload.client_timestamp);
            if (Number.isNaN(parsed.getTime())) {
                const err = new Error('Invalid client_timestamp');
                err.status = 400;
                throw err;
            }
            if (parsed.getTime() > now.getTime() + 5 * 60 * 1000) {
                const err = new Error('client_timestamp cannot be in the future');
                err.status = 400;
                throw err;
            }
            eventDate = parsed;
        }
        const eventIso = eventDate.toISOString();

        const db = connect();
        const emp = await db.get('SELECT * FROM employees WHERE id = ? AND organization_id = ?', [actor.employee_id, actor.organization_id]);
        if (!emp || emp.employment_status === 'INACTIVE' || emp.employment_status === 'TERMINATED') {
            const err = new Error('Inactive or terminated employees cannot record attendance');
            err.status = 403;
            throw err;
        }

        // Resolve target zone (from payload, schedule, or employee's primary assigned zone)
        let targetZoneId = payload.zone_id ? Number(payload.zone_id) : null;
        if (targetZoneId) {
            await assertZoneInOrg(db, targetZoneId, actor.organization_id);
        }
        const matchedSched = await scheduleService.findMatchingScheduleForEmployee(actor.organization_id, actor.employee_id, eventDate);
        if (!targetZoneId && matchedSched?.schedule?.zone_id) {
            targetZoneId = matchedSched.schedule.zone_id;
        }
        if (!targetZoneId) {
            const empZone = await db.get('SELECT zone_id FROM employee_zones WHERE employee_id = ? LIMIT 1', [actor.employee_id]);
            if (empZone) targetZoneId = empZone.zone_id;
        }

        const zone = targetZoneId ? await db.get('SELECT * FROM zones WHERE id = ?', [targetZoneId]) : null;
        const policy = await this.resolveEffectiveAttendancePolicy(actor.organization_id, zone);

        if (policy.mode === 'shift_based' && !matchedSched) {
            const err = new Error('Shift-based attendance requires an active assigned schedule for this time');
            err.status = 403;
            throw err;
        }

        if ((eventType === 'BREAK_START' || eventType === 'BREAK_END') && policy.allow_breaks === false) {
            const err = new Error('Break recording is disabled by organization attendance policy');
            err.status = 403;
            throw err;
        }

        // Evaluate GPS / verification outcome
        let geoEval = { outcome: 'MANUAL', reason: 'Manual attendance policy', distance_m: null };
        if (policy.mode === 'gps_verified' || (payload.latitude !== undefined && payload.latitude !== null && payload.latitude !== '')) {
            geoEval = evaluateAttendanceGeofence({
                zone,
                latitude: payload.latitude,
                longitude: payload.longitude,
                accuracy_m: payload.accuracy_m ?? payload.accuracy,
                maxAccuracyToleranceM: policy.gps_accuracy_tolerance_meters || 200,
                defaultRadiusM: policy.gps_radius_meters || 150,
                isOfflineSync
            });
        } else if (policy.mode === 'supervisor_confirmed') {
            geoEval = { outcome: 'PENDING_REVIEW', reason: 'Awaiting supervisor confirmation', distance_m: null };
        } else if (isOfflineSync) {
            geoEval = { outcome: 'PENDING_REVIEW', reason: 'Offline-recorded attendance requires review', distance_m: null };
        }

        if (isOfflineSync && (now.getTime() - eventDate.getTime() > 7 * 24 * 3600 * 1000)) {
            geoEval = {
                ...geoEval,
                outcome: geoEval.outcome === 'REJECTED' ? 'REJECTED' : 'PENDING_REVIEW',
                reason: `Stale offline observation (>7 days old): ${geoEval.reason}`
            };
        }

        // If GPS-verified mode is strictly required and live observation is REJECTED (invalid coords or outside geofence), log rejected event and deny
        if (policy.mode === 'gps_verified' && !isOfflineSync && geoEval.outcome === 'REJECTED') {
            await attendanceRepository.createEvent({
                organization_id: actor.organization_id,
                employee_id: actor.employee_id,
                session_id: null,
                zone_id: targetZoneId,
                schedule_id: matchedSched?.schedule?.id || null,
                event_type: eventType,
                idempotency_key: idempotencyKey,
                client_timestamp: eventIso,
                latitude: payload.latitude !== undefined ? Number(payload.latitude) : null,
                longitude: payload.longitude !== undefined ? Number(payload.longitude) : null,
                accuracy_m: payload.accuracy_m !== undefined ? Number(payload.accuracy_m) : null,
                distance_m: geoEval.distance_m,
                verification_outcome: 'REJECTED',
                verification_reason: geoEval.reason,
                is_offline_sync: isOfflineSync,
                source: payload.source || 'WEB'
            });
            const err = new Error(geoEval.reason);
            err.status = geoEval.reason.includes('Invalid GPS') ? 400 : 403;
            throw err;
        }

        let resolvedRespUserId = null;
        if (targetZoneId) {
            const resolved = await responsibilityService.resolveResponsibleUser({
                organizationId: actor.organization_id,
                zoneId: targetZoneId,
                operationType: 'ATTENDANCE_OVERSIGHT'
            });
            resolvedRespUserId = resolved.user?.user_id || null;
        }

        let sessionId = null;
        let eventId = null;

        const tx = db.transaction(async () => {
            const activeSession = await attendanceRepository.findActiveSessionForEmployee(actor.organization_id, actor.employee_id);

            if (eventType === 'CHECK_IN') {
                if (activeSession) {
                    const err = new Error('Employee already has an active attendance session; check out first');
                    err.status = 409;
                    throw err;
                }
                const workDate = matchedSched?.workDate || eventIso.slice(0, 10);
                let isLate = false;
                let lateMinutes = 0;
                if (matchedSched) {
                    const grace = Number(matchedSched.schedule.grace_minutes || 0);
                    const diff = matchedSched.minutesOfDay - matchedSched.startMinutes;
                    if (diff > grace) {
                        isLate = true;
                        lateMinutes = diff;
                    }
                }
                const sessionVerif = isOfflineSync || geoEval.outcome === 'PENDING_REVIEW'
                    ? 'PENDING_REVIEW'
                    : (geoEval.outcome === 'VERIFIED' ? 'VERIFIED' : 'MANUAL');

                sessionId = await attendanceRepository.createSession({
                    organization_id: actor.organization_id,
                    employee_id: actor.employee_id,
                    zone_id: targetZoneId,
                    schedule_id: matchedSched?.schedule?.id || null,
                    work_date: workDate,
                    check_in_at: eventIso,
                    is_late: isLate,
                    late_minutes: lateMinutes,
                    verification_status: sessionVerif,
                    responsible_user_id: resolvedRespUserId,
                    notes: payload.notes ? String(payload.notes).trim().slice(0, 300) : null
                });
            } else if (eventType === 'BREAK_START') {
                if (!activeSession || activeSession.status !== 'CHECKED_IN') {
                    const err = new Error('Cannot start break without an active CHECKED_IN session');
                    err.status = 409;
                    throw err;
                }
                sessionId = activeSession.id;
                await db.run(
                    `UPDATE attendance_sessions SET status = 'ON_BREAK', break_started_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
                    [eventIso, sessionId]
                );
            } else if (eventType === 'BREAK_END') {
                if (!activeSession || activeSession.status !== 'ON_BREAK') {
                    const err = new Error('Cannot end break when not currently ON_BREAK');
                    err.status = 409;
                    throw err;
                }
                sessionId = activeSession.id;
                const breakMins = computeMinutesBetween(activeSession.break_started_at, eventIso);
                const newTotalBreak = Number(activeSession.total_break_minutes || 0) + breakMins;
                await db.run(
                    `UPDATE attendance_sessions SET status = 'CHECKED_IN', break_started_at = NULL, total_break_minutes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
                    [newTotalBreak, sessionId]
                );
            } else if (eventType === 'CHECK_OUT') {
                if (!activeSession) {
                    const err = new Error('Cannot check out without an active attendance session');
                    err.status = 409;
                    throw err;
                }
                sessionId = activeSession.id;
                let totalBreak = Number(activeSession.total_break_minutes || 0);
                if (activeSession.status === 'ON_BREAK' && activeSession.break_started_at) {
                    totalBreak += computeMinutesBetween(activeSession.break_started_at, eventIso);
                }
                const elapsed = computeMinutesBetween(activeSession.check_in_at, eventIso);
                const recordedMinutes = Math.max(0, elapsed - totalBreak);

                let nextVerif = activeSession.verification_status;
                if (isOfflineSync || geoEval.outcome === 'PENDING_REVIEW') {
                    nextVerif = 'PENDING_REVIEW';
                }

                await db.run(
                    `UPDATE attendance_sessions
                     SET status = 'CHECKED_OUT',
                         check_out_at = ?,
                         break_started_at = NULL,
                         total_break_minutes = ?,
                         recorded_minutes = ?,
                         verification_status = ?,
                         updated_at = CURRENT_TIMESTAMP
                     WHERE id = ?`,
                    [eventIso, totalBreak, recordedMinutes, nextVerif, sessionId]
                );
            }

            eventId = await attendanceRepository.createEvent({
                organization_id: actor.organization_id,
                employee_id: actor.employee_id,
                session_id: sessionId,
                zone_id: targetZoneId,
                schedule_id: matchedSched?.schedule?.id || null,
                event_type: eventType,
                idempotency_key: idempotencyKey,
                client_timestamp: eventIso,
                latitude: payload.latitude !== undefined && payload.latitude !== '' ? Number(payload.latitude) : null,
                longitude: payload.longitude !== undefined && payload.longitude !== '' ? Number(payload.longitude) : null,
                accuracy_m: (payload.accuracy_m ?? payload.accuracy) !== undefined ? Number(payload.accuracy_m ?? payload.accuracy) : null,
                distance_m: geoEval.distance_m,
                verification_outcome: geoEval.outcome,
                verification_reason: geoEval.reason,
                is_offline_sync: isOfflineSync,
                source: payload.source || (isOfflineSync ? 'OFFLINE_QUEUE' : 'WEB')
            });
        });

        await tx();
        const session = await attendanceRepository.findSessionById(sessionId, actor.organization_id);
        return { duplicate: false, event_id: eventId, verification: geoEval, session };
    }

    async syncOfflineBatch(actor, events = []) {
        if (!Array.isArray(events) || events.length === 0) {
            const err = new Error('events array is required');
            err.status = 400;
            throw err;
        }
        const ordered = [...events].sort((a, b) => new Date(a.client_timestamp || 0) - new Date(b.client_timestamp || 0));
        const results = [];
        for (const ev of ordered) {
            try {
                const res = await this.recordEvent(actor, ev, { isOfflineSync: true });
                results.push({
                    idempotency_key: ev.idempotency_key,
                    status: res.duplicate ? 'DUPLICATE' : 'SYNCED',
                    verification_outcome: res.verification?.outcome || res.event?.verification_outcome || 'PENDING_REVIEW',
                    session_id: res.session?.id || null
                });
            } catch (err) {
                results.push({
                    idempotency_key: ev.idempotency_key,
                    status: 'REJECTED',
                    error: err.message
                });
            }
        }
        return results;
    }

    async listSessions(user, filters = {}) {
        if (user.role_name === 'FIELD WORKER' || user.role_name === 'MAINTENANCE STAFF') {
            if (!user.employee_id) return [];
            return await attendanceRepository.listSessions(user.organization_id, { ...filters, employee_id: user.employee_id });
        }
        const rows = await attendanceRepository.listSessions(user.organization_id, filters);
        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(user);
            return rows.filter(r => r.zone_id && zones.includes(Number(r.zone_id)));
        }
        return rows;
    }

    async confirmSession(actor, sessionId, notes = null) {
        const session = await attendanceRepository.findSessionById(sessionId, actor.organization_id);
        if (!session) {
            const err = new Error('Attendance session not found');
            err.status = 404;
            throw err;
        }
        if (Number(session.employee_id) === Number(actor.employee_id)) {
            const err = new Error('Employees cannot confirm their own attendance');
            err.status = 403;
            throw err;
        }
        if (actor.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(actor);
            if (!session.zone_id || !zones.includes(Number(session.zone_id))) {
                const err = new Error('Supervisors can only confirm attendance within their assigned or delegated zones');
                err.status = 403;
                throw err;
            }
        }
        const db = connect();
        await db.run(
            `UPDATE attendance_sessions
             SET verification_status = 'SUPERVISOR_CONFIRMED',
                 supervisor_confirmed_by = ?,
                 supervisor_confirmed_at = CURRENT_TIMESTAMP,
                 notes = COALESCE(?, notes),
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND organization_id = ?`,
            [actor.id, notes ? String(notes).trim() : null, Number(sessionId), actor.organization_id]
        );
        await auditService.record({
            actor,
            action: 'CONFIRMED_ATTENDANCE_SESSION',
            entityType: 'attendance_session',
            entityId: Number(sessionId),
            previousState: { verification_status: session.verification_status },
            newState: { verification_status: 'SUPERVISOR_CONFIRMED' },
            reason: notes || 'Supervisor confirmation'
        });
        return await attendanceRepository.findSessionById(sessionId, actor.organization_id);
    }

    async requestCorrection(actor, payload = {}) {
        const { session_id, reason, requested_check_in_at = null, requested_check_out_at = null, requested_break_minutes = null } = payload;
        if (!session_id || !reason || !String(reason).trim()) {
            const err = new Error('session_id and a documented reason are required');
            err.status = 400;
            throw err;
        }
        const session = await attendanceRepository.findSessionById(session_id, actor.organization_id);
        if (!session) {
            const err = new Error('Attendance session not found');
            err.status = 404;
            throw err;
        }
        if ((actor.role_name === 'FIELD WORKER' || actor.role_name === 'MAINTENANCE STAFF') && Number(session.employee_id) !== Number(actor.employee_id)) {
            const err = new Error('You can only request corrections for your own attendance sessions');
            err.status = 403;
            throw err;
        }
        if (actor.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(actor);
            if (Number(session.employee_id) !== Number(actor.employee_id) && (!session.zone_id || !zones.includes(Number(session.zone_id)))) {
                const err = new Error('Supervisors can only request corrections for their assigned zones');
                err.status = 403;
                throw err;
            }
        }
        const id = await attendanceRepository.createCorrection({
            organization_id: actor.organization_id,
            session_id: session.id,
            employee_id: session.employee_id,
            requested_by_user_id: actor.id,
            reason: String(reason).trim().slice(0, 500),
            requested_check_in_at,
            requested_check_out_at,
            requested_break_minutes
        });
        await auditService.record({
            actor,
            action: 'REQUESTED_ATTENDANCE_CORRECTION',
            entityType: 'attendance_correction',
            entityId: id,
            newState: { session_id: session.id, requested_check_in_at, requested_check_out_at, requested_break_minutes },
            reason: String(reason).trim()
        });
        return await attendanceRepository.findCorrectionById(id, actor.organization_id);
    }

    async listCorrections(user, filters = {}) {
        if (user.role_name === 'FIELD WORKER' || user.role_name === 'MAINTENANCE STAFF') {
            if (!user.employee_id) return [];
            return await attendanceRepository.listCorrections(user.organization_id, { ...filters, employee_id: user.employee_id });
        }
        const rows = await attendanceRepository.listCorrections(user.organization_id, filters);
        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(user);
            return rows.filter(r => (r.zone_id && zones.includes(Number(r.zone_id))) || Number(r.employee_id) === Number(user.employee_id));
        }
        return rows;
    }

    async reviewCorrection(actor, correctionId, { decision, review_notes = '' } = {}) {
        const cleanDecision = String(decision || '').trim().toUpperCase();
        if (!['APPROVED', 'REJECTED'].includes(cleanDecision)) {
            const err = new Error('decision must be APPROVED or REJECTED');
            err.status = 400;
            throw err;
        }
        if (!String(review_notes || '').trim()) {
            const err = new Error('review_notes reason is required for attendance correction review');
            err.status = 400;
            throw err;
        }

        const corr = await attendanceRepository.findCorrectionById(correctionId, actor.organization_id);
        if (!corr) {
            const err = new Error('Attendance correction request not found');
            err.status = 404;
            throw err;
        }
        if (corr.status !== 'PENDING') {
            const err = new Error(`Correction request is already ${corr.status}`);
            err.status = 409;
            throw err;
        }
        if (Number(corr.employee_id) === Number(actor.employee_id) || Number(corr.requested_by_user_id) === Number(actor.id)) {
            const err = new Error('Employees cannot approve or review their own attendance corrections');
            err.status = 403;
            throw err;
        }

        // Verify responsibility scope (Supervisor/Delegated/OpsManager/Admin)
        if (actor.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(actor);
            if (!corr.zone_id || !zones.includes(Number(corr.zone_id))) {
                const err = new Error('Supervisors can only review corrections within their assigned or delegated zones');
                err.status = 403;
                throw err;
            }
        } else if (actor.role_name === 'OPERATIONS MANAGER' && corr.zone_id) {
            const resolved = await responsibilityService.resolveResponsibleUser({
                organizationId: actor.organization_id,
                zoneId: corr.zone_id,
                operationType: 'ATTENDANCE_OVERSIGHT'
            });
            if (!resolved.resolved && resolved.reason === 'RESPONSIBILITY_ASSIGNMENT_REQUIRED') {
                const err = new Error('Multiple Operations Managers exist without an explicit zone assignment; Admin must assign zone responsibility first');
                err.status = 409;
                throw err;
            }
        }

        const db = connect();
        const tx = db.transaction(async () => {
            await db.run(
                `UPDATE attendance_corrections
                 SET status = ?, reviewed_by_user_id = ?, review_notes = ?, reviewed_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND organization_id = ?`,
                [cleanDecision, actor.id, String(review_notes).trim(), Number(correctionId), actor.organization_id]
            );

            if (cleanDecision === 'APPROVED') {
                const nextIn = corr.requested_check_in_at || corr.check_in_at;
                const nextOut = corr.requested_check_out_at || corr.check_out_at;
                const nextBreak = corr.requested_break_minutes !== null && corr.requested_break_minutes !== undefined
                    ? Number(corr.requested_break_minutes)
                    : Number(corr.total_break_minutes || 0);

                let nextStatus = nextOut ? 'CHECKED_OUT' : 'CHECKED_IN';
                let nextMinutes = 0;
                if (nextIn && nextOut) {
                    nextMinutes = Math.max(0, computeMinutesBetween(nextIn, nextOut) - nextBreak);
                }

                await db.run(
                    `UPDATE attendance_sessions
                     SET check_in_at = ?,
                         check_out_at = ?,
                         total_break_minutes = ?,
                         recorded_minutes = ?,
                         status = ?,
                         verification_status = 'SUPERVISOR_CONFIRMED',
                         supervisor_confirmed_by = ?,
                         supervisor_confirmed_at = CURRENT_TIMESTAMP,
                         updated_at = CURRENT_TIMESTAMP
                     WHERE id = ? AND organization_id = ?`,
                    [nextIn, nextOut, nextBreak, nextMinutes, nextStatus, actor.id, corr.session_id, actor.organization_id]
                );
            }

            await auditService.record({
                actor,
                action: `ATTENDANCE_CORRECTION_${cleanDecision}`,
                entityType: 'attendance_correction',
                entityId: Number(correctionId),
                previousState: { status: 'PENDING', check_in_at: corr.check_in_at, check_out_at: corr.check_out_at },
                newState: { status: cleanDecision, session_id: corr.session_id },
                reason: String(review_notes).trim()
            });
        });

        await tx();
        return await attendanceRepository.findCorrectionById(correctionId, actor.organization_id);
    }

    async getWorkforceOverview(user, workDate = null) {
        const targetDate = workDate || new Date().toISOString().slice(0, 10);
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;

        let employees = await db.all(
            `SELECT e.id, e.first_name, e.last_name, e.employment_status, e.availability_status,
                    r.name as role_name,
                    (SELECT ez.zone_id FROM employee_zones ez WHERE ez.employee_id = e.id LIMIT 1) as primary_zone_id,
                    (SELECT z.name FROM employee_zones ez JOIN zones z ON ez.zone_id = z.id WHERE ez.employee_id = e.id LIMIT 1) as primary_zone_name
             FROM employees e
             LEFT JOIN users u ON e.user_id = u.id
             LEFT JOIN roles r ON u.role_id = r.id
             WHERE e.organization_id = ? AND e.employment_status = 'ACTIVE'`,
            [user.organization_id]
        );

        let effectiveZones = null;
        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            effectiveZones = await responsibilityService.getEffectiveZonesForUser(user);
            employees = employees.filter(e => e.primary_zone_id && effectiveZones.includes(Number(e.primary_zone_id)));
        }

        const sessions = await this.listSessions(user, { work_date: targetDate });
        const corrections = await this.listCorrections(user, { status: 'PENDING' });

        // Count scheduled employees for targetDate
        const scheduledRows = await db.all(
            `SELECT DISTINCT sa.employee_id, tm.employee_id as team_emp_id
             FROM schedule_assignments sa
             JOIN work_schedules ws ON sa.schedule_id = ws.id
             LEFT JOIN team_memberships tm ON sa.team_id = tm.team_id AND tm.is_active = ?
             WHERE sa.organization_id = ? AND sa.is_active = ? AND ws.status = 'ACTIVE'
               AND sa.start_date <= ? AND (sa.end_date IS NULL OR sa.end_date >= ?)`,
            [activeVal, user.organization_id, activeVal, targetDate, targetDate]
        );
        const scheduledEmpIds = new Set();
        const visibleEmpIds = new Set(employees.map(e => Number(e.id)));
        for (const row of scheduledRows) {
            if (row.employee_id && visibleEmpIds.has(Number(row.employee_id))) scheduledEmpIds.add(Number(row.employee_id));
            if (row.team_emp_id && visibleEmpIds.has(Number(row.team_emp_id))) scheduledEmpIds.add(Number(row.team_emp_id));
        }

        const sessionByEmp = new Map();
        for (const s of sessions) {
            if (!sessionByEmp.has(Number(s.employee_id))) {
                sessionByEmp.set(Number(s.employee_id), s);
            }
        }

        const checkedIn = sessions.filter(s => s.status === 'CHECKED_IN').length;
        const onBreak = sessions.filter(s => s.status === 'ON_BREAK').length;
        const checkedOut = sessions.filter(s => s.status === 'CHECKED_OUT').length;
        const pendingReview = sessions.filter(s => s.verification_status === 'PENDING_REVIEW').length;
        const lateArrivals = sessions.filter(s => Boolean(s.is_late)).length;
        const incompleteSessions = sessions.filter(s => s.status === 'INCOMPLETE').length;
        const missingCheckIn = [...scheduledEmpIds].filter(id => !sessionByEmp.has(id)).length;

        const latestUpdate = sessions.length > 0 ? sessions[0].updated_at || sessions[0].check_in_at : null;

        return {
            work_date: targetDate,
            summary: {
                total_active_employees: employees.length,
                scheduled_today: scheduledEmpIds.size,
                checked_in: checkedIn,
                on_break: onBreak,
                checked_out: checkedOut,
                pending_review: pendingReview,
                late_arrivals: lateArrivals,
                incomplete_sessions: incompleteSessions,
                missing_check_in: missingCheckIn,
                pending_corrections: corrections.length,
                last_updated_at: latestUpdate
            },
            employees: employees.map(e => {
                const s = sessionByEmp.get(Number(e.id));
                return {
                    ...e,
                    is_scheduled: scheduledEmpIds.has(Number(e.id)),
                    attendance_status: s ? s.status : (scheduledEmpIds.has(Number(e.id)) ? 'MISSING_CHECK_IN' : 'NO_RECORD'),
                    verification_status: s ? s.verification_status : null,
                    check_in_at: s ? s.check_in_at : null,
                    check_out_at: s ? s.check_out_at : null,
                    recorded_minutes: s ? s.recorded_minutes : 0,
                    is_late: s ? Boolean(s.is_late) : false
                };
            })
        };
    }
}

module.exports = new AttendanceService();
