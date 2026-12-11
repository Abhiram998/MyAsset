const { connect } = require('../db/database');
const responsibilityRepository = require('../repositories/responsibility.repository');
const delegationRepository = require('../repositories/delegation.repository');
const auditService = require('./audit.service');
const { assertZoneInOrg } = require('../utils/tenantScope');

class ResponsibilityService {
    async listResponsibilities(organizationId, zoneId = null) {
        return await responsibilityRepository.listByOrganization(organizationId, zoneId);
    }

    async assignResponsibility(actor, { zone_id, user_id, responsibility_role, reason = null }) {
        if (!zone_id || !user_id || !['SUPERVISOR', 'OPERATIONS_MANAGER'].includes(responsibility_role)) {
            const err = new Error('Valid zone_id, user_id, and responsibility_role (SUPERVISOR or OPERATIONS_MANAGER) are required');
            err.status = 400;
            throw err;
        }

        const db = connect();
        await assertZoneInOrg(db, zone_id, actor.organization_id);

        const activeVal = db.isPostgres ? true : 1;
        const targetUser = await db.get(
            `SELECT u.id, u.organization_id, u.is_active, r.name as role_name, e.id as employee_id
             FROM users u
             JOIN roles r ON u.role_id = r.id
             LEFT JOIN employees e ON u.id = e.user_id
             WHERE u.id = ? AND u.organization_id = ?`,
            [Number(user_id), actor.organization_id]
        );

        if (!targetUser || !targetUser.is_active) {
            const err = new Error('Target user must be an active member of this organization');
            err.status = 404;
            throw err;
        }

        const expectedRole = responsibility_role === 'SUPERVISOR' ? 'SITE / CREW SUPERVISOR' : 'OPERATIONS MANAGER';
        if (String(targetUser.role_name).toUpperCase() !== expectedRole) {
            const err = new Error(`Assigned user must hold the ${expectedRole} role`);
            err.status = 400;
            throw err;
        }

        let createdId;
        const tx = db.transaction(async () => {
            await responsibilityRepository.deactivateZoneRole(actor.organization_id, Number(zone_id), responsibility_role);
            createdId = await responsibilityRepository.create({
                organization_id: actor.organization_id,
                zone_id: Number(zone_id),
                user_id: Number(user_id),
                responsibility_role,
                is_primary: true,
                assigned_by_user_id: actor.id,
                reason: reason ? String(reason).trim().slice(0, 300) : null
            });

            if (targetUser.employee_id) {
                const existingEz = await db.get(
                    'SELECT 1 FROM employee_zones WHERE employee_id = ? AND zone_id = ?',
                    [targetUser.employee_id, Number(zone_id)]
                );
                if (!existingEz) {
                    await db.run(
                        'INSERT INTO employee_zones (employee_id, zone_id) VALUES (?, ?)',
                        [targetUser.employee_id, Number(zone_id)]
                    );
                }
            }

            await auditService.record({
                actor,
                action: 'ASSIGNED_LOCATION_RESPONSIBILITY',
                entityType: 'location_responsibility',
                entityId: createdId,
                newState: { zone_id: Number(zone_id), user_id: Number(user_id), responsibility_role },
                reason
            });
        });
        await tx();

        return createdId;
    }

    async removeResponsibility(actor, { zone_id, responsibility_role = 'SUPERVISOR', reason = null }) {
        if (!zone_id || !['SUPERVISOR', 'OPERATIONS_MANAGER'].includes(responsibility_role)) {
            const err = new Error('Valid zone_id and responsibility_role are required');
            err.status = 400;
            throw err;
        }

        const db = connect();
        await assertZoneInOrg(db, zone_id, actor.organization_id);

        const tx = db.transaction(async () => {
            await responsibilityRepository.deactivateZoneRole(actor.organization_id, Number(zone_id), responsibility_role);
            if (responsibility_role === 'SUPERVISOR') {
                await db.run(
                    `DELETE FROM employee_zones
                     WHERE zone_id = ? AND employee_id IN (
                         SELECT e.id FROM employees e
                         JOIN users u ON e.user_id = u.id
                         JOIN roles r ON u.role_id = r.id
                         WHERE u.organization_id = ? AND UPPER(r.name) = 'SITE / CREW SUPERVISOR'
                     )`,
                    [Number(zone_id), actor.organization_id]
                );
            }
            await auditService.record({
                actor,
                action: 'REMOVED_LOCATION_RESPONSIBILITY',
                entityType: 'location_responsibility',
                entityId: `${zone_id}:${responsibility_role}`,
                newState: { zone_id: Number(zone_id), responsibility_role, active: false },
                reason
            });
        });
        await tx();
    }

