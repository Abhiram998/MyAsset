const { delegationService } = require('../services/delegation.service');

class DelegationController {
    async list(req, res) {
        try {
            const rows = await delegationService.listDelegations(req.user);
            res.json(rows);
        } catch (err) {
            res.status(500).json({ error: 'Failed to load delegations' });
        }
    }

    async create(req, res) {
        try {
            const created = await delegationService.createDelegation(req.user, req.body || {});
            res.status(201).json(created);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to create delegation' });
        }
    }

    async revoke(req, res) {
        try {
            await delegationService.revokeDelegation(req.user, req.params.id, req.body?.reason || 'Revoked');
            res.json({ message: 'Delegation revoked successfully' });
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to revoke delegation' });
        }
    }
}

module.exports = new DelegationController();
