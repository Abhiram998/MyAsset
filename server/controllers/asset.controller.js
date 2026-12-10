const assetService = require('../services/asset.service');
const { connect } = require('../db/database');
const {
    assertAssetTypeInOrg,
    assertZoneInOrg,
    assertCustomFieldsBelongToType
} = require('../utils/tenantScope');

class AssetController {
    async getTypes(req, res) {
        try {
            const types = await assetService.getTypes(req.user.organization_id);
            res.json(types);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to load asset types' });
        }
    }

    async getCustomFields(req, res) {
        try {
            const typeId = Number(req.params.typeId);
            const db = connect();
            await assertAssetTypeInOrg(db, typeId, req.user.organization_id);
            const fields = await assetService.getCustomFields(typeId);
            res.json(fields);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to load custom fields' });
        }
    }

    async getAllAssets(req, res) {
        try {
            const filters = {
                status: req.query.status,
                type_id: req.query.type_id ? Number(req.query.type_id) : undefined,
                zone_id: req.query.zone_id ? Number(req.query.zone_id) : undefined,
                search: req.query.search,
                includeArchived: req.query.includeArchived === 'true',
                scope: req.query.scope,
                include_history: req.query.include_history
            };
            const assets = await assetService.getAllAssets(req.user, filters);
            res.json(assets);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }

    async getAssetById(req, res) {
        try {
            const asset = await assetService.getAssetById(req.params.id, req.user);
            if (!asset) {
                return res.status(404).json({ error: 'Asset not found or access denied' });
            }
            res.json(asset);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }

    async getAssetHistory(req, res) {
        try {
            const history = await assetService.getAssetHistory(req.params.id, req.user);
            if (!history) {
                return res.status(404).json({ error: 'Asset not found or access denied' });
            }
            res.json(history);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }

    async createAsset(req, res) {
        try {
            const { name, asset_type_id, tag_id, zone_id, condition, serial_number, notes, custom_values } = req.body || {};
            if (!name || typeof name !== 'string' || !name.trim() || !asset_type_id) {
                return res.status(400).json({ error: 'Name and asset type are required' });
            }

            const db = connect();
            const orgId = req.user.organization_id;
            await assertAssetTypeInOrg(db, asset_type_id, orgId);
            if (zone_id !== undefined && zone_id !== null && zone_id !== '') {
                await assertZoneInOrg(db, zone_id, orgId);
            }
            if (custom_values !== undefined) {
                await assertCustomFieldsBelongToType(db, custom_values, asset_type_id);
            }

            const assetData = {
                organization_id: orgId,
                asset_type_id: Number(asset_type_id),
                name: name.trim(),
                tag_id: (tag_id && String(tag_id).trim()) ? String(tag_id).trim() : ('AST-' + Math.floor(1000 + Math.random() * 9000)),
                zone_id: (zone_id !== undefined && zone_id !== null && zone_id !== '') ? Number(zone_id) : null,
                condition: condition || 'GOOD',
                serial_number: serial_number ? String(serial_number).trim() : null,
                notes: notes ? String(notes).trim() : null,
                custom_values: Array.isArray(custom_values) ? custom_values : undefined
            };

            const id = await assetService.createAsset(assetData);
            const activityService = require('../services/activity.service');
            const auditService = require('../services/audit.service');
            await activityService.logActivity(req.user, 'CREATED_ASSET', id, null, assetData.zone_id, `Registered asset ${assetData.name}`);
            await auditService.record({
                actor: req.user,
                action: 'CREATED_ASSET',
                entityType: 'asset',
                entityId: id,
                newState: { name: assetData.name, tag_id: assetData.tag_id, zone_id: assetData.zone_id }
            });
            res.status(201).json({ id, tag_id: assetData.tag_id, message: 'Asset created successfully' });
        } catch (error) {
            if (error.message && (error.message.includes('UNIQUE') || error.code === '23505')) {
                return res.status(409).json({ error: 'Asset tag ID already exists' });
            }
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to create asset' });
        }
    }

    async updateAsset(req, res) {
        try {
            const id = Number(req.params.id);
            const { name, asset_type_id, tag_id, status, zone_id, condition, serial_number, notes, custom_values } = req.body || {};
            const db = connect();
            const orgId = req.user.organization_id;

            if (asset_type_id !== undefined && asset_type_id !== null) {
                await assertAssetTypeInOrg(db, asset_type_id, orgId);
            }
            if (zone_id !== undefined && zone_id !== null && zone_id !== '') {
                await assertZoneInOrg(db, zone_id, orgId);
            }

            const sanitized = {
                name: name !== undefined ? String(name).trim() : undefined,
                asset_type_id: asset_type_id !== undefined ? Number(asset_type_id) : undefined,
                tag_id: tag_id !== undefined ? String(tag_id).trim() : undefined,
                status,
                zone_id: zone_id === '' ? null : (zone_id !== undefined && zone_id !== null ? Number(zone_id) : zone_id),
                condition,
                serial_number,
                notes,
                custom_values: Array.isArray(custom_values) ? custom_values : undefined
            };

            const updated = await assetService.updateAsset(id, sanitized, req.user);
            if (!updated) {
                return res.status(404).json({ error: 'Asset not found or update denied' });
            }
            const activityService = require('../services/activity.service');
            const auditService = require('../services/audit.service');
            await activityService.logActivity(req.user, 'UPDATED_ASSET', id, null, sanitized.zone_id || null, `Updated asset ID ${id}`);
            await auditService.record({
                actor: req.user,
                action: 'UPDATED_ASSET',
                entityType: 'asset',
                entityId: id,
                newState: sanitized
            });
            res.json({ message: 'Asset updated successfully' });
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to update asset' });
        }
    }

    async archiveAsset(req, res) {
        try {
            const id = req.params.id;
            const archived = await assetService.archiveAsset(id, req.user);
            if (!archived) {
                return res.status(404).json({ error: 'Asset not found' });
            }
            const activityService = require('../services/activity.service');
            const auditService = require('../services/audit.service');
            await activityService.logActivity(req.user, 'ARCHIVED_ASSET', id, null, null, `Archived asset ID ${id}`);
            await auditService.record({
                actor: req.user,
                action: 'ARCHIVED_ASSET',
                entityType: 'asset',
                entityId: id
            });
            res.json({ message: 'Asset archived successfully' });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }

    async restoreAsset(req, res) {
        try {
            const id = req.params.id;
            const restored = await assetService.restoreAsset(id, req.user);
            if (!restored) {
                return res.status(404).json({ error: 'Asset not found' });
            }
            const activityService = require('../services/activity.service');
            await activityService.logActivity(req.user, 'RESTORED_ASSET', id, null, null, `Restored asset ID ${id}`);
            res.json({ message: 'Asset restored successfully' });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }
}

module.exports = new AssetController();
