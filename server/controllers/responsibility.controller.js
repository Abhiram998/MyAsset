const responsibilityService = require('../services/responsibility.service');

class ResponsibilityController {
    async list(req, res) {
        try {
            const rows = await responsibilityService.listResponsibilities(req.user.organization_id, req.query.zone_id);
            res.json(rows);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load responsibilities' });
        }
    }

    async assign(req, res) {
        try {
            const id = await responsibilityService.assignResponsibility(req.user, req.body || {});
            res.status(201).json({ id, message: 'Location responsibility assigned' });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to assign responsibility' });
        }
    }

    async remove(req, res) {
        try {
            await responsibilityService.removeResponsibility(req.user, req.body || {});
            res.json({ message: 'Location responsibility removed' });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to remove responsibility' });
        }
    }

    async resolve(req, res) {
        try {
            const zoneId = req.query.zone_id ? Number(req.query.zone_id) : null;
            const operationType = req.query.operation || 'SUPERVISORY_COORDINATION';
            const result = await responsibilityService.resolveResponsibleUser({
                organizationId: req.user.organization_id,
                zoneId,
                operationType
            });
            res.json(result);
        } catch (err) {
            res.status(500).json({ error: 'Failed to resolve responsible user' });
        }
    }
}

module.exports = new ResponsibilityController();
