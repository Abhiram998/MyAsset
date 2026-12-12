const notificationService = require('../services/notification.service');

class NotificationController {
    async list(req, res) {
        try { res.json(await notificationService.listForUser(req.user, { unread_only: req.query.unread_only === 'true' })); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load notifications' }); }
    }
    async unreadCount(req, res) {
        try { res.json(await notificationService.unreadCount(req.user)); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to count unread notifications' }); }
    }
    async markRead(req, res) {
        try { res.json(await notificationService.markRead(req.user, req.params.id)); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to mark notification read' }); }
    }
    async acknowledge(req, res) {
        try { res.json(await notificationService.acknowledge(req.user, req.params.id)); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to acknowledge notification' }); }
    }
    async getPreferences(req, res) {
        try { res.json(await notificationService.getPreferences(req.user)); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load preferences' }); }
    }
    async updatePreferences(req, res) {
        try { res.json(await notificationService.updatePreferences(req.user, req.body || {})); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to save preferences' }); }
    }
    async listRules(req, res) {
        try { res.json(await notificationService.listRules(req.user)); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load automation rules' }); }
    }
    async upsertRule(req, res) {
        try { res.json(await notificationService.upsertRule(req.user, req.body || {})); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to save automation rule' }); }
    }
    async runWorker(req, res) {
        try { res.json(await notificationService.runWorkerJob(req.user.organization_id, `manual-${req.user.id}`)); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to run worker job' }); }
    }
    async listWorkerRuns(req, res) {
        try { res.json(await notificationService.listWorkerRuns(req.user)); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load worker runs' }); }
    }
    async listScheduledReports(req, res) {
        try { res.json(await notificationService.listScheduledReports(req.user)); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load scheduled reports' }); }
    }
    async createScheduledReport(req, res) {
        try { res.status(201).json(await notificationService.createScheduledReport(req.user, req.body || {})); }
        catch (err) { res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to create scheduled report' }); }
    }
}

module.exports = new NotificationController();
