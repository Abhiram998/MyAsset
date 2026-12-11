const scheduleService = require('../services/schedule.service');

class ScheduleController {
    async list(req, res) {
        try {
            const rows = await scheduleService.listSchedules(req.user);
            res.json(rows);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load schedules' });
        }
    }

    async create(req, res) {
        try {
            const created = await scheduleService.createSchedule(req.user, req.body || {});
            res.status(201).json(created);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to create schedule' });
        }
    }

    async update(req, res) {
        try {
            const updated = await scheduleService.updateSchedule(req.user, req.params.id, req.body || {});
            res.json(updated);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to update schedule' });
        }
    }

    async assign(req, res) {
        try {
            const result = await scheduleService.assignToSchedule(req.user, req.params.id, req.body || {});
            res.status(201).json(result);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to assign schedule' });
        }
    }

    async unassign(req, res) {
        try {
            await scheduleService.unassignFromSchedule(req.user, req.params.assignmentId);
            res.json({ message: 'Schedule assignment ended' });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to end schedule assignment' });
        }
    }
}

module.exports = new ScheduleController();