    async handleUserLifecycleChange(organizationId, userId, reason = 'Role or account status changed') {
        await responsibilityRepository.deactivateByUser(organizationId, userId, reason);
        await delegationRepository.revokeByUser(organizationId, userId, userId, reason);
    }

    /**
     * Deterministic responsibility resolution for a location/zone and operation.
     * Priority: Active Delegation -> Assigned Supervisor (Scenario A) -> Operations Manager Fallback (Scenario B) -> Unresolved (Flag Admin).
     */
    async resolveResponsibleUser({ organizationId, zoneId = null, operationType = 'SUPERVISORY_COORDINATION', now = new Date() }) {
        if (zoneId) {
            const delegation = await delegationRepository.findActiveForZoneAndOperation(
                organizationId,
                Number(zoneId),
                operationType,
                now.toISOString()
            );
            if (delegation) {
                return {
                    resolved: true,
                    source: 'DELEGATION',
                    user: {
                        user_id: delegation.delegate_user_id,
                        email: delegation.delegate_email,
                        role_name: delegation.delegate_role_name,
                        employee_id: delegation.delegate_employee_id,
                        first_name: delegation.delegate_first_name,
                        last_name: delegation.delegate_last_name
                    },
                    delegation_id: delegation.id
                };
            }

            const assignedSup = await responsibilityRepository.findActiveAssignedUser(
                organizationId,
                Number(zoneId),
                'SUPERVISOR',
                'SITE / CREW SUPERVISOR'
            );
            if (assignedSup) {
                return { resolved: true, source: 'ASSIGNED_SUPERVISOR', user: assignedSup };
            }

            const legacySup = await responsibilityRepository.findZoneSupervisorViaEmployeeZones(organizationId, Number(zoneId));
            if (legacySup) {
                return { resolved: true, source: 'ASSIGNED_SUPERVISOR', user: legacySup };
            }

            const pinnedOps = await responsibilityRepository.findActiveAssignedUser(
                organizationId,
                Number(zoneId),
                'OPERATIONS_MANAGER',
                'OPERATIONS MANAGER'
            );
            if (pinnedOps) {
                return { resolved: true, source: 'ASSIGNED_OPERATIONS_MANAGER', user: pinnedOps };
            }
        }

        const opsManagers = await responsibilityRepository.listActiveOperationsManagers(organizationId);
        if (opsManagers.length === 1) {
            return { resolved: true, source: 'OPS_MANAGER_FALLBACK', user: opsManagers[0] };
        }
        if (opsManagers.length > 1) {
            return {
                resolved: false,
                source: 'UNRESOLVED',
                reason: 'RESPONSIBILITY_ASSIGNMENT_REQUIRED',
                alertAdmin: true,
                eligible_ops_manager_count: opsManagers.length,
                user: null
            };
        }

        return {
            resolved: false,
            source: 'UNRESOLVED',
            reason: 'NO_ELIGIBLE_OPERATIONS_MANAGER',
            alertAdmin: true,
            eligible_ops_manager_count: 0,
            user: null
        };
    }

    async getEffectiveZonesForUser(user) {
        const db = connect();
        const zoneIds = new Set();

        if (user.employee_id) {
            const ezRows = await db.all('SELECT zone_id FROM employee_zones WHERE employee_id = ?', [user.employee_id]);
            ezRows.forEach((r) => zoneIds.add(Number(r.zone_id)));
        }

        const activeVal = db.isPostgres ? true : 1;
        const lrRows = await db.all(
            'SELECT zone_id FROM location_responsibilities WHERE organization_id = ? AND user_id = ? AND is_active = ?',
            [user.organization_id, user.id, activeVal]
        );
        lrRows.forEach((r) => zoneIds.add(Number(r.zone_id)));

        const delegations = await delegationRepository.findActiveForDelegate(user.organization_id, user.id, new Date().toISOString());
        for (const d of delegations) {
            if (d.zone_id) {
                zoneIds.add(Number(d.zone_id));
            }
        }

        return Array.from(zoneIds);
    }
}

module.exports = new ResponsibilityService();
