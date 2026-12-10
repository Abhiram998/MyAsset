const rfidRepository = require('../repositories/rfid.repository');
const activityService = require('../services/activity.service');
const { connect } = require('../db/database');
const { assertLocationInOrg } = require('../utils/tenantScope');

class RfidController {
    async getDevices(req, res) {
        try {
            const devices = await rfidRepository.findAll(req.user.organization_id);
            res.json(devices);
        } catch (error) {
            res.status(500).json({ error: 'Failed to load RFID devices' });
        }
    }

    async createDevice(req, res) {
        try {
            const { name, location_id } = req.body || {};
            if (!name || typeof name !== 'string' || !name.trim()) {
                return res.status(400).json({ error: 'Device name is required' });
            }

            const db = connect();
            if (location_id !== undefined && location_id !== null && location_id !== '') {
                await assertLocationInOrg(db, location_id, req.user.organization_id);
            }

            const id = await rfidRepository.create(req.user.organization_id, name.trim(), location_id || null);

            await activityService.logActivity(req.user, 'REGISTERED_RFID_GATEWAY', null, null, null, `Configured planned RFID device: ${name.trim()}`);

            res.status(201).json({ id, message: 'RFID device configured (Planned state)' });
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to register RFID device' });
        }
    }
}

module.exports = new RfidController();
