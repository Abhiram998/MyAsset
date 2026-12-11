const { connect } = require('../db/database');

class CategoryRepository {
    async listByOrganization(organizationId, includeInactive = false) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        let sql = `
            SELECT at.*,
                   (SELECT COUNT(*) FROM asset_custom_fields acf WHERE acf.asset_type_id = at.id AND acf.is_active = ?) as attribute_count,
                   (SELECT COUNT(*) FROM assets a WHERE a.asset_type_id = at.id AND a.organization_id = at.organization_id) as asset_count
            FROM asset_types at
            WHERE at.organization_id = ?
        `;
        const params = [activeVal, organizationId];
        if (!includeInactive) {
            sql += ' AND at.is_active = ?';
            params.push(activeVal);
        }
        sql += ' ORDER BY at.name ASC';
        return await db.all(sql, params);
    }

    async findById(id, organizationId) {
        const db = connect();
        return await db.get(
            'SELECT * FROM asset_types WHERE id = ? AND organization_id = ?',
            [Number(id), organizationId]
        );
    }

    async create({ organization_id, name, description = null }) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        const res = await db.run(
            `INSERT INTO asset_types (organization_id, name, description, is_active, created_at, updated_at)
             VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
            [organization_id, name, description, activeVal]
        );
        return res.lastInsertRowid;
    }

    async update(id, organizationId, { name, description, is_active }) {
        const db = connect();
        const updates = [];
        const params = [];
        if (name !== undefined) { updates.push('name = ?'); params.push(name); }
        if (description !== undefined) { updates.push('description = ?'); params.push(description); }
        if (is_active !== undefined) {
            updates.push('is_active = ?');
            params.push(db.isPostgres ? Boolean(is_active) : (is_active ? 1 : 0));
        }
        updates.push('updated_at = CURRENT_TIMESTAMP');
        params.push(Number(id), organizationId);

        const res = await db.run(
            `UPDATE asset_types SET ${updates.join(', ')} WHERE id = ? AND organization_id = ?`,
            params
        );
        return res.changes > 0;
    }

    async countAssets(id, organizationId) {
        const db = connect();
        const row = await db.get(
            'SELECT COUNT(*) as cnt FROM assets WHERE asset_type_id = ? AND organization_id = ?',
            [Number(id), organizationId]
        );
        return Number(row?.cnt || 0);
    }

    async delete(id, organizationId) {
        const db = connect();
        await db.run('DELETE FROM asset_custom_fields WHERE asset_type_id = ?', [Number(id)]);
        const res = await db.run('DELETE FROM asset_types WHERE id = ? AND organization_id = ?', [Number(id), organizationId]);
        return res.changes > 0;
    }

    async listAttributes(categoryId, includeInactive = false) {
        const db = connect();
        const activeVal = db.isPostgres ? true : 1;
        let sql = 'SELECT * FROM asset_custom_fields WHERE asset_type_id = ?';
        const params = [Number(categoryId)];
        if (!includeInactive) {
            sql += ' AND is_active = ?';
            params.push(activeVal);
        }
        sql += ' ORDER BY display_order ASC, id ASC';
        return await db.all(sql, params);
    }

    async findAttributeById(attrId, categoryId) {
        const db = connect();
        return await db.get(
            'SELECT * FROM asset_custom_fields WHERE id = ? AND asset_type_id = ?',
            [Number(attrId), Number(categoryId)]
        );
    }

    async createAttribute({ asset_type_id, name, field_type, is_required = false, options_json = null, display_order = 0 }) {
        const db = connect();
        const reqVal = db.isPostgres ? Boolean(is_required) : (is_required ? 1 : 0);
        const activeVal = db.isPostgres ? true : 1;
        const res = await db.run(
            `INSERT INTO asset_custom_fields (asset_type_id, name, field_type, is_required, options_json, is_active, display_order, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
            [Number(asset_type_id), name, field_type, reqVal, options_json, activeVal, Number(display_order) || 0]
        );
        return res.lastInsertRowid;
    }

    async updateAttribute(attrId, categoryId, { name, field_type, is_required, options_json, is_active, display_order }) {
        const db = connect();
        const updates = [];
        const params = [];
        if (name !== undefined) { updates.push('name = ?'); params.push(name); }
        if (field_type !== undefined) { updates.push('field_type = ?'); params.push(field_type); }
        if (is_required !== undefined) {
            updates.push('is_required = ?');
            params.push(db.isPostgres ? Boolean(is_required) : (is_required ? 1 : 0));
        }
        if (options_json !== undefined) { updates.push('options_json = ?'); params.push(options_json); }
        if (is_active !== undefined) {
            updates.push('is_active = ?');
            params.push(db.isPostgres ? Boolean(is_active) : (is_active ? 1 : 0));
        }
        if (display_order !== undefined) { updates.push('display_order = ?'); params.push(Number(display_order) || 0); }
        if (!updates.length) return false;

        params.push(Number(attrId), Number(categoryId));
        const res = await db.run(
            `UPDATE asset_custom_fields SET ${updates.join(', ')} WHERE id = ? AND asset_type_id = ?`,
            params
        );
        return res.changes > 0;
    }
}

module.exports = new CategoryRepository();
