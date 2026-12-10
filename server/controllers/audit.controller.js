const auditService = require('../services/audit.service');

class AuditController {
    async list(req, res) {
        try {
            const logs = await auditService.listForOrganization(req.user, {
                action: req.query.action,
                entity_type: req.query.entity_type,
                entity_id: req.query.entity_id,
                limit: req.query.limit
            });
            res.json(logs);
        } catch (err) {
            res.status(500).json({ error: 'Failed to retrieve audit logs' });
        }
    }
}

module.exports = new AuditController();
