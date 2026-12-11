const { connect } = require('../db/database');
const delegationRepository = require('../repositories/delegation.repository');
const auditService = require('./audit.service');
const { assertZoneInOrg } = require('../utils/tenantScope');

const ALLOWED_RESPONSIBILITIES = Object.freeze([
    'SUPERVISORY_COORDINATION',
    'TASK_DISTRIBUTION',
    'WORK_VERIFICATION',
    'EQUIPMENT_ISSUANCE',
    'MAINTENANCE_REQUESTS',
    'ISSUE_TRIAGE'
]);

const ELIGIBLE_DELEGATE_ROLES = new Set(['OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']);

class DelegationService {
    async listDelegations(actor) {
        const all = await delegationRepository.listByOrganization(actor.organization_id);
        if (actor.role_name === 'ADMIN' || actor.role_name === 'OPERATIONS MANAGER') {
            return all;
        }
        return all.filter((d) => Number(d.delegator_user_id) === Number(actor.id) || Number(d.delegate_user_id) === Number(actor.id));
    }

    async createDelegation(actor, payload = {}) {
        const { delegate_user_id, zone_id = null, responsibilities, starts_at, ends_at, reason } = payload;

        if (!delegate_user_id || !starts_at || !ends_at || !reason || !String(reason).trim()) {
            const err = new Error('delegate_user_id, starts_at, ends_at, and reason are required');
            err.status = 400;
            throw err;
        }

        if (Number(delegate_user_id) === Number(actor.id)) {
            const err = new Error('Cannot delegate responsibilities to yourself');
            err.status = 400;
            throw err;
        }

        const startDate = new Date(starts_at);
        const endDate = new Date(ends_at);
        const now = new Date();
        if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
            const err = new Error('Invalid delegation time window: ends_at must be after starts_at');
            err.status = 400;
            throw err;
        }
        if (endDate <= now) {
            const err = new Error('Delegation end time must be in the future');
            err.status = 400;
            throw err;
        }

        const respList = Array.isArray(responsibilities) && responsibilities.length > 0
            ? responsibilities.map((r) => String(r).trim().toUpperCase())
            : ['SUPERVISORY_COORDINATION', 'TASK_DISTRIBUTION', 'WORK_VERIFICATION', 'EQUIPMENT_ISSUANCE'];

        for (const r of respList) {
            if (!ALLOWED_RESPONSIBILITIES.includes(r)) {
                const err = new Error(`Unsupported delegated responsibility: ${r}`);
                err.status = 400;
                throw err;
            }
        }

        const db = connect();

        // Scope check: Supervisors can only delegate within their own assigned zone (never org-wide)
        if (actor.role_name === 'SITE / CREW SUPERVISOR') {
            if (!zone_id) {
                const err = new Error('Supervisors must specify a specific assigned zone for delegation');
                err.status = 403;
                throw err;
            }
            const assigned = await db.get(
                `SELECT 1 FROM location_responsibilities
                 WHERE organization_id = ? AND zone_id = ? AND user_id = ? AND is_active = ?
                 UNION
                 SELECT 1 FROM employee_zones ez
                 JOIN employees e ON ez.employee_id = e.id
                 WHERE e.user_id = ? AND ez.zone_id = ?`,
                [actor.organization_id, Number(zone_id), actor.id, db.isPostgres ? true : 1, actor.id, Number(zone_id)]
            );
            if (!assigned) {
                const err = new Error('Supervisors can only delegate responsibilities within their assigned locations');
                err.status = 403;
                throw err;
            }
        }

        if (zone_id !== null && zone_id !== undefined && zone_id !== '') {
            await assertZoneInOrg(db, zone_id, actor.organization_id);
        }

        const targetUser = await db.get(
            `SELECT u.id, u.organization_id, u.is_active, r.name as role_name
             FROM users u
             JOIN roles r ON u.role_id = r.id
             WHERE u.id = ? AND u.organization_id = ?`,
            [Number(delegate_user_id), actor.organization_id]
        );
        if (!targetUser || !targetUser.is_active) {
            const err = new Error('Delegate user must be an active member of this organization');
            err.status = 404;
            throw err;
        }
        if (!ELIGIBLE_DELEGATE_ROLES.has(String(targetUser.role_name).toUpperCase())) {
            const err = new Error('Delegation recipient must hold OPERATIONS MANAGER or SITE / CREW SUPERVISOR role (no privilege escalation)');
            err.status = 403;
            throw err;
        }

        const startIso = startDate.toISOString();
        const endIso = endDate.toISOString();
        const overlaps = await delegationRepository.findOverlapping(
            actor.organization_id,
            zone_id ? Number(zone_id) : null,
            startIso,
            endIso
        );
        for (const ov of overlaps) {
            const ovResps = JSON.parse(ov.responsibilities_json || '[]');
            if (respList.some((r) => ovResps.includes(r))) {
                const err = new Error('Conflicting active delegation already exists for this location and responsibility window');
                err.status = 409;
                throw err;
            }
        }

        let delegationId;
        const tx = db.transaction(async () => {
            delegationId = await delegationRepository.create({
                organization_id: actor.organization_id,
                delegator_user_id: actor.id,
                delegate_user_id: Number(delegate_user_id),
                zone_id: zone_id ? Number(zone_id) : null,
                responsibilities_json: JSON.stringify(respList),
                starts_at: startIso,
                ends_at: endIso,
                reason: String(reason).trim().slice(0, 300),
                approved_by_user_id: actor.id
            });

            await auditService.record({
                actor,
                action: 'CREATED_DELEGATION',
                entityType: 'responsibility_delegation',
                entityId: delegationId,
                newState: {
                    delegate_user_id: Number(delegate_user_id),
                    zone_id: zone_id ? Number(zone_id) : null,
                    responsibilities: respList,
                    starts_at: startIso,
                    ends_at: endIso
                },
                reason: String(reason).trim()
            });
        });
        await tx();

        return await delegationRepository.findById(delegationId, actor.organization_id);
    }

    async revokeDelegation(actor, delegationId, reason = 'Revoked') {
        const existing = await delegationRepository.findById(delegationId, actor.organization_id);
        if (!existing) {
            const err = new Error('Delegation not found');
            err.status = 404;
            throw err;
        }
        const canRevoke = actor.role_name === 'ADMIN' ||
            actor.role_name === 'OPERATIONS MANAGER' ||
            Number(existing.delegator_user_id) === Number(actor.id);
        if (!canRevoke) {
            const err = new Error('Forbidden: cannot revoke this delegation');
            err.status = 403;
            throw err;
        }

        const db = connect();
        const tx = db.transaction(async () => {
            await delegationRepository.revoke(delegationId, actor.organization_id, actor.id);
            await auditService.record({
                actor,
                action: 'REVOKED_DELEGATION',
                entityType: 'responsibility_delegation',
                entityId: delegationId,
                previousState: { status: existing.status },
                newState: { status: 'REVOKED' },
                reason
            });
        });
        await tx();
    }

    async hasActiveDelegation(userId, organizationId, zoneId, responsibility) {
        const list = await delegationRepository.findActiveForDelegate(organizationId, userId, new Date().toISOString());
        return list.some((d) => {
            const zoneMatches = d.zone_id === null || Number(d.zone_id) === Number(zoneId);
            if (!zoneMatches) return false;
            try {
                const resps = JSON.parse(d.responsibilities_json || '[]');
                return Array.isArray(resps) && resps.includes(responsibility);
            } catch (_) {
                return false;
            }
        });
    }
}

module.exports = {
    delegationService: new DelegationService(),
    ALLOWED_RESPONSIBILITIES
};
