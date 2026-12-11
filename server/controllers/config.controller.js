const configService = require('../services/config.service');
const configRepository = require('../repositories/config.repository');
const { INDUSTRY_PRESETS } = require('../config/organizationPresets');

class ConfigController {
    async getConfig(req, res) {
        try {
            const config = await configService.getOrganizationConfig(req.user.organization_id);
            res.json(config);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to load organization configuration' });
        }
    }

    async updateConfig(req, res) {
        try {
            const updated = await configService.updateOrganizationConfig(req.user, req.body || {});
            res.json(updated);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to update organization configuration' });
        }
    }

    async getPresets(req, res) {
        res.json(Object.values(INDUSTRY_PRESETS));
    }

    async applyPreset(req, res) {
        try {
            const { preset_id } = req.body || {};
            if (!preset_id) {
                return res.status(400).json({ error: 'preset_id is required' });
            }
            const config = await configService.applyPresetDefaults(req.user, String(preset_id).trim());
            res.json(config);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to apply preset' });
        }
    }

    async getLocationTypes(req, res) {
        try {
            const rows = await configRepository.listLocationTypes(req.user.organization_id);
            res.json(rows);
        } catch (err) {
            res.status(500).json({ error: 'Failed to load location types' });
        }
    }

    async createLocationType(req, res) {
        try {
            const { name, description } = req.body || {};
            if (!name || typeof name !== 'string' || !name.trim()) {
                return res.status(400).json({ error: 'Location type name is required' });
            }
            const id = await configRepository.createLocationType(req.user.organization_id, name.trim().slice(0, 80), description ? String(description).trim() : null);
            res.status(201).json({ id, name: name.trim() });
        } catch (err) {
            if (err.message && (err.message.includes('UNIQUE') || err.code === '23505')) {
                return res.status(409).json({ error: 'Location type already exists' });
            }
            res.status(500).json({ error: 'Failed to create location type' });
        }
    }

    async getWorkTypes(req, res) {
        try {
            const rows = await configRepository.listWorkTypes(req.user.organization_id);
            res.json(rows);
        } catch (err) {
            res.status(500).json({ error: 'Failed to load work types' });
        }
    }

    async createWorkType(req, res) {
        try {
            const { name, description } = req.body || {};
            if (!name || typeof name !== 'string' || !name.trim()) {
                return res.status(400).json({ error: 'Work type name is required' });
            }
            const id = await configRepository.createWorkType(req.user.organization_id, name.trim().slice(0, 80), description ? String(description).trim() : null);
            res.status(201).json({ id, name: name.trim() });
        } catch (err) {
            if (err.message && (err.message.includes('UNIQUE') || err.code === '23505')) {
                return res.status(409).json({ error: 'Work type already exists' });
            }
            res.status(500).json({ error: 'Failed to create work type' });
        }
    }

    async updateRoleLabels(req, res) {
        try {
            const labels = (req.body && req.body.role_labels) ? req.body.role_labels : (req.body || {});
            const updated = await configService.updateRoleLabels(req.user, labels);
            res.json(updated);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to update role display names' });
        }
    }

    async resetRoleLabels(req, res) {
        try {
            const updated = await configService.resetRoleLabels(req.user);
            res.json(updated);
        } catch (err) {
            res.status(err.status || 500).json({ error: err.status ? err.message : 'Failed to reset role display names' });
        }
    }
}

module.exports = new ConfigController();
