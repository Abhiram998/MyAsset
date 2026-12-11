const { connect } = require('../db/database');

class ConfigRepository {
    async findConfigByOrg(organizationId) {
        const db = connect();
        return await db.get('SELECT * FROM organization_configs WHERE organization_id = ?', [organizationId]);
    }

    async upsertConfig(organizationId, { industry_preset, terminology_json, modules_json, policies_json, role_labels_json }) {
        const db = connect();
        const existing = await this.findConfigByOrg(organizationId);
        if (existing) {
            await db.run(
                `UPDATE organization_configs
                 SET industry_preset = ?, terminology_json = ?, modules_json = ?, policies_json = ?,
                     role_labels_json = COALESCE(?, role_labels_json), updated_at = CURRENT_TIMESTAMP
                 WHERE organization_id = ?`,
                [industry_preset, terminology_json, modules_json, policies_json, role_labels_json ?? null, organizationId]
            );
        } else {
            await db.run(
                `INSERT INTO organization_configs (organization_id, industry_preset, terminology_json, modules_json, policies_json, role_labels_json)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [organizationId, industry_preset, terminology_json, modules_json, policies_json, role_labels_json || '{}']
            );
        }
        return await this.findConfigByOrg(organizationId);
    }

    async listLocationTypes(organizationId) {
        const db = connect();
        return await db.all('SELECT * FROM location_types WHERE organization_id = ? AND is_active = ? ORDER BY name ASC', [organizationId, db.isPostgres ? true : 1]);
    }

    async createLocationType(organizationId, name, description = null) {
        const db = connect();
        const res = await db.run(
            'INSERT INTO location_types (organization_id, name, description) VALUES (?, ?, ?)',
            [organizationId, name, description]
        );
        return res.lastInsertRowid;
    }

    async listWorkTypes(organizationId) {
        const db = connect();
        return await db.all('SELECT * FROM work_types WHERE organization_id = ? AND is_active = ? ORDER BY name ASC', [organizationId, db.isPostgres ? true : 1]);
    }

    async createWorkType(organizationId, name, description = null) {
        const db = connect();
        const res = await db.run(
            'INSERT INTO work_types (organization_id, name, description) VALUES (?, ?, ?)',
            [organizationId, name, description]
        );
        return res.lastInsertRowid;
    }
}

module.exports = new ConfigRepository();
