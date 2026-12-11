const categoryRepository = require('../repositories/category.repository');
const auditService = require('./audit.service');

const ALLOWED_FIELD_TYPES = new Set(['TEXT', 'NUMBER', 'DATE', 'BOOLEAN', 'SELECT']);

function normalizeOptions(options) {
    if (!options) return null;
    const arr = Array.isArray(options)
        ? options
        : String(options).split(',').map((s) => s.trim()).filter(Boolean);
    const unique = Array.from(new Set(arr.map((v) => String(v).trim()).filter(Boolean)));
    return unique;
}

class CategoryService {
    async listCategories(organizationId, includeInactive = false) {
        const rows = await categoryRepository.listByOrganization(organizationId, includeInactive);
        return Promise.all(rows.map(async (cat) => {
            const attributes = await categoryRepository.listAttributes(cat.id, includeInactive);
            return {
                ...cat,
                attributes: attributes.map((a) => ({
                    ...a,
                    options: a.options_json ? JSON.parse(a.options_json) : []
                }))
            };
        }));
    }

    async getCategory(id, organizationId) {
        const cat = await categoryRepository.findById(id, organizationId);
        if (!cat) return null;
        const attributes = await categoryRepository.listAttributes(cat.id, true);
        return {
            ...cat,
            attributes: attributes.map((a) => ({
                ...a,
                options: a.options_json ? JSON.parse(a.options_json) : []
            }))
        };
    }

    async createCategory(actor, { name, description = null }) {
        if (!name || typeof name !== 'string' || !name.trim()) {
            const err = new Error('Category name is required');
            err.status = 400;
            throw err;
        }
        const cleanName = name.trim().slice(0, 80);
        try {
            const id = await categoryRepository.create({
                organization_id: actor.organization_id,
                name: cleanName,
                description: description ? String(description).trim().slice(0, 300) : null
            });
            await auditService.record({
                actor,
                action: 'CREATED_ASSET_CATEGORY',
                entityType: 'asset_type',
                entityId: id,
                newState: { name: cleanName, description }
            });
            return await this.getCategory(id, actor.organization_id);
        } catch (err) {
            if (err.message && (err.message.includes('UNIQUE') || err.code === '23505')) {
                const dup = new Error('A category with this name already exists in your organization');
                dup.status = 409;
                throw dup;
            }
            throw err;
        }
    }

    async updateCategory(actor, id, { name, description, is_active }) {
        const existing = await categoryRepository.findById(id, actor.organization_id);
        if (!existing) {
            const err = new Error('Category not found');
            err.status = 404;
            throw err;
        }
        const cleanName = name !== undefined ? String(name).trim().slice(0, 80) : undefined;
        if (cleanName !== undefined && !cleanName) {
            const err = new Error('Category name cannot be empty');
            err.status = 400;
            throw err;
        }
        try {
            await categoryRepository.update(id, actor.organization_id, {
                name: cleanName,
                description: description !== undefined ? (description ? String(description).trim().slice(0, 300) : null) : undefined,
                is_active
            });
            await auditService.record({
                actor,
                action: 'UPDATED_ASSET_CATEGORY',
                entityType: 'asset_type',
                entityId: id,
                previousState: { name: existing.name, is_active: Boolean(existing.is_active) },
                newState: { name: cleanName ?? existing.name, is_active: is_active ?? Boolean(existing.is_active) }
            });
            return await this.getCategory(id, actor.organization_id);
        } catch (err) {
            if (err.message && (err.message.includes('UNIQUE') || err.code === '23505')) {
                const dup = new Error('A category with this name already exists in your organization');
                dup.status = 409;
                throw dup;
            }
            throw err;
        }
    }

    async deleteCategory(actor, id) {
        const existing = await categoryRepository.findById(id, actor.organization_id);
        if (!existing) {
            const err = new Error('Category not found');
            err.status = 404;
            throw err;
        }
        const count = await categoryRepository.countAssets(id, actor.organization_id);
        if (count > 0) {
            const err = new Error(`Cannot delete category containing ${count} asset(s); archive/deactivate the category instead`);
            err.status = 409;
            throw err;
        }
        await categoryRepository.delete(id, actor.organization_id);
        await auditService.record({
            actor,
            action: 'DELETED_ASSET_CATEGORY',
            entityType: 'asset_type',
            entityId: id,
            previousState: { name: existing.name }
        });
    }

    async addAttribute(actor, categoryId, { name, field_type, is_required = false, options = null, display_order = 0 }) {
        const cat = await categoryRepository.findById(categoryId, actor.organization_id);
        if (!cat) {
            const err = new Error('Category not found');
            err.status = 404;
            throw err;
        }
        if (!name || !String(name).trim()) {
            const err = new Error('Attribute name is required');
            err.status = 400;
            throw err;
        }
        const normType = String(field_type || 'TEXT').trim().toUpperCase();
        if (!ALLOWED_FIELD_TYPES.has(normType)) {
            const err = new Error(`Unsupported attribute type: ${normType}. Allowed: TEXT, NUMBER, DATE, BOOLEAN, SELECT`);
            err.status = 400;
            throw err;
        }
        let optionsJson = null;
        if (normType === 'SELECT') {
            const opts = normalizeOptions(options);
            if (!opts || opts.length === 0) {
                const err = new Error('SELECT attribute requires at least one option');
                err.status = 400;
                throw err;
            }
            optionsJson = JSON.stringify(opts);
        }

        const attrId = await categoryRepository.createAttribute({
            asset_type_id: cat.id,
            name: String(name).trim().slice(0, 80),
            field_type: normType,
            is_required: Boolean(is_required),
            options_json: optionsJson,
            display_order
        });

        await auditService.record({
            actor,
            action: 'CREATED_CATEGORY_ATTRIBUTE',
            entityType: 'asset_custom_field',
            entityId: attrId,
            newState: { category_id: cat.id, name: String(name).trim(), field_type: normType, is_required: Boolean(is_required) }
        });

        return await categoryRepository.findAttributeById(attrId, cat.id);
    }

