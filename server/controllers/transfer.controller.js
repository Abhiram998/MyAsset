const transferService = require('../services/transfer.service');

class TransferController {
    async listDestinationZones(req, res) {
        try {
            const { connect } = require('../db/database');
            const db = connect();
            const rows = await db.all(
                `SELECT z.id, z.name, l.name as location_name
                 FROM zones z
                 JOIN locations l ON z.location_id = l.id
                 WHERE l.organization_id = ?
                 ORDER BY l.name ASC, z.name ASC`,
                [req.user.organization_id]
            );
            res.json(rows);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load destination zones' });
        }
    }

    async list(req, res) {
        try {
            const rows = await transferService.listTransfers(req.user, { status: req.query.status });
            res.json(rows);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load transfers' });
        }
    }

    async getById(req, res) {
        try {
            const tr = await transferService.getTransferDetails(req.params.id, req.user);
            if (!tr) return res.status(404).json({ error: 'Transfer not found or access denied' });
            res.json(tr);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load transfer' });
        }
    }

    async create(req, res) {
        try {
            const tr = await transferService.requestTransfer(req.user, req.body || {});
            res.status(201).json(tr);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to request transfer' });
        }
    }

    async approve(req, res) {
        try {
            const tr = await transferService.approveTransfer(req.user, req.params.id, req.body || {});
            res.json(tr);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to approve transfer' });
        }
    }

    async dispatch(req, res) {
        try {
            const tr = await transferService.dispatchTransfer(req.user, req.params.id, req.body || {});
            res.json(tr);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to dispatch transfer' });
        }
    }

    async receive(req, res) {
        try {
            const tr = await transferService.receiveTransfer(req.user, req.params.id, req.body || {});
            res.json(tr);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to confirm receipt' });
        }
    }

    async cancelOrReject(req, res) {
        try {
            const tr = await transferService.cancelOrRejectTransfer(req.user, req.params.id, req.body || {});
            res.json(tr);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to update transfer' });
        }
    }
}

module.exports = new TransferController();
