const workOrderService = require('../services/workOrder.service');

class WorkOrderController {
    async list(req, res) {
        try {
            const rows = await workOrderService.listWorkOrders(req.user, {
                status: req.query.status,
                zone_id: req.query.zone_id
            });
            res.json(rows);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load work orders' });
        }
    }

    async getProgressSummary(req, res) {
        try {
            const summary = await workOrderService.getProgressSummary(req.user);
            res.json(summary);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load work progress' });
        }
    }

    async getById(req, res) {
        try {
            const wo = await workOrderService.getWorkOrderDetails(req.params.id, req.user);
            if (!wo) return res.status(404).json({ error: 'Work order not found or access denied' });
            res.json(wo);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load work order' });
        }
    }

    async create(req, res) {
        try {
            const wo = await workOrderService.createWorkOrder(req.user, req.body || {});
            res.status(201).json(wo);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to create work order' });
        }
    }

    async transitionStatus(req, res) {
        try {
            const wo = await workOrderService.transitionWorkOrderStatus(req.user, req.params.id, req.body || {});
            res.json(wo);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to update work order status' });
        }
    }

    async addTask(req, res) {
        try {
            const task = await workOrderService.addTaskToWorkOrder(req.user, req.params.id, req.body || {});
            res.status(201).json(task);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to distribute task' });
        }
    }

    async listExceptions(req, res) {
        try {
            const rows = await workOrderService.listExceptions(req.user, { status: req.query.status });
            res.json(rows);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load work exceptions' });
        }
    }

    async createException(req, res) {
        try {
            const ex = await workOrderService.createException(req.user, req.body || {});
            res.status(201).json(ex);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to submit exception request' });
        }
    }

    async reviewException(req, res) {
        try {
            const ex = await workOrderService.reviewException(req.user, req.params.id, req.body || {});
            res.json(ex);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to review exception request' });
        }
    }
}

module.exports = new WorkOrderController();
