const auditRepository = require('../repositories/audit.repository');

const SENSITIVE_KEYS = new Set([
    'password',
    'password_hash',
    'passwordHash',
    'token',
    'jwt',
    'secret',
    'cookie_secret',
    'token_version'
]);

function sanitizeSnapshot(value) {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(sanitizeSnapshot);

    const out = {};
    for (const [k, v] of Object.entries(value)) {
        if (SENSITIVE_KEYS.has(k)) continue;
        out[k] = sanitizeSnapshot(v);
    }
    return out;
}

class AuditService {
    /**
     * Record a trusted server-side audit log entry.
     * Actor and organization are always derived from authenticated server context.
     */
    async record({
        organizationId,
        actor = null,
        action,
        entityType,
        entityId = null,
        previousState = null,
        newState = null,
        reason = null,
        correlationId = null
    }) {
        const orgId = actor?.organization_id ?? organizationId;
        if (!orgId || !action || !entityType) {
            throw new Error('Audit record requires organizationId, action, and entityType');
        }

        const prevJson = previousState != null ? JSON.stringify(sanitizeSnapshot(previousState)) : null;
        const newJson = newState != null ? JSON.stringify(sanitizeSnapshot(newState)) : null;

        return await auditRepository.create({
            organization_id: orgId,
            actor_user_id: actor?.id ?? null,
            actor_role: actor?.role_name ?? actor?.role ?? null,
            action: String(action).trim().slice(0, 120),
            entity_type: String(entityType).trim().slice(0, 80),
            entity_id: entityId != null ? String(entityId) : null,
            previous_state: prevJson,
            new_state: newJson,
            reason: reason ? String(reason).trim().slice(0, 500) : null,
            correlation_id: correlationId ? String(correlationId).trim().slice(0, 100) : null
        });
    }

    async listForOrganization(actor, filters = {}) {
        return await auditRepository.findByOrganization(actor.organization_id, filters);
    }
}

module.exports = new AuditService();
