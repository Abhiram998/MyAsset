const configRepository = require('../repositories/config.repository');
const auditService = require('./audit.service');
const {
    MODULE_DEFINITIONS,
    DEFAULT_MODULES,
    DEFAULT_POLICIES,
    DEFAULT_ROLE_LABELS,
    INDUSTRY_PRESETS
} = require('../config/organizationPresets');

const ALLOWED_ATTENDANCE_MODES = new Set(['manual', 'gps_verified', 'supervisor_confirmed', 'shift_based']);

function safeParseJson(raw, fallback) {
    if (!raw) return fallback;
    try { return JSON.parse(raw); } catch (_) { return fallback; }
}

function validateModules(modulesInput) {
    if (!modulesInput || typeof modulesInput !== 'object' || Array.isArray(modulesInput)) {
        return { valid: false, error: 'modules must be an object' };
    }
    const merged = { ...DEFAULT_MODULES, ...modulesInput };

    for (const key of Object.keys(merged)) {
        if (!MODULE_DEFINITIONS[key]) {
            return { valid: false, error: `Unknown module: ${key}` };
        }
        if (typeof merged[key] !== 'boolean') {
            return { valid: false, error: `Module flag "${key}" must be a boolean` };
        }
    }

    if (!merged.assets) {
        return { valid: false, error: 'Foundational "assets" module cannot be disabled' };
    }

    for (const [key, def] of Object.entries(MODULE_DEFINITIONS)) {
        if (merged[key]) {
            for (const dep of def.dependsOn) {
                if (!merged[dep]) {
                    return { valid: false, error: `Module "${key}" requires "${dep}" to be enabled` };
                }
            }
        }
    }

    return { valid: true, modules: merged };
}

function validatePolicies(policiesInput) {
    if (!policiesInput || typeof policiesInput !== 'object' || Array.isArray(policiesInput)) {
        return { valid: false, error: 'policies must be an object' };
    }
    const merged = {
        attendance: { ...DEFAULT_POLICIES.attendance, ...(policiesInput.attendance || {}) },
        work_verification: { ...DEFAULT_POLICIES.work_verification, ...(policiesInput.work_verification || {}) },
        maintenance: { ...DEFAULT_POLICIES.maintenance, ...(policiesInput.maintenance || {}) },
        asset_security: { ...DEFAULT_POLICIES.asset_security, ...(policiesInput.asset_security || {}) }
    };

    if (!ALLOWED_ATTENDANCE_MODES.has(merged.attendance.mode)) {
        return { valid: false, error: `Invalid attendance mode: ${merged.attendance.mode}` };
    }
    if (merged.attendance.gps_radius_meters !== undefined && (typeof merged.attendance.gps_radius_meters !== 'number' || merged.attendance.gps_radius_meters < 10)) {
        return { valid: false, error: 'gps_radius_meters must be a number >= 10' };
    }
    if (merged.attendance.gps_accuracy_tolerance_meters !== undefined && (typeof merged.attendance.gps_accuracy_tolerance_meters !== 'number' || merged.attendance.gps_accuracy_tolerance_meters < 10)) {
        return { valid: false, error: 'gps_accuracy_tolerance_meters must be a number >= 10' };
    }
    if (merged.work_verification.allow_self_approval === true) {
        return { valid: false, error: 'Self-approval of completed work cannot be enabled' };
    }
    if (typeof merged.asset_security.signal_loss_grace_seconds !== 'number' || merged.asset_security.signal_loss_grace_seconds < 10) {
        return { valid: false, error: 'signal_loss_grace_seconds must be a number >= 10' };
    }

    return { valid: true, policies: merged };
}

class ConfigService {
    async getOrganizationConfig(organizationId) {
        let row = await configRepository.findConfigByOrg(organizationId);
        if (!row) {
            const preset = INDUSTRY_PRESETS.general;
            row = await configRepository.upsertConfig(organizationId, {
                industry_preset: preset.id,
                terminology_json: JSON.stringify(preset.terminology),
                modules_json: JSON.stringify(DEFAULT_MODULES),
                policies_json: JSON.stringify(DEFAULT_POLICIES),
                role_labels_json: JSON.stringify(DEFAULT_ROLE_LABELS)
            });
        }
        const [locationTypes, workTypes] = await Promise.all([
            configRepository.listLocationTypes(organizationId),
            configRepository.listWorkTypes(organizationId)
        ]);
        const storedLabels = safeParseJson(row.role_labels_json, {});
        return {
            organization_id: row.organization_id,
            industry_preset: row.industry_preset,
            terminology: safeParseJson(row.terminology_json, INDUSTRY_PRESETS.general.terminology),
            modules: safeParseJson(row.modules_json, DEFAULT_MODULES),
            policies: safeParseJson(row.policies_json, DEFAULT_POLICIES),
            role_labels: { ...DEFAULT_ROLE_LABELS, ...storedLabels },
            location_types: locationTypes,
            work_types: workTypes,
            updated_at: row.updated_at
        };
    }

