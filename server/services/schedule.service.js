const { connect } = require('../db/database');
const scheduleRepository = require('../repositories/schedule.repository');
const teamRepository = require('../repositories/team.repository');
const responsibilityService = require('./responsibility.service');
const auditService = require('./audit.service');
const { assertZoneInOrg, assertEmployeeInOrg } = require('../utils/tenantScope');

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function parseMinutes(hhmm) {
    const m = TIME_RE.exec(String(hhmm || '').trim());
    if (!m) return null;
    return Number(m[1]) * 60 + Number(m[2]);
}

function isValidTimeZone(tz) {
    try {
        Intl.DateTimeFormat('en-US', { timeZone: tz });
        return true;
    } catch (_) {
        return false;
    }
}

function getZonedParts(date, timeZone = 'UTC') {
    const tz = isValidTimeZone(timeZone) ? timeZone : 'UTC';
    const dtf = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        weekday: 'short',
        hour12: false
    });
    const parts = Object.fromEntries(dtf.formatToParts(date).map(p => [p.type, p.value]));
    const hour = Number(parts.hour === '24' ? 0 : parts.hour);
    const minute = Number(parts.minute);
    const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
    return {
        workDate: `${parts.year}-${parts.month}-${parts.day}`,
        weekday: dayMap[parts.weekday] ?? 0,
        minutesOfDay: hour * 60 + minute
    };
}

function getTimeIntervals(startTime, endTime) {
    const s = parseMinutes(startTime);
    const e = parseMinutes(endTime);
    if (s === null || e === null) return [];
    if (e > s) return [[s, e, 0]]; // same day [s, e)
    // Overnight shift: wraps past midnight into next day
    return [[s, 1440, 0], [0, e, 1]];
}

function shiftsOverlap(schedA, schedB) {
    // Check date range overlap first
    const aStart = schedA.effective_start_date;
    const aEnd = schedA.effective_end_date || '9999-12-31';
    const bStart = schedB.effective_start_date;
    const bEnd = schedB.effective_end_date || '9999-12-31';
    if (aStart > bEnd || bStart > aEnd) return false;

    const daysA = schedA.recurrence_days ? JSON.parse(schedA.recurrence_days) : [0, 1, 2, 3, 4, 5, 6];
    const daysB = schedB.recurrence_days ? JSON.parse(schedB.recurrence_days) : [0, 1, 2, 3, 4, 5, 6];

    const ivA = getTimeIntervals(schedA.start_time, schedA.end_time);
    const ivB = getTimeIntervals(schedB.start_time, schedB.end_time);

    for (const dA of daysA) {
        for (const [sA, eA, offA] of ivA) {
            const actualDayA = (dA + offA) % 7;
            for (const dB of daysB) {
                for (const [sB, eB, offB] of ivB) {
                    const actualDayB = (dB + offB) % 7;
                    if (actualDayA === actualDayB && sA < eB && sB < eA) {
                        return true;
                    }
                }
            }
        }
    }
    return false;
}

