const activityRepository = require('../repositories/activity.repository');
const { connect } = require('../db/database');
const { assertAssetInOrg, assertTaskInOrg, assertZoneInOrg } = require('../utils/tenantScope');

class ActivityController {
    async getActivities(req, res) {
        try {
            const filters = {
                action: req.query.action,
                employee_id: req.query.employee_id,
                date_range: req.query.date_range,
                search: req.query.search
            };
            const activities = await activityRepository.getActivities(req.user, filters);
            res.json(activities);
        } catch (error) {
            res.status(500).json({ error: 'Failed to load activity records' });
        }
    }

    async logActivity(req, res) {
        try {
            const { action, asset_id, task_id, zone_id, details } = req.body || {};
            if (!action || typeof action !== 'string' || !action.trim()) {
                return res.status(400).json({ error: 'Activity action is required' });
            }

            const db = connect();
            const orgId = req.user.organization_id;
            if (asset_id) await assertAssetInOrg(db, asset_id, orgId);
            if (task_id) await assertTaskInOrg(db, task_id, orgId);
            if (zone_id) await assertZoneInOrg(db, zone_id, orgId);

            const activityData = {
                organization_id: orgId,
                employee_id: req.user.employee_id || null,
                action: action.trim().slice(0, 100),
                asset_id: asset_id ? Number(asset_id) : null,
                task_id: task_id ? Number(task_id) : null,
                zone_id: zone_id ? Number(zone_id) : null,
                details: details ? String(details).trim().slice(0, 1000) : null
            };
            const id = await activityRepository.logActivity(activityData);
            res.status(201).json({ id, message: 'Activity logged' });
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to log activity' });
        }
    }
}

module.exports = new ActivityController();
