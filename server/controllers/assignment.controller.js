const assignmentService = require('../services/assignment.service');
const auditService = require('../services/audit.service');

class AssignmentController {
    async getAllAssignments(req, res) {
        try {
            const filters = {
                filter: req.query.filter,
                asset_id: req.query.asset_id ? Number(req.query.asset_id) : undefined,
                employee_id: req.query.employee_id ? Number(req.query.employee_id) : undefined,
                search: req.query.search,
                scope: req.query.scope
            };
            const assignments = await assignmentService.getAllAssignments(req.user, filters);
            res.json(assignments);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }

    async checkout(req, res) {
        try {
            const { asset_id, employee_id, expected_return, notes, reservation_id } = req.body || {};
            if (!asset_id || !employee_id) {
                return res.status(400).json({ error: 'Asset and Employee are required for checkout' });
            }

            const id = await assignmentService.checkout({
                asset_id: Number(asset_id),
                employee_id: Number(employee_id),
                expected_return,
                notes,
                reservation_id: reservation_id ? Number(reservation_id) : undefined
            }, req.user);

            await auditService.record({
                actor: req.user,
                action: 'CHECKOUT_ASSET',
                entityType: 'assignment',
                entityId: id,
                newState: { asset_id: Number(asset_id), employee_id: Number(employee_id), expected_return }
            });

            res.status(201).json({ id, message: 'Asset successfully checked out' });
        } catch (error) {
            if (error.status === 409 || error.message.includes('cannot be checked out') || error.message.includes('not available') || error.message.includes('reserved')) {
                return res.status(409).json({ error: error.message });
            }
            if (error.status === 403 || error.message.includes('only assign equipment to crew')) {
                return res.status(403).json({ error: error.message });
            }
            res.status(error.status || 500).json({ error: error.message });
        }
    }

    async returnAsset(req, res) {
        try {
            const id = req.params.id;
            const { condition_at_return, return_notes, discrepancy_reported, discrepancy_notes } = req.body || {};
            await assignmentService.returnAsset(Number(id), req.user, {
                condition_at_return,
                return_notes,
                discrepancy_reported,
                discrepancy_notes
            });
            await auditService.record({
                actor: req.user,
                action: 'RETURN_ASSET',
                entityType: 'assignment',
                entityId: Number(id),
                newState: { condition_at_return: condition_at_return || null, discrepancy_reported: Boolean(discrepancy_reported) }
            });
            res.json({ message: 'Asset checked in successfully' });
        } catch (error) {
            if (error.status === 400 || error.status === 404) {
                return res.status(error.status).json({ error: error.message });
            }
            if (error.status === 403 || error.message.includes('only return assets checked out to yourself') || error.message.includes('Maintenance Staff')) {
                return res.status(403).json({ error: error.message });
            }
            if (error.status === 409 || error.message.includes('already been returned')) {
                return res.status(409).json({ error: error.message });
            }
            res.status(500).json({ error: 'Failed to return asset' });
        }
    }

    async getAssignmentById(req, res) {
        try {
            const assignment = await assignmentService.getAssignmentById(Number(req.params.id), req.user);
            if (!assignment) {
                return res.status(404).json({ error: 'Assignment not found or access denied' });
            }
            res.json(assignment);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }

    async getStats(req, res) {
        try {
            const stats = await assignmentService.getStats(req.user);
            res.json(stats);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }
}

module.exports = new AssignmentController();