class ScheduleService {
    async listSchedules(user) {
        if (user.role_name === 'FIELD WORKER' || user.role_name === 'MAINTENANCE STAFF') {
            if (!user.employee_id) return [];
            return await scheduleRepository.listActiveSchedulesForEmployee(user.organization_id, user.employee_id);
        }
        const all = await scheduleRepository.listByOrg(user.organization_id);
        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(user);
            return all.filter(s => s.zone_id && zones.includes(Number(s.zone_id)));
        }
        return all;
    }

    async createSchedule(actor, payload = {}) {
        const {
            name, zone_id = null, start_time, end_time, timezone = 'UTC',
            effective_start_date, effective_end_date = null, recurrence_days = null,
            break_minutes = 0, grace_minutes = 15
        } = payload;

        if (!name || !String(name).trim() || !start_time || !end_time || !effective_start_date) {
            const err = new Error('name, start_time, end_time, and effective_start_date are required');
            err.status = 400;
            throw err;
        }
        if (parseMinutes(start_time) === null || parseMinutes(end_time) === null) {
            const err = new Error('start_time and end_time must be valid HH:MM (24-hour) strings');
            err.status = 400;
            throw err;
        }
        if (start_time === end_time) {
            const err = new Error('Shift start_time and end_time cannot be identical');
            err.status = 400;
            throw err;
        }
        if (!isValidTimeZone(timezone)) {
            const err = new Error(`Invalid IANA timezone: ${timezone}`);
            err.status = 400;
            throw err;
        }
        if (effective_end_date && effective_end_date < effective_start_date) {
            const err = new Error('effective_end_date must be on or after effective_start_date');
            err.status = 400;
            throw err;
        }

        const db = connect();
        if (zone_id !== null && zone_id !== undefined && zone_id !== '') {
            await assertZoneInOrg(db, zone_id, actor.organization_id);
        }

        let recurrenceJson = null;
        if (Array.isArray(recurrence_days)) {
            const cleanDays = [...new Set(recurrence_days.map(Number).filter(d => Number.isInteger(d) && d >= 0 && d <= 6))];
            if (cleanDays.length === 0) {
                const err = new Error('recurrence_days must contain weekday integers 0-6');
                err.status = 400;
                throw err;
            }
            recurrenceJson = JSON.stringify(cleanDays.sort());
        }

        let responsibleUserId = null;
        if (zone_id) {
            const resolved = await responsibilityService.resolveResponsibleUser({
                organizationId: actor.organization_id,
                zoneId: Number(zone_id),
                operationType: 'ATTENDANCE_OVERSIGHT'
            });
            responsibleUserId = resolved.user?.user_id || null;
        }

        const id = await scheduleRepository.create({
            organization_id: actor.organization_id,
            name: String(name).trim().slice(0, 120),
            zone_id: zone_id ? Number(zone_id) : null,
            start_time: String(start_time).trim(),
            end_time: String(end_time).trim(),
            timezone,
            effective_start_date,
            effective_end_date: effective_end_date || null,
            recurrence_days: recurrenceJson,
            break_minutes: Math.max(0, Number(break_minutes) || 0),
            grace_minutes: Math.max(0, Number(grace_minutes) || 15),
            status: 'ACTIVE',
            responsible_user_id: responsibleUserId,
            created_by_user_id: actor.id
        });

        await auditService.record({
            actor,
            action: 'CREATED_WORK_SCHEDULE',
            entityType: 'work_schedule',
            entityId: id,
            newState: { name, zone_id, start_time, end_time, timezone }
        });

        return await scheduleRepository.findById(id, actor.organization_id);
    }

    async updateSchedule(actor, id, payload = {}) {
        const existing = await scheduleRepository.findById(id, actor.organization_id);
        if (!existing) {
            const err = new Error('Work schedule not found');
            err.status = 404;
            throw err;
        }
        const db = connect();
        if (payload.zone_id !== undefined && payload.zone_id !== null && payload.zone_id !== '') {
            await assertZoneInOrg(db, payload.zone_id, actor.organization_id);
        }
        if (payload.timezone && !isValidTimeZone(payload.timezone)) {
            const err = new Error(`Invalid IANA timezone: ${payload.timezone}`);
            err.status = 400;
            throw err;
        }
        if (payload.start_time && parseMinutes(payload.start_time) === null) {
            const err = new Error('Invalid start_time');
            err.status = 400;
            throw err;
        }
        if (payload.end_time && parseMinutes(payload.end_time) === null) {
            const err = new Error('Invalid end_time');
            err.status = 400;
            throw err;
        }

        await scheduleRepository.update(id, actor.organization_id, {
            ...payload,
            zone_id: payload.zone_id === '' ? null : (payload.zone_id !== undefined ? (payload.zone_id === null ? null : Number(payload.zone_id)) : undefined),
            recurrence_days: Array.isArray(payload.recurrence_days) ? JSON.stringify(payload.recurrence_days.map(Number)) : undefined
        });

        await auditService.record({
            actor,
            action: 'UPDATED_WORK_SCHEDULE',
            entityType: 'work_schedule',
            entityId: Number(id),
            previousState: { name: existing.name, status: existing.status },
            newState: payload
        });

        return await scheduleRepository.findById(id, actor.organization_id);
    }

    async assignToSchedule(actor, scheduleId, { employee_id = null, team_id = null, start_date = null, end_date = null } = {}) {
        const schedule = await scheduleRepository.findById(scheduleId, actor.organization_id);
        if (!schedule) {
            const err = new Error('Work schedule not found');
            err.status = 404;
            throw err;
        }
        if (!employee_id && !team_id) {
            const err = new Error('Either employee_id or team_id is required');
            err.status = 400;
            throw err;
        }

        const db = connect();
        const targetEmployees = [];
        if (employee_id) {
            await assertEmployeeInOrg(db, employee_id, actor.organization_id);
            targetEmployees.push(Number(employee_id));
        }
        if (team_id) {
            const team = await teamRepository.findById(team_id, actor.organization_id);
            if (!team) {
                const err = new Error('Team not found');
                err.status = 404;
                throw err;
            }
            for (const m of team.members || []) {
                targetEmployees.push(Number(m.employee_id));
            }
        }

        const assignStart = start_date || schedule.effective_start_date;
        const assignEnd = end_date || schedule.effective_end_date;

        // Check schedule conflicts for each affected employee
        for (const empId of targetEmployees) {
            const existingSchedules = await scheduleRepository.listActiveSchedulesForEmployee(actor.organization_id, empId);
            for (const ex of existingSchedules) {
                if (Number(ex.id) === Number(schedule.id)) continue;
                const cand = { ...schedule, effective_start_date: assignStart, effective_end_date: assignEnd };
                const exCand = { ...ex, effective_start_date: ex.assign_start_date || ex.effective_start_date, effective_end_date: ex.assign_end_date || ex.effective_end_date };
                if (shiftsOverlap(cand, exCand)) {
                    const err = new Error(`Schedule conflict: employee ${empId} already has overlapping shift "${ex.name}" (${ex.start_time}-${ex.end_time})`);
                    err.status = 409;
                    throw err;
                }
            }
        }

        const assignmentId = await scheduleRepository.createAssignment({
            organization_id: actor.organization_id,
            schedule_id: schedule.id,
            employee_id,
            team_id,
            start_date: assignStart,
            end_date: assignEnd
        });

        await auditService.record({
            actor,
            action: 'ASSIGNED_WORK_SCHEDULE',
            entityType: 'work_schedule',
            entityId: schedule.id,
            newState: { employee_id, team_id, start_date: assignStart, end_date: assignEnd }
        });

        return { id: assignmentId, schedule: await scheduleRepository.findById(schedule.id, actor.organization_id) };
    }

    async unassignFromSchedule(actor, assignmentId) {
        const ok = await scheduleRepository.deactivateAssignment(actor.organization_id, assignmentId);
        if (!ok) {
            const err = new Error('Active schedule assignment not found');
            err.status = 404;
            throw err;
        }
        await auditService.record({
            actor,
            action: 'UNASSIGNED_WORK_SCHEDULE',
            entityType: 'schedule_assignment',
            entityId: Number(assignmentId)
        });
    }

    async findMatchingScheduleForEmployee(orgId, employeeId, now = new Date()) {
        const schedules = await scheduleRepository.listActiveSchedulesForEmployee(orgId, employeeId);
        for (const s of schedules) {
            const tz = s.timezone || 'UTC';
            const { workDate, weekday, minutesOfDay } = getZonedParts(now, tz);
            const startMinutes = parseMinutes(s.start_time);
            const endMinutes = parseMinutes(s.end_time);
            const isOvernight = endMinutes !== null && startMinutes !== null && endMinutes <= startMinutes;

            let effectiveWorkDate = workDate;
            let effectiveWeekday = weekday;
            let effectiveMinutes = minutesOfDay;

            // If overnight shift is in its post-midnight window (00:00 .. end_time), anchor to yesterday's shift start
            if (isOvernight && minutesOfDay < endMinutes) {
                const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
                const yParts = getZonedParts(yesterday, tz);
                effectiveWorkDate = yParts.workDate;
                effectiveWeekday = yParts.weekday;
                effectiveMinutes = minutesOfDay + 1440;
            }

            const startD = s.assign_start_date || s.effective_start_date;
            const endD = s.assign_end_date || s.effective_end_date;
            if (effectiveWorkDate < startD) continue;
            if (endD && effectiveWorkDate > endD) continue;
            if (s.recurrence_days) {
                const days = JSON.parse(s.recurrence_days);
                if (!days.includes(effectiveWeekday)) continue;
            }
            return {
                schedule: s,
                workDate: effectiveWorkDate,
                minutesOfDay: effectiveMinutes,
                startMinutes,
                endMinutes,
                isOvernight
            };
        }
        return null;
    }
}

module.exports = new ScheduleService();
module.exports.getZonedParts = getZonedParts;
module.exports.shiftsOverlap = shiftsOverlap;
module.exports.parseMinutes = parseMinutes;
