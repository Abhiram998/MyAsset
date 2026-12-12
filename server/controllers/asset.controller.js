const assetService = require('../services/asset.service');
const assetRepository = require('../repositories/asset.repository');
const categoryService = require('../services/category.service');
const { generateQrSvg } = require('../utils/qr');
const {
    validateLifecycleTransition,
    validateConditionTransition,
    normalizeLifecycle,
    normalizeCondition
} = require('../policies/assetState.policy');
const { connect } = require('../db/database');
const {
    assertAssetTypeInOrg,
    assertZoneInOrg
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
                lifecycle_status: req.query.lifecycle_status,
                operational_condition: req.query.operational_condition,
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
            const {
                name,
                description,
                asset_type_id,
                tag_id,
                zone_id,
                condition,
                operational_condition,
                manufacturer,
                model,
                serial_number,
                purchase_date,
                purchase_value,
                notes,
                custom_values
            } = req.body || {};
            if (!name || typeof name !== 'string' || !name.trim() || !asset_type_id) {
                return res.status(400).json({ error: 'Name and asset type are required' });
            }

            const db = connect();
            const orgId = req.user.organization_id;
            await assertAssetTypeInOrg(db, asset_type_id, orgId);
            if (zone_id !== undefined && zone_id !== null && zone_id !== '') {
                await assertZoneInOrg(db, zone_id, orgId);
            }

            const validatedCustomValues = await categoryService.validateAttributeValues(
                Number(asset_type_id),
                custom_values || [],
                { enforceRequired: true }
            );

            const normalizedCondition = operational_condition
                ? normalizeCondition(operational_condition)
                : normalizeCondition(condition || 'SERVICEABLE');

            const assetData = {
                organization_id: orgId,
                asset_type_id: Number(asset_type_id),
                name: name.trim(),
                description: description ? String(description).trim() : null,
                tag_id: (tag_id && String(tag_id).trim()) ? String(tag_id).trim() : ('AST-' + Math.floor(1000 + Math.random() * 9000)),
                zone_id: (zone_id !== undefined && zone_id !== null && zone_id !== '') ? Number(zone_id) : null,
                condition: condition || 'GOOD',
                lifecycle_status: 'ACTIVE',
                operational_condition: normalizedCondition,
                monitoring_status: 'NOT_MONITORED',
                manufacturer: manufacturer ? String(manufacturer).trim() : null,
                model: model ? String(model).trim() : null,
                serial_number: serial_number ? String(serial_number).trim() : null,
                purchase_date: purchase_date ? String(purchase_date).trim() : null,
                purchase_value: (purchase_value !== undefined && purchase_value !== null && purchase_value !== '') ? Number(purchase_value) : null,
                notes: notes ? String(notes).trim() : null,
                custom_values: validatedCustomValues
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
            const {
                name,
                description,
                asset_type_id,
                tag_id,
                zone_id,
                manufacturer,
                model,
                serial_number,
                purchase_date,
                purchase_value,
                notes,
                custom_values
            } = req.body || {};
            const db = connect();
            const orgId = req.user.organization_id;

            const existing = await assetService.getAssetById(id, req.user);
            if (!existing) {
                return res.status(404).json({ error: 'Asset not found or update denied' });
            }

            if (asset_type_id !== undefined && asset_type_id !== null) {
                await assertAssetTypeInOrg(db, asset_type_id, orgId);
            }
            if (zone_id !== undefined && zone_id !== null && zone_id !== '') {
                await assertZoneInOrg(db, zone_id, orgId);
            }

            let validatedCustomValues;
            if (custom_values !== undefined) {
                const targetTypeId = asset_type_id !== undefined ? Number(asset_type_id) : existing.asset_type_id;
                validatedCustomValues = await categoryService.validateAttributeValues(
                    targetTypeId,
                    custom_values,
                    { enforceRequired: false }
                );
            }

            const sanitized = {
                name: name !== undefined ? String(name).trim() : undefined,
                description: description !== undefined ? (description ? String(description).trim() : null) : undefined,
                asset_type_id: asset_type_id !== undefined ? Number(asset_type_id) : undefined,
                tag_id: tag_id !== undefined ? String(tag_id).trim() : undefined,
                zone_id: zone_id === '' ? null : (zone_id !== undefined && zone_id !== null ? Number(zone_id) : zone_id),
                manufacturer: manufacturer !== undefined ? (manufacturer ? String(manufacturer).trim() : null) : undefined,
                model: model !== undefined ? (model ? String(model).trim() : null) : undefined,
                serial_number: serial_number !== undefined ? (serial_number ? String(serial_number).trim() : null) : undefined,
                purchase_date: purchase_date !== undefined ? (purchase_date ? String(purchase_date).trim() : null) : undefined,
                purchase_value: purchase_value !== undefined ? (purchase_value === '' || purchase_value === null ? null : Number(purchase_value)) : undefined,
                notes,
                custom_values: validatedCustomValues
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

    async transitionLifecycle(req, res) {
        try {
            const id = Number(req.params.id);
            const { lifecycle_status, reason } = req.body || {};
            if (!lifecycle_status) {
                return res.status(400).json({ error: 'lifecycle_status is required' });
            }

            const asset = await assetService.getAssetById(id, req.user);
            if (!asset) {
                return res.status(404).json({ error: 'Asset not found or access denied' });
            }

            const db = connect();
            const activeAssignment = await db.prepare(
                'SELECT id FROM assignments WHERE asset_id = ? AND returned_at IS NULL LIMIT 1'
            ).get(id);
            const nowIso = new Date().toISOString();
            const activeReservation = await db.prepare(
                `SELECT id FROM asset_reservations
                 WHERE asset_id = ? AND organization_id = ? AND status IN ('ACTIVE', 'PENDING') AND ends_at > ? LIMIT 1`
            ).get(id, req.user.organization_id, nowIso);

            const currentLifecycle = normalizeLifecycle(asset.lifecycle_status || (asset.status === 'ARCHIVED' ? 'RETIRED' : 'ACTIVE')) || 'ACTIVE';
            const validation = validateLifecycleTransition(currentLifecycle, lifecycle_status, {
                hasActiveAssignment: Boolean(activeAssignment),
                hasActiveReservation: Boolean(activeReservation),
                reason
            });
            if (!validation.valid) {
                return res.status(validation.status || 400).json({ error: validation.error });
            }

            const nextState = String(lifecycle_status).toUpperCase();
            if (nextState === 'ACTIVE') {
                await db.prepare(`
                    UPDATE assets
                    SET lifecycle_status = 'ACTIVE',
                        status = CASE WHEN status = 'ARCHIVED' THEN 'AVAILABLE' ELSE status END,
                        archived_at = NULL,
                        updated_at = CURRENT_TIMESTAMP
                    WHERE id = ? AND organization_id = ?
                `).run(id, req.user.organization_id);
            } else {
                await db.prepare(`
                    UPDATE assets
                    SET lifecycle_status = ?,
                        status = 'ARCHIVED',
                        archived_at = CURRENT_TIMESTAMP,
                        updated_at = CURRENT_TIMESTAMP
                    WHERE id = ? AND organization_id = ?
                `).run(nextState, id, req.user.organization_id);
            }

            const activityService = require('../services/activity.service');
            const auditService = require('../services/audit.service');
            await activityService.logActivity(req.user, 'LIFECYCLE_CHANGED', id, null, asset.zone_id, `Lifecycle changed from ${currentLifecycle} to ${nextState}: ${String(reason).trim()}`);
            await auditService.record({
                actor: req.user,
                action: 'ASSET_LIFECYCLE_CHANGED',
                entityType: 'asset',
                entityId: id,
                previousState: { lifecycle_status: currentLifecycle },
                newState: { lifecycle_status: nextState, reason: String(reason).trim() }
            });

            res.json({ id, lifecycle_status: nextState, message: `Asset lifecycle updated to ${nextState}` });
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to update asset lifecycle' });
        }
    }

    async updateCondition(req, res) {
        try {
            const id = Number(req.params.id);
            const { operational_condition, reason } = req.body || {};
            if (!operational_condition) {
                return res.status(400).json({ error: 'operational_condition is required' });
            }

            const asset = await assetService.getAssetById(id, req.user);
            if (!asset) {
                return res.status(404).json({ error: 'Asset not found or access denied' });
            }

            const currentCondition = normalizeCondition(asset.operational_condition || asset.condition) || 'SERVICEABLE';
            const validation = validateConditionTransition(currentCondition, operational_condition, req.user.role_name);
            if (!validation.valid) {
                return res.status(validation.status || 400).json({ error: validation.error });
            }

            const nextCondition = String(operational_condition).toUpperCase();
            if (asset.safety_clearance_required && nextCondition === 'SERVICEABLE') {
                return res.status(409).json({
                    error: 'Formal maintenance safety inspection and clearance is required before returning this asset to SERVICEABLE'
                });
            }
            if (currentCondition === 'UNSAFE' && nextCondition === 'SERVICEABLE' && !String(reason || '').trim()) {
                return res.status(400).json({ error: 'A documented clearance reason is required to return UNSAFE equipment to SERVICEABLE' });
            }
            const db = connect();
            const nextStatusClause = nextCondition === 'SERVICEABLE'
                ? `CASE WHEN status = 'IN_MAINTENANCE' THEN 'AVAILABLE' ELSE status END`
                : `CASE WHEN status = 'AVAILABLE' THEN 'IN_MAINTENANCE' ELSE status END`;

            await db.prepare(`
                UPDATE assets
                SET operational_condition = ?,
                    status = ${nextStatusClause},
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND organization_id = ?
            `).run(nextCondition, id, req.user.organization_id);

            const activityService = require('../services/activity.service');
            const auditService = require('../services/audit.service');
            const detail = reason ? `${currentCondition} -> ${nextCondition}: ${String(reason).trim()}` : `${currentCondition} -> ${nextCondition}`;
            await activityService.logActivity(req.user, 'CONDITION_CHANGED', id, null, asset.zone_id, `Condition changed (${detail})`);
            await auditService.record({
                actor: req.user,
                action: 'ASSET_CONDITION_CHANGED',
                entityType: 'asset',
                entityId: id,
                previousState: { operational_condition: currentCondition },
                newState: { operational_condition: nextCondition, reason: reason ? String(reason).trim() : null }
            });

            res.json({ id, operational_condition: nextCondition, message: `Asset condition updated to ${nextCondition}` });
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to update asset condition' });
        }
    }

    async getQrCode(req, res) {
        try {
            const id = Number(req.params.id);
            const asset = await assetService.getAssetById(id, req.user);
            if (!asset) {
                return res.status(404).json({ error: 'Asset not found or access denied' });
            }
            if (!asset.qr_token) {
                return res.status(404).json({ error: 'Asset QR token is unavailable' });
            }
            const qrUrl = `/pages/asset-details.html?qr=${asset.qr_token}`;
            const svg = generateQrSvg(qrUrl, 5, 4);
            res.json({
                asset_id: asset.id,
                tag_id: asset.tag_id,
                name: asset.name,
                qr_token: asset.qr_token,
                qr_url: qrUrl,
                svg
            });
        } catch (error) {
            res.status(500).json({ error: error.message || 'Failed to generate QR code' });
        }
    }

    async lookupByQr(req, res) {
        try {
            const token = String(req.params.token || '').trim();
            if (!token) {
                return res.status(400).json({ error: 'QR token is required' });
            }
            const asset = await assetRepository.findByQrToken(token, req.user);
            if (!asset) {
                return res.status(404).json({ error: 'Asset not found or access denied' });
            }
            res.json(asset);
        } catch (error) {
            res.status(500).json({ error: error.message || 'Failed to resolve QR token' });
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
