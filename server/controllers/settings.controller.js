const settingsRepository = require('../repositories/settings.repository');
const activityService = require('../services/activity.service');
const auditService = require('../services/audit.service');

class SettingsController {
    async getSettings(req, res) {
        try {
            const orgId = req.user.organization_id;
            const settings = await settingsRepository.findByOrganizationId(orgId);
            res.json(settings);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }

    async updateSettings(req, res) {
        try {
            const orgId = req.user.organization_id;
            const { company_name, notification_preferences } = req.body || {};

            if (company_name !== undefined && (typeof company_name !== 'string' || !company_name.trim())) {
                return res.status(400).json({ error: 'Company name cannot be empty' });
            }
            const cleanName = company_name ? company_name.trim() : null;

            await settingsRepository.upsert(orgId, cleanName, notification_preferences);

            await activityService.logActivity(req.user, 'UPDATED_SETTINGS', null, null, null, `Updated company settings${cleanName ? ` to "${cleanName}"` : ''}`);
            await auditService.record({
                actor: req.user,
                action: 'UPDATED_SETTINGS',
                entityType: 'organization_settings',
                entityId: orgId,
                newState: { company_name: cleanName, notification_preferences }
            });

            res.json({ message: 'Settings saved successfully' });
        } catch (error) {
            res.status(500).json({ error: 'Failed to save settings' });
        }
    }
}

module.exports = new SettingsController();
