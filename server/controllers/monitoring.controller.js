const monitoringService = require('../services/monitoring.service');
const evaluatorService = require('../services/evaluator.service');

class MonitoringController {
    async getSummary(req, res) {
        try {
            const data = await monitoringService.getOperationalSummary(req.user, {
                zone_id: req.query.zone_id,
                from: req.query.from,
                to: req.query.to
            });
            res.json(data);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load monitoring summary' });
        }
    }

    async getExceptions(req, res) {
        try {
            const items = await monitoringService.getExceptions(req.user, { zone_id: req.query.zone_id });
            res.json({ generated_at: new Date().toISOString(), count: items.length, exceptions: items });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load operational exceptions' });
        }
    }

    async getFreshness(req, res) {
        res.json({
            generated_at: new Date().toISOString(),
            polling_recommended_seconds: 60,
            background_evaluator_scheduled: false,
            ble_monitoring_status: 'NOT_MONITORED'
        });
    }

    async runEvaluator(req, res) {
        try {
            const report = await evaluatorService.evaluateOrganization(req.user.organization_id);
            res.json(report);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to run operational evaluation' });
        }
    }
}

module.exports = new MonitoringController();
