const attendanceService = require('../services/attendance.service');
const attendanceRepository = require('../repositories/attendance.repository');

class AttendanceController {
    async recordEvent(req, res) {
        try {
            const result = await attendanceService.recordEvent(req.user, req.body || {}, { isOfflineSync: false });
            res.status(result.duplicate ? 200 : 201).json(result);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to record attendance event' });
        }
    }

    async syncBatch(req, res) {
        try {
            const results = await attendanceService.syncOfflineBatch(req.user, req.body?.events);
            res.json({ results });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to synchronize offline attendance' });
        }
    }

    async listSessions(req, res) {
        try {
            const filters = {
                employee_id: req.query.employee_id ? Number(req.query.employee_id) : undefined,
                work_date: req.query.work_date,
                status: req.query.status,
                verification_status: req.query.verification_status
            };
            const rows = await attendanceService.listSessions(req.user, filters);
            res.json(rows);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load attendance sessions' });
        }
    }

    async getSessionEvents(req, res) {
        try {
            const session = await attendanceRepository.findSessionById(req.params.id, req.user.organization_id);
            if (!session) return res.status(404).json({ error: 'Session not found' });
            if ((req.user.role_name === 'FIELD WORKER' || req.user.role_name === 'MAINTENANCE STAFF') && Number(session.employee_id) !== Number(req.user.employee_id)) {
                return res.status(403).json({ error: 'Access denied' });
            }
            if (req.user.role_name === 'SITE / CREW SUPERVISOR') {
                const responsibilityService = require('../services/responsibility.service');
                const zones = await responsibilityService.getEffectiveZonesForUser(req.user);
                if (Number(session.employee_id) !== Number(req.user.employee_id) && (!session.zone_id || !zones.includes(Number(session.zone_id)))) {
                    return res.status(403).json({ error: 'Supervisors can only view attendance events within their assigned or delegated zones' });
                }
            }
            const events = await attendanceRepository.listEventsForSession(session.id, req.user.organization_id);
            res.json({ session, events });
        } catch (err) {
            res.status(500).json({ error: 'Failed to load session events' });
        }
    }

    async confirmSession(req, res) {
        try {
            const updated = await attendanceService.confirmSession(req.user, req.params.id, req.body?.notes || null);
            res.json(updated);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to confirm attendance' });
        }
    }

    async listCorrections(req, res) {
        try {
            const rows = await attendanceService.listCorrections(req.user, { status: req.query.status });
            res.json(rows);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load corrections' });
        }
    }

    async requestCorrection(req, res) {
        try {
            const created = await attendanceService.requestCorrection(req.user, req.body || {});
            res.status(201).json(created);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to submit correction request' });
        }
    }

    async reviewCorrection(req, res) {
        try {
            const updated = await attendanceService.reviewCorrection(req.user, req.params.id, req.body || {});
            res.json(updated);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to review correction' });
        }
    }

    async overview(req, res) {
        try {
            const data = await attendanceService.getWorkforceOverview(req.user, req.query.work_date || null);
            res.json(data);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load workforce overview' });
        }
    }
}

module.exports = new AttendanceController();
