const maintenanceRepository = require('../repositories/maintenance.repository');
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

    async getSchedules(req, res) {
        try {
            const filters = {
                status: req.query.status,
                asset_id: req.query.asset_id ? Number(req.query.asset_id) : undefined
            };
            const schedules = await maintenanceRepository.getSchedules(req.user, filters);
            res.json(schedules);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }

    async createSchedule(req, res) {
        try {
            const { asset_id, title, due_date, priority, notes } = req.body || {};
            if (!asset_id || !title || !due_date) {
                return res.status(400).json({ error: 'Asset ID, title, and due date are required' });
            }

            const db = connect();
            await assertAssetInOrg(db, asset_id, req.user.organization_id);

            const id = await maintenanceRepository.createSchedule({
                asset_id: Number(asset_id),
                title: String(title).trim(),
                due_date,
                priority,
                notes
            }, req.user);

            const activityService = require('../services/activity.service');
            await activityService.logActivity(req.user, 'SCHEDULED_MAINTENANCE', Number(asset_id), null, null, `Scheduled "${String(title).trim()}" for ${due_date}`);

            res.status(201).json({ id, message: 'Maintenance schedule created successfully' });
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to create maintenance schedule' });
        }
    }

    async completeSchedule(req, res) {
        try {
            const { id } = req.params;
            const { notes } = req.body;

            await maintenanceRepository.completeSchedule(id, notes, req.user.employee_id, req.user);

            const activityService = require('../services/activity.service');
            await activityService.logActivity(req.user, 'COMPLETED_MAINTENANCE_SCHEDULE', null, null, null, `Completed maintenance schedule ID ${id}`);

            res.json({ message: 'Maintenance schedule marked completed' });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }

    async getRequests(req, res) {
        try {
            const filters = {
                status: req.query.status,
                asset_id: req.query.asset_id ? Number(req.query.asset_id) : undefined
            };
            const requests = await maintenanceRepository.getRequests(req.user, filters);
            res.json(requests);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }

    async createRequest(req, res) {
        try {
            const { asset_id, description, priority } = req.body || {};
            if (!asset_id || !description) {
                return res.status(400).json({ error: 'Asset and issue description are required' });
            }
            if (!req.user.employee_id) {
                return res.status(403).json({ error: 'Employee profile is required to submit a maintenance request' });
            }

            const db = connect();
            const asset = await assertAssetInOrg(db, asset_id, req.user.organization_id);

            const responsibilityService = require('../services/responsibility.service');
            if (req.user.role_name === 'FIELD WORKER') {
                const isAssignee = await db.prepare(`SELECT 1 FROM assignments WHERE asset_id = ? AND employee_id = ? AND returned_at IS NULL`).get(Number(asset_id), req.user.employee_id);
                if (!isAssignee) return res.status(403).json({ error: 'You can only create requests for your assigned assets' });
            } else if (req.user.role_name === 'SITE / CREW SUPERVISOR') {
                const effectiveZones = await responsibilityService.getEffectiveZonesForUser(req.user);
                if (!asset.zone_id || !effectiveZones.includes(Number(asset.zone_id))) {
                    return res.status(403).json({ error: 'You can only create maintenance requests for assets in your assigned zones' });
                }
            }

            const requestData = {
                asset_id: Number(asset_id),
                reporter_id: req.user.employee_id,
                description: String(description).trim(),
                priority
            };
            const id = await maintenanceRepository.createRequest(requestData, req.user);
            const routedTo = await responsibilityService.resolveResponsibleUser({
                organizationId: req.user.organization_id,
                zoneId: asset.zone_id,
                operationType: 'MAINTENANCE_REQUESTS'
            });

            const activityService = require('../services/activity.service');
            const auditService = require('../services/audit.service');
            await activityService.logActivity(req.user, 'CREATED_MAINTENANCE_REQUEST', requestData.asset_id, null, null, requestData.description);
            await auditService.record({
                actor: req.user,
                action: 'CREATED_MAINTENANCE_REQUEST',
                entityType: 'maintenance_request',
                entityId: id,
                newState: { asset_id: requestData.asset_id, priority: requestData.priority, routed_source: routedTo.source, routed_user_id: routedTo.user?.user_id || null }
            });

            res.status(201).json({ id, message: 'Maintenance request created successfully', routed_to: routedTo });
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to create maintenance request' });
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
