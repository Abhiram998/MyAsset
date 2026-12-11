const { connect } = require('../db/database');
const reservationRepository = require('../repositories/reservation.repository');
const responsibilityService = require('./responsibility.service');
const auditService = require('./audit.service');
const { assertAssetInOrg, assertZoneInOrg } = require('../utils/tenantScope');
const { canAllocateAsset } = require('../policies/assetState.policy');

class ReservationService {
    async listReservations(user, filters = {}) {
        await reservationRepository.expirePast(user.organization_id, new Date().toISOString());
        const rows = await reservationRepository.listByOrganization(user, filters);
        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const effectiveZones = await responsibilityService.getEffectiveZonesForUser(user);
            return rows.filter((r) => {
                const zId = r.zone_id || r.asset_zone_id;
                return (zId && effectiveZones.includes(Number(zId))) || Number(r.requested_by_user_id) === Number(user.id);
            });
        }
        return rows;
    }

    async createReservation(actor, payload = {}) {
        const { asset_id, zone_id = null, work_reference = null, starts_at, ends_at, notes = null } = payload;
        if (!asset_id || !starts_at || !ends_at) {
            const err = new Error('asset_id, starts_at, and ends_at are required');
            err.status = 400;
            throw err;
        }

        const startDate = new Date(starts_at);
        const endDate = new Date(ends_at);
        const now = new Date();
        if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate <= startDate) {
            const err = new Error('Invalid reservation window: ends_at must be after starts_at');
            err.status = 400;
            throw err;
        }
        if (endDate <= now) {
            const err = new Error('Reservation end time must be in the future');
            err.status = 400;
            throw err;
        }

        const startIso = startDate.toISOString();
        const endIso = endDate.toISOString();
        const nowIso = now.toISOString();
        const db = connect();

        const asset = await assertAssetInOrg(db, asset_id, actor.organization_id);
        if (zone_id !== null && zone_id !== undefined && zone_id !== '') {
            await assertZoneInOrg(db, zone_id, actor.organization_id);
        }

        if (actor.role_name === 'SITE / CREW SUPERVISOR') {
            const effectiveZones = await responsibilityService.getEffectiveZonesForUser(actor);
            const targetZoneId = zone_id ? Number(zone_id) : asset.zone_id;
            if (!targetZoneId || !effectiveZones.includes(Number(targetZoneId))) {
                const err = new Error('Supervisors can only reserve assets within their assigned or delegated locations');
                err.status = 403;
                throw err;
            }
        }

        const allocCheck = canAllocateAsset(asset);
        if (!allocCheck.allowed) {
            const err = new Error(allocCheck.reason);
            err.status = 409;
            throw err;
        }

        const resolved = await responsibilityService.resolveResponsibleUser({
            organizationId: actor.organization_id,
            zoneId: zone_id ? Number(zone_id) : asset.zone_id,
            operationType: 'EQUIPMENT_ISSUANCE'
        });

        let reservationId;
        const tx = db.transaction(async () => {
            const freshSql = db.isPostgres
                ? 'SELECT * FROM assets WHERE id = ? AND organization_id = ? FOR UPDATE'
                : 'SELECT * FROM assets WHERE id = ? AND organization_id = ?';
            const freshAsset = await db.get(freshSql, [asset.id, actor.organization_id]);
            const freshAlloc = canAllocateAsset(freshAsset);
            if (!freshAlloc.allowed) {
                const err = new Error(freshAlloc.reason);
                err.status = 409;
                throw err;
            }

            await reservationRepository.expirePast(actor.organization_id, nowIso);

            const overlaps = await reservationRepository.findOverlappingActive(actor.organization_id, asset.id, startIso, endIso);
            if (overlaps.length > 0) {
                const err = new Error('Asset is already reserved during the requested time window');
                err.status = 409;
                throw err;
            }

            const activeAssignment = await db.get(
                'SELECT * FROM assignments WHERE asset_id = ? AND returned_at IS NULL ORDER BY assigned_at DESC LIMIT 1',
                [asset.id]
            );
            if (activeAssignment) {
                const expReturn = activeAssignment.expected_return ? new Date(activeAssignment.expected_return) : null;
                if (!expReturn || expReturn > startDate) {
                    const err = new Error('Asset has an active assignment that conflicts with the requested reservation window');
                    err.status = 409;
                    throw err;
                }
            }

            reservationId = await reservationRepository.create({
                organization_id: actor.organization_id,
                asset_id: asset.id,
                requested_by_user_id: actor.id,
                responsible_user_id: resolved.user?.user_id || null,
                zone_id: zone_id ? Number(zone_id) : asset.zone_id,
                work_reference: work_reference ? String(work_reference).trim().slice(0, 120) : null,
                starts_at: startIso,
                ends_at: endIso,
                notes: notes ? String(notes).trim().slice(0, 500) : null
            });

            await auditService.record({
                actor,
                action: 'CREATED_ASSET_RESERVATION',
                entityType: 'asset_reservation',
                entityId: reservationId,
                newState: { asset_id: asset.id, starts_at: startIso, ends_at: endIso, work_reference }
            });
        });
        await tx();

        return await reservationRepository.findById(reservationId, actor.organization_id);
    }

    async cancelReservation(actor, id, reason = 'Cancelled') {
        const existing = await reservationRepository.findById(id, actor.organization_id);
        if (!existing) {
            const err = new Error('Reservation not found');
            err.status = 404;
            throw err;
        }
        if (existing.status !== 'ACTIVE') {
            const err = new Error(`Cannot cancel reservation in status ${existing.status}`);
            err.status = 409;
            throw err;
        }

        const isAdminOrOps = ['ADMIN', 'OPERATIONS MANAGER'].includes(actor.role_name);
        const isRequester = Number(existing.requested_by_user_id) === Number(actor.id);
        let isZoneSup = false;
        if (actor.role_name === 'SITE / CREW SUPERVISOR') {
            const effectiveZones = await responsibilityService.getEffectiveZonesForUser(actor);
            isZoneSup = Boolean(existing.zone_id && effectiveZones.includes(Number(existing.zone_id)));
        }
        if (!isAdminOrOps && !isRequester && !isZoneSup) {
            const err = new Error('Forbidden: not authorized to cancel this reservation');
            err.status = 403;
            throw err;
        }

        const db = connect();
        const tx = db.transaction(async () => {
            await reservationRepository.cancel(id, actor.organization_id, actor.id, reason);
            await auditService.record({
                actor,
                action: 'CANCELLED_ASSET_RESERVATION',
                entityType: 'asset_reservation',
                entityId: id,
                previousState: { status: existing.status },
                newState: { status: 'CANCELLED' },
                reason
            });
        });
        await tx();
    }
}

module.exports = new ReservationService();