    async updateOrganizationConfig(actor, payload = {}) {
        const current = await this.getOrganizationConfig(actor.organization_id);

        const nextPreset = payload.industry_preset !== undefined ? payload.industry_preset : current.industry_preset;
        if (!INDUSTRY_PRESETS[nextPreset]) {
            const err = new Error(`Unsupported industry preset: ${nextPreset}`);
            err.status = 400;
            throw err;
        }

        let nextTerminology = current.terminology;
        if (payload.terminology !== undefined) {
            if (!payload.terminology || typeof payload.terminology !== 'object' || Array.isArray(payload.terminology)) {
                const err = new Error('terminology must be an object');
                err.status = 400;
                throw err;
            }
            nextTerminology = { ...current.terminology };
            for (const [k, v] of Object.entries(payload.terminology)) {
                if (typeof v === 'string' && v.trim()) {
                    nextTerminology[k] = v.trim().slice(0, 60);
                }
            }
        }

        const modCheck = validateModules(payload.modules !== undefined ? payload.modules : current.modules);
        if (!modCheck.valid) {
            const err = new Error(modCheck.error);
            err.status = 400;
            throw err;
        }

        const polCheck = validatePolicies(payload.policies !== undefined ? payload.policies : current.policies);
        if (!polCheck.valid) {
            const err = new Error(polCheck.error);
            err.status = 400;
            throw err;
        }

        await configRepository.upsertConfig(actor.organization_id, {
            industry_preset: nextPreset,
            terminology_json: JSON.stringify(nextTerminology),
            modules_json: JSON.stringify(modCheck.modules),
            policies_json: JSON.stringify(polCheck.policies)
        });

        await auditService.record({
            actor,
            action: 'UPDATED_ORG_CONFIG',
            entityType: 'organization_config',
            entityId: actor.organization_id,
            previousState: {
                industry_preset: current.industry_preset,
                modules: current.modules
            },
            newState: {
                industry_preset: nextPreset,
                modules: modCheck.modules
            }
        });

        return await this.getOrganizationConfig(actor.organization_id);
    }

    async applyPresetDefaults(actor, presetId) {
        const preset = INDUSTRY_PRESETS[presetId];
        if (!preset) {
            const err = new Error(`Unsupported industry preset: ${presetId}`);
            err.status = 400;
            throw err;
        }
        const updated = await this.updateOrganizationConfig(actor, {
            industry_preset: preset.id,
            terminology: preset.terminology
        });
        for (const locType of preset.suggested_location_types) {
            try { await configRepository.createLocationType(actor.organization_id, locType, 'Preset default'); } catch (_) {}
        }
        for (const workType of preset.suggested_work_types) {
            try { await configRepository.createWorkType(actor.organization_id, workType, 'Preset default'); } catch (_) {}
        }
        return await this.getOrganizationConfig(actor.organization_id);
    }

    async updateRoleLabels(actor, labelsInput = {}) {
        if (!labelsInput || typeof labelsInput !== 'object' || Array.isArray(labelsInput)) {
            const err = new Error('role_labels must be an object');
            err.status = 400;
            throw err;
        }
        const current = await this.getOrganizationConfig(actor.organization_id);
        const nextLabels = { ...current.role_labels };

        for (const [roleKey, rawVal] of Object.entries(labelsInput)) {
            if (!Object.prototype.hasOwnProperty.call(DEFAULT_ROLE_LABELS, roleKey)) {
                const err = new Error(`Invalid system role identifier: ${roleKey}`);
                err.status = 400;
                throw err;
            }
            if (typeof rawVal !== 'string') {
                const err = new Error(`Display name for ${roleKey} must be a string`);
                err.status = 400;
                throw err;
            }
            const clean = rawVal.trim();
            if (clean.length < 2 || clean.length > 40) {
                const err = new Error(`Display name for ${roleKey} must be 2 to 40 characters`);
                err.status = 400;
                throw err;
            }
            if (/[<>]/.test(clean)) {
                const err = new Error('Role display names cannot contain HTML angle brackets');
                err.status = 400;
                throw err;
            }
            nextLabels[roleKey] = clean;
        }

        const normalizedSet = new Set(Object.values(nextLabels).map((v) => v.toLowerCase()));
        if (normalizedSet.size !== Object.keys(DEFAULT_ROLE_LABELS).length) {
            const err = new Error('Role display names must be unique across all five roles');
            err.status = 400;
            throw err;
        }

        const row = await configRepository.findConfigByOrg(actor.organization_id);
        await configRepository.upsertConfig(actor.organization_id, {
            industry_preset: row.industry_preset,
            terminology_json: row.terminology_json,
            modules_json: row.modules_json,
            policies_json: row.policies_json,
            role_labels_json: JSON.stringify(nextLabels)
        });

        await auditService.record({
            actor,
            action: 'UPDATED_ROLE_LABELS',
            entityType: 'organization_config',
            entityId: actor.organization_id,
            previousState: current.role_labels,
            newState: nextLabels
        });

        return await this.getOrganizationConfig(actor.organization_id);
    }

    async resetRoleLabels(actor) {
        return await this.updateRoleLabels(actor, { ...DEFAULT_ROLE_LABELS });
    }
}

module.exports = new ConfigService();
