const maintenanceRepository = require('../repositories/maintenance.repository');
const maintenanceService = require('../services/maintenance.service');
const { connect } = require('../db/database');
const { assertAssetInOrg } = require('../utils/tenantScope');

class MaintenanceController {
    async getStats(req, res) {
        try {
            const stats = await maintenanceRepository.getStats(req.user);
            res.json(stats);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }

    async getSummary(req, res) {
        try {
            const summary = await maintenanceService.getSummary(req.user);
            res.json(summary);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to load maintenance summary' });
        }
    }

    async getSchedules(req, res) {
        try {
            const filters = {
                status: req.query.status,
                asset_id: req.query.asset_id ? Number(req.query.asset_id) : undefined
            };
            const schedules = await maintenanceService.listSchedules(req.user, filters);
            res.json(schedules);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to load maintenance schedules' });
        }
    }

    async createSchedule(req, res) {
        try {
            const result = await maintenanceService.createSchedule(req.user, req.body || {});
            res.status(201).json(result);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to create maintenance schedule' });
        }
    }

    async completeSchedule(req, res) {
        try {
            const result = await maintenanceService.completeSchedule(req.user, req.params.id, req.body || {});
            res.json(result);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to complete maintenance schedule' });
        }
    }

    async getRequests(req, res) {
        try {
            const filters = {
                status: req.query.status,
                asset_id: req.query.asset_id ? Number(req.query.asset_id) : undefined
            };
            const requests = await maintenanceService.listRequests(req.user, filters);
            res.json(requests);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to load maintenance requests' });
        }
    }

    async createRequest(req, res) {
        try {
            const result = await maintenanceService.createRequest(req.user, req.body || {});
            res.status(201).json(result);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to create maintenance request' });
        }
    }

    async getRequestById(req, res) {
        try {
            const row = await maintenanceService.getRequestDetails(req.params.id, req.user);
            if (!row) return res.status(404).json({ error: 'Maintenance request not found or access denied' });
            res.json(row);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to load maintenance request' });
        }
    }

    async approveRequest(req, res) {
        try {
            const updated = await maintenanceService.approveRequest(req.user, req.params.id, req.body || {});
            res.json(updated);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to approve maintenance request' });
        }
    }

    async assignRequest(req, res) {
        try {
            const updated = await maintenanceService.assignRequest(req.user, req.params.id, req.body || {});
            res.json(updated);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to assign maintenance request' });
        }
    }

    async updateProgress(req, res) {
        try {
            const updated = await maintenanceService.updateRepairProgress(req.user, req.params.id, req.body || {});
            res.json(updated);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to update repair progress' });
        }
    }

    async addPart(req, res) {
        try {
            const part = await maintenanceService.addPart(req.user, req.params.id, req.body || {});
            res.status(201).json(part);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to record part' });
        }
    }

    async recordInspection(req, res) {
        try {
            const updated = await maintenanceService.recordInspection(req.user, req.params.id, req.body || {});
            res.json(updated);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to record safety inspection' });
        }
    }

    async updateRequestStatus(req, res) {
        try {
            const id = Number(req.params.id);
            const { status, notes } = req.body || {};

            // Only Maintenance Staff or Ops/Admin can update status
            if (req.user.role_name === 'FIELD WORKER' || req.user.role_name === 'SITE / CREW SUPERVISOR') {
                return res.status(403).json({ error: 'Unauthorized to update maintenance status' });
            }
            if (!req.user.employee_id) {
                return res.status(403).json({ error: 'Employee profile is required to process maintenance requests' });
            }

            const request = await maintenanceRepository.getRequestById(id, req.user.organization_id);
            if (!request) return res.status(404).json({ error: 'Request not found' });

            const validTransitions = {
                'OPEN': ['IN PROGRESS'],
                'IN PROGRESS': ['COMPLETED', 'OPEN'],
                'COMPLETED': ['OPEN']
            };

            if ((request.clearance_required || request.is_safety_hazard) && status === 'COMPLETED') {
                return res.status(409).json({ error: 'Formal safety inspection and clearance is required before completing this request' });
            }

            if (!validTransitions[request.status] || !validTransitions[request.status].includes(status)) {
                return res.status(409).json({ error: `Invalid transition from ${request.status} to ${status}` });
            }

            await maintenanceRepository.updateRequestStatus(id, req.user.organization_id, status, notes, req.user.employee_id);

            const activityService = require('../services/activity.service');
            await activityService.logActivity(req.user, `MAINTENANCE_REQUEST_${status.replace(/\s+/g, '_')}`, request.asset_id, null, null, notes || `Status changed to ${status}`);

            res.json({ message: 'Request status updated successfully' });
        } catch (error) {
            res.status(500).json({ error: 'Failed to update maintenance request' });
        }
    }
}

module.exports = new MaintenanceController();
