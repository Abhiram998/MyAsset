const { connect } = require('../db/database');
const teamRepository = require('../repositories/team.repository');
const responsibilityService = require('./responsibility.service');
const auditService = require('./audit.service');
const { assertZoneInOrg, assertEmployeeInOrg } = require('../utils/tenantScope');

class TeamService {
    async listTeams(user) {
        const teams = await teamRepository.listByOrg(user.organization_id);
        if (user.role_name === 'ADMIN' || user.role_name === 'OPERATIONS MANAGER') {
            return teams;
        }
        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(user);
            return teams.filter(t => t.zone_id && zones.includes(Number(t.zone_id)));
        }
        return teams.filter(t => (t.members || []).some(m => Number(m.employee_id) === Number(user.employee_id)));
    }

    async createTeam(actor, { name, description = null, zone_id = null } = {}) {
        if (!name || !String(name).trim()) {
            const err = new Error('Team name is required');
            err.status = 400;
            throw err;
        }
        const db = connect();
        if (zone_id !== null && zone_id !== undefined && zone_id !== '') {
            await assertZoneInOrg(db, zone_id, actor.organization_id);
        }
        try {
            const id = await teamRepository.create({
                organization_id: actor.organization_id,
                name: String(name).trim().slice(0, 100),
                description: description ? String(description).trim().slice(0, 300) : null,
                zone_id: zone_id ? Number(zone_id) : null,
                created_by_user_id: actor.id
            });
            await auditService.record({
                actor,
                action: 'CREATED_TEAM',
                entityType: 'team',
                entityId: id,
                newState: { name: String(name).trim(), zone_id: zone_id ? Number(zone_id) : null }
            });
            return await teamRepository.findById(id, actor.organization_id);
        } catch (err) {
            if (err.message && (err.message.includes('UNIQUE') || err.code === '23505')) {
                const dup = new Error('A team with this name already exists in your organization');
                dup.status = 409;
                throw dup;
            }
            throw err;
        }
    }

    async updateTeam(actor, id, { name, description, zone_id, is_active } = {}) {
        const existing = await teamRepository.findById(id, actor.organization_id);
        if (!existing) {
            const err = new Error('Team not found');
            err.status = 404;
            throw err;
        }
        const db = connect();
        if (zone_id !== undefined && zone_id !== null && zone_id !== '') {
            await assertZoneInOrg(db, zone_id, actor.organization_id);
        }
        try {
            await teamRepository.update(id, actor.organization_id, {
                name: name !== undefined ? String(name).trim().slice(0, 100) : undefined,
                description: description !== undefined ? (description ? String(description).trim().slice(0, 300) : null) : undefined,
                zone_id: zone_id === '' ? null : (zone_id !== undefined ? (zone_id === null ? null : Number(zone_id)) : undefined),
                is_active
            });
            await auditService.record({
                actor,
                action: 'UPDATED_TEAM',
                entityType: 'team',
                entityId: id,
                previousState: { name: existing.name, zone_id: existing.zone_id },
                newState: { name: name ?? existing.name, zone_id: zone_id ?? existing.zone_id, is_active }
            });
            return await teamRepository.findById(id, actor.organization_id);
        } catch (err) {
            if (err.message && (err.message.includes('UNIQUE') || err.code === '23505')) {
                const dup = new Error('A team with this name already exists in your organization');
                dup.status = 409;
                throw dup;
            }
            throw err;
        }
    }

    async addMember(actor, teamId, { employee_id, is_lead = false } = {}) {
        const team = await teamRepository.findById(teamId, actor.organization_id);
        if (!team) {
            const err = new Error('Team not found');
            err.status = 404;
            throw err;
        }
        if (actor.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(actor);
            if (!team.zone_id || !zones.includes(Number(team.zone_id))) {
                const err = new Error('Supervisors can only manage teams in their assigned or delegated zones');
                err.status = 403;
                throw err;
            }
        }
        if (!employee_id) {
            const err = new Error('employee_id is required');
            err.status = 400;
            throw err;
        }
        const db = connect();
        await assertEmployeeInOrg(db, employee_id, actor.organization_id);

        const membershipId = await teamRepository.upsertMembership(actor.organization_id, teamId, employee_id, is_lead);
        await auditService.record({
            actor,
            action: 'ADDED_TEAM_MEMBER',
            entityType: 'team',
            entityId: Number(teamId),
            newState: { employee_id: Number(employee_id), is_lead: Boolean(is_lead) }
        });
        return { id: membershipId, team: await teamRepository.findById(teamId, actor.organization_id) };
    }

    async removeMember(actor, teamId, employeeId) {
        const team = await teamRepository.findById(teamId, actor.organization_id);
        if (!team) {
            const err = new Error('Team not found');
            err.status = 404;
            throw err;
        }
        if (actor.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(actor);
            if (!team.zone_id || !zones.includes(Number(team.zone_id))) {
                const err = new Error('Supervisors can only manage teams in their assigned or delegated zones');
                err.status = 403;
                throw err;
            }
        }
        const removed = await teamRepository.deactivateMembership(actor.organization_id, teamId, employeeId);
        if (!removed) {
            const err = new Error('Active team membership not found');
            err.status = 404;
            throw err;
        }
        await auditService.record({
            actor,
            action: 'REMOVED_TEAM_MEMBER',
            entityType: 'team',
            entityId: Number(teamId),
            previousState: { employee_id: Number(employeeId) }
        });
    }
}

module.exports = new TeamService();