    async updateAttribute(actor, categoryId, attrId, payload = {}) {
        const cat = await categoryRepository.findById(categoryId, actor.organization_id);
        if (!cat) {
            const err = new Error('Category not found');
            err.status = 404;
            throw err;
        }
        const existing = await categoryRepository.findAttributeById(attrId, cat.id);
        if (!existing) {
            const err = new Error('Attribute not found');
            err.status = 404;
            throw err;
        }

        let normType;
        if (payload.field_type !== undefined) {
            normType = String(payload.field_type).trim().toUpperCase();
            if (!ALLOWED_FIELD_TYPES.has(normType)) {
                const err = new Error(`Unsupported attribute type: ${normType}`);
                err.status = 400;
                throw err;
            }
        }

        let optionsJson;
        const effectiveType = normType || existing.field_type;
        if (payload.options !== undefined) {
            if (effectiveType === 'SELECT') {
                const opts = normalizeOptions(payload.options);
                if (!opts || opts.length === 0) {
                    const err = new Error('SELECT attribute requires at least one option');
                    err.status = 400;
                    throw err;
                }
                optionsJson = JSON.stringify(opts);
            } else {
                optionsJson = null;
            }
        }

        await categoryRepository.updateAttribute(attrId, cat.id, {
            name: payload.name !== undefined ? String(payload.name).trim().slice(0, 80) : undefined,
            field_type: normType,
            is_required: payload.is_required,
            options_json: optionsJson,
            is_active: payload.is_active,
            display_order: payload.display_order
        });

        await auditService.record({
            actor,
            action: 'UPDATED_CATEGORY_ATTRIBUTE',
            entityType: 'asset_custom_field',
            entityId: attrId,
            previousState: { name: existing.name, field_type: existing.field_type, is_active: Boolean(existing.is_active) },
            newState: payload
        });

        return await categoryRepository.findAttributeById(attrId, cat.id);
    }

    /**
     * Validate custom attribute values against active category schema on asset create/update.
     * Returns normalized entries with snapshot metadata for historical preservation.
     */
    async validateAttributeValues(categoryId, rawValues = [], { enforceRequired = true } = {}) {
        const attrs = await categoryRepository.listAttributes(categoryId, false);
        const byId = new Map(attrs.map((a) => [Number(a.id), a]));
        const providedMap = new Map();

        if (!Array.isArray(rawValues)) {
            const err = new Error('custom_values must be an array');
            err.status = 400;
            throw err;
        }

        for (const item of rawValues) {
            if (!item || item.field_id == null) continue;
            const field = byId.get(Number(item.field_id));
            if (!field) {
                const err = new Error(`Invalid or inactive custom attribute ID ${item.field_id} for this category`);
                err.status = 400;
                throw err;
            }
            const rawVal = item.value;
            if (rawVal === undefined || rawVal === null || String(rawVal).trim() === '') {
                if (field.is_required) {
                    const err = new Error(`Attribute "${field.name}" is required`);
                    err.status = 400;
                    throw err;
                }
                continue;
            }
            const strVal = String(rawVal).trim();
            if (field.field_type === 'NUMBER') {
                const n = Number(strVal);
                if (!Number.isFinite(n)) {
                    const err = new Error(`Attribute "${field.name}" must be a valid number`);
                    err.status = 400;
                    throw err;
                }
            } else if (field.field_type === 'DATE') {
                const d = new Date(strVal);
                if (Number.isNaN(d.getTime())) {
                    const err = new Error(`Attribute "${field.name}" must be a valid date`);
                    err.status = 400;
                    throw err;
                }
            } else if (field.field_type === 'BOOLEAN') {
                if (!['true', 'false', '1', '0', 'yes', 'no'].includes(strVal.toLowerCase())) {
                    const err = new Error(`Attribute "${field.name}" must be a boolean value`);
                    err.status = 400;
                    throw err;
                }
            } else if (field.field_type === 'SELECT') {
                const opts = field.options_json ? JSON.parse(field.options_json) : [];
                if (!opts.includes(strVal)) {
                    const err = new Error(`Attribute "${field.name}" must be one of: ${opts.join(', ')}`);
                    err.status = 400;
                    throw err;
                }
            }

            providedMap.set(Number(field.id), {
                field_id: Number(field.id),
                value: strVal,
                attribute_name_snapshot: field.name,
                field_type_snapshot: field.field_type
            });
        }

        if (enforceRequired) {
            for (const field of attrs) {
                if ((field.is_required === true || field.is_required === 1) && !providedMap.has(Number(field.id))) {
                    const err = new Error(`Attribute "${field.name}" is required`);
                    err.status = 400;
                    throw err;
                }
            }
        }

        return Array.from(providedMap.values());
    }
}

module.exports = new CategoryService();
