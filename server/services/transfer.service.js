const { connect } = require('../db/database');
const responsibilityService = require('./responsibility.service');
const auditService = require('./audit.service');
const { assertAssetInOrg, assertZoneInOrg, assertEmployeeInOrg } = require('../utils/tenantScope');
const { canAllocateAsset, normalizeCondition } = require('../policies/assetState.policy');
const { ACTIVE_TRANSFER_STATES, validateTransferTransition, isTransferOverdue } = require('../policies/transferLifecycle.policy');

class TransferService {
    async generateNextCode(orgId) {
        const db = connect();
        const row = await db.get('SELECT COUNT(*) as cnt FROM asset_transfers WHERE organization_id = ?', [orgId]);
        return `TRF-${String(Number(row?.cnt || 0) + 1).padStart(4, '0')}`;
    }

    async listTransfers(user, filters = {}) {
        const db = connect();
        let sql = `
            SELECT t.*,
                   a.name as asset_name, a.tag_id as asset_tag, a.operational_condition, a.lifecycle_status,
                   sz.name as source_zone_name, dz.name as destination_zone_name,
                   ur.email as requested_by_email, ua.email as approved_by_email,
                   es.first_name || ' ' || es.last_name as source_custodian_name,
                   ed.first_name || ' ' || ed.last_name as destination_custodian_name
            FROM asset_transfers t
            JOIN assets a ON t.asset_id = a.id
            LEFT JOIN zones sz ON t.source_zone_id = sz.id
            LEFT JOIN zones dz ON t.destination_zone_id = dz.id
            LEFT JOIN users ur ON t.requested_by_user_id = ur.id
            LEFT JOIN users ua ON t.approved_by_user_id = ua.id
            LEFT JOIN employees es ON t.source_custodian_id = es.id
            LEFT JOIN employees ed ON t.destination_custodian_id = ed.id
            WHERE t.organization_id = ?
        `;
        const params = [user.organization_id];
        if (filters.status) {
            sql += ' AND t.status = ?';
            params.push(String(filters.status).toUpperCase());
        }
        sql += ' ORDER BY t.created_at DESC, t.id DESC';
        const rows = await db.all(sql, params);

        let scoped = rows;
        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(user);
            scoped = rows.filter(r =>
                Number(r.requested_by_user_id) === Number(user.id) ||
                (r.source_zone_id && zones.includes(Number(r.source_zone_id))) ||
                (r.destination_zone_id && zones.includes(Number(r.destination_zone_id)))
            );
        } else if (user.role_name === 'FIELD WORKER') {
            scoped = rows.filter(r =>
                Number(r.source_custodian_id) === Number(user.employee_id) ||
                Number(r.destination_custodian_id) === Number(user.employee_id) ||
                Number(r.requested_by_user_id) === Number(user.id)
            );
        }

        const now = new Date();
        return scoped.map(r => ({
            ...r,
            is_overdue: isTransferOverdue(r, now),
            // BLE Phase 8 integration contract snapshot
            ble_contract: {
                source_zone_id: r.source_zone_id,
                destination_zone_id: r.destination_zone_id,
                window_starts_at: r.window_starts_at,
                expected_arrival_at: r.expected_arrival_at,
                authorized_in_transit: r.status === 'IN_TRANSIT'
            }
        }));
    }

    async getTransferDetails(id, user) {
        const list = await this.listTransfers(user);
        const found = list.find(r => Number(r.id) === Number(id));
        if (!found) return null;
        const db = connect();
        found.events = await db.all(
            `SELECT te.*, u.email as actor_email
             FROM transfer_events te
             JOIN users u ON te.actor_user_id = u.id
             WHERE te.transfer_id = ? AND te.organization_id = ?
             ORDER BY te.created_at DESC, te.id DESC`,
            [found.id, user.organization_id]
        );
        return found;
    }

    async requestTransfer(actor, payload = {}) {
        const {
            asset_id, destination_zone_id, destination_custodian_id = null,
            window_starts_at = null, expected_arrival_at = null, reason = ''
        } = payload;
        if (!asset_id || !destination_zone_id) {
            const err = new Error('asset_id and destination_zone_id are required');
            err.status = 400;
            throw err;
        }
        const db = connect();
        const asset = await assertAssetInOrg(db, asset_id, actor.organization_id);
        const destZone = await assertZoneInOrg(db, destination_zone_id, actor.organization_id);
        if (asset.zone_id && Number(asset.zone_id) === Number(destZone.id)) {
            const err = new Error('Destination zone must be different from current asset zone');
            err.status = 400;
            throw err;
        }
        if (destination_custodian_id) {
            await assertEmployeeInOrg(db, destination_custodian_id, actor.organization_id);
        }

        // Supervisors can only request transfers from/to their assigned/delegated zones
        if (actor.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(actor);
            if ((!asset.zone_id || !zones.includes(Number(asset.zone_id))) && !zones.includes(Number(destZone.id))) {
                const err = new Error('Supervisors can only request transfers involving their assigned or delegated zones');
                err.status = 403;
                throw err;
            }
        }

        const alloc = canAllocateAsset(asset);
        if (!alloc.allowed && actor.role_name !== 'MAINTENANCE STAFF') {
            const err = new Error(`Asset cannot be transferred: ${alloc.reason}`);
            err.status = 409;
            throw err;
        }

        const placeholders = ACTIVE_TRANSFER_STATES.map(() => '?').join(',');
        const existingActive = await db.get(
            `SELECT id, code, status FROM asset_transfers WHERE organization_id = ? AND asset_id = ? AND status IN (${placeholders})`,
            [actor.organization_id, asset.id, ...ACTIVE_TRANSFER_STATES]
        );
        if (existingActive) {
            const err = new Error(`Asset already has an active transfer (${existingActive.code}, ${existingActive.status})`);
            err.status = 409;
            throw err;
        }

        const activeCustody = await db.get('SELECT employee_id FROM assignments WHERE asset_id = ? AND returned_at IS NULL', [asset.id]);
        const code = await this.generateNextCode(actor.organization_id);

        let transferId;
        const tx = db.transaction(async () => {
            const res = await db.run(
                `INSERT INTO asset_transfers (
                    organization_id, code, asset_id, source_zone_id, destination_zone_id,
                    requested_by_user_id, source_custodian_id, destination_custodian_id,
                    window_starts_at, expected_arrival_at, status, reason
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'REQUESTED', ?)`,
                [
                    actor.organization_id, code, asset.id, asset.zone_id || null, destZone.id,
                    actor.id, activeCustody?.employee_id || null, destination_custodian_id ? Number(destination_custodian_id) : null,
                    window_starts_at || new Date().toISOString(), expected_arrival_at || null,
                    reason ? String(reason).trim() : null
                ]
            );
            transferId = res.lastInsertRowid;
            await db.run(
                `INSERT INTO transfer_events (organization_id, transfer_id, event_type, actor_user_id, new_status, notes)
                 VALUES (?, ?, 'REQUESTED', ?, 'REQUESTED', ?)`,
                [actor.organization_id, transferId, actor.id, reason || 'Transfer requested']
            );
            await auditService.record({
                actor,
                action: 'REQUESTED_ASSET_TRANSFER',
                entityType: 'asset_transfer',
                entityId: transferId,
                newState: { code, asset_id: asset.id, source_zone_id: asset.zone_id, destination_zone_id: destZone.id }
            });
        });
        await tx();
        return await this.getTransferDetails(transferId, actor);
    }

    async approveTransfer(actor, id, { window_starts_at, expected_arrival_at, notes = '' } = {}) {
        if (!['ADMIN', 'OPERATIONS MANAGER'].includes(actor.role_name)) {
            const err = new Error('Only Operations Managers or Admins can approve inter-location transfers');
            err.status = 403;
            throw err;
        }
        const db = connect();
        const tx = db.transaction(async () => {
            const tr = await db.get('SELECT * FROM asset_transfers WHERE id = ? AND organization_id = ?', [Number(id), actor.organization_id]);
            if (!tr) {
                const err = new Error('Transfer not found');
                err.status = 404;
                throw err;
            }
            const check = validateTransferTransition(tr.status, 'APPROVED');
            if (!check.valid) {
                const err = new Error(check.error);
                err.status = check.status || 409;
                throw err;
            }
            const asset = await assertAssetInOrg(db, tr.asset_id, actor.organization_id);
            const alloc = canAllocateAsset(asset);
            if (!alloc.allowed) {
                const err = new Error(`Asset can no longer be approved for operational transfer: ${alloc.reason}`);
                err.status = 409;
                throw err;
            }
            const lock = await db.run(
                `UPDATE asset_transfers
                 SET status = 'APPROVED',
                     approved_by_user_id = ?,
                     approved_at = CURRENT_TIMESTAMP,
                     window_starts_at = COALESCE(?, window_starts_at),
                     expected_arrival_at = COALESCE(?, expected_arrival_at),
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND organization_id = ? AND status = 'REQUESTED'`,
                [actor.id, window_starts_at || null, expected_arrival_at || null, tr.id, actor.organization_id]
            );
            if (!lock || lock.changes === 0) {
                const err = new Error('Transfer was already processed concurrently');
                err.status = 409;
                throw err;
            }
            await db.run(
                `INSERT INTO transfer_events (organization_id, transfer_id, event_type, actor_user_id, previous_status, new_status, notes)
                 VALUES (?, ?, 'APPROVED', ?, 'REQUESTED', 'APPROVED', ?)`,
                [actor.organization_id, tr.id, actor.id, notes || 'Transfer authorized; asset remains at source until dispatch']
            );
            await auditService.record({
                actor,
                action: 'APPROVED_ASSET_TRANSFER',
                entityType: 'asset_transfer',
                entityId: tr.id,
                previousState: { status: 'REQUESTED' },
                newState: { status: 'APPROVED' },
                reason: notes || null
            });
        });
        await tx();
        return await this.getTransferDetails(id, actor);
    }

    async dispatchTransfer(actor, id, { condition_at_departure = 'SERVICEABLE', notes = '' } = {}) {
        const db = connect();
        const cond = normalizeCondition(condition_at_departure) || 'SERVICEABLE';
        const tx = db.transaction(async () => {
            const tr = await db.get('SELECT * FROM asset_transfers WHERE id = ? AND organization_id = ?', [Number(id), actor.organization_id]);
            if (!tr) {
                const err = new Error('Transfer not found');
                err.status = 404;
                throw err;
            }
            // Check authorization BEFORE workflow state so unauthorized actors receive 403 without leaking state
            if (actor.role_name === 'SITE / CREW SUPERVISOR') {
                const zones = await responsibilityService.getEffectiveZonesForUser(actor);
                if (!tr.source_zone_id || !zones.includes(Number(tr.source_zone_id))) {
                    const err = new Error('Supervisors can only dispatch transfers originating from their assigned or delegated zones');
                    err.status = 403;
                    throw err;
                }
            } else if (actor.role_name === 'FIELD WORKER' && Number(tr.source_custodian_id) !== Number(actor.employee_id)) {
                const err = new Error('Only the current custodian or authorized manager can dispatch this transfer');
                err.status = 403;
                throw err;
            } else if (actor.role_name === 'MAINTENANCE STAFF') {
                const err = new Error('Maintenance staff cannot dispatch transfers');
                err.status = 403;
                throw err;
            }
            const check = validateTransferTransition(tr.status, 'IN_TRANSIT');
            if (!check.valid) {
                const err = new Error(check.error);
                err.status = check.status || 409;
                throw err;
            }
            if (tr.expected_arrival_at && new Date(tr.expected_arrival_at) < new Date()) {
                const err = new Error('Transfer authorization window has expired; request a new approval');
                err.status = 409;
                throw err;
            }
            const asset = await assertAssetInOrg(db, tr.asset_id, actor.organization_id);
            const alloc = canAllocateAsset(asset);
            if (!alloc.allowed) {
                const err = new Error(`Asset cannot be dispatched because its state is restricted: ${alloc.reason}`);
                err.status = 409;
                throw err;
            }
            const lock = await db.run(
                `UPDATE asset_transfers
                 SET status = 'IN_TRANSIT',
                     departed_at = CURRENT_TIMESTAMP,
                     condition_at_departure = ?,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND organization_id = ? AND status IN ('APPROVED', 'READY_FOR_DISPATCH')`,
                [cond, tr.id, actor.organization_id]
            );
            if (!lock || lock.changes === 0) {
                const err = new Error('Transfer cannot be dispatched from its current state');
                err.status = 409;
                throw err;
            }
            await db.run(
                `INSERT INTO transfer_events (organization_id, transfer_id, event_type, actor_user_id, previous_status, new_status, condition_reported, notes)
                 VALUES (?, ?, 'DISPATCHED', ?, ?, 'IN_TRANSIT', ?, ?)`,
                [actor.organization_id, tr.id, actor.id, tr.status, cond, notes || 'Handed over for transit']
            );
            await auditService.record({
                actor,
                action: 'DISPATCHED_ASSET_TRANSFER',
                entityType: 'asset_transfer',
                entityId: tr.id,
                previousState: { status: tr.status },
                newState: { status: 'IN_TRANSIT', condition_at_departure: cond }
            });
        });
        await tx();
        return await this.getTransferDetails(id, actor);
    }

    async receiveTransfer(actor, id, { condition_at_arrival = 'SERVICEABLE', discrepancy = false, notes = '' } = {}) {
        const db = connect();
        const cond = normalizeCondition(condition_at_arrival) || 'SERVICEABLE';
        const hasIssue = Boolean(discrepancy) || cond !== 'SERVICEABLE';
        const targetStatus = hasIssue ? 'DISPUTED' : 'COMPLETED';

        const tx = db.transaction(async () => {
            const tr = await db.get('SELECT * FROM asset_transfers WHERE id = ? AND organization_id = ?', [Number(id), actor.organization_id]);
            if (!tr) {
                const err = new Error('Transfer not found');
                err.status = 404;
                throw err;
            }
            // Check authorization BEFORE workflow state so unauthorized actors receive 403 without leaking state
            if (actor.role_name === 'SITE / CREW SUPERVISOR') {
                const zones = await responsibilityService.getEffectiveZonesForUser(actor);
                if (!tr.destination_zone_id || !zones.includes(Number(tr.destination_zone_id))) {
                    const err = new Error('Supervisors can only confirm receipt for transfers arriving at their assigned or delegated zones');
                    err.status = 403;
                    throw err;
                }
            } else if (actor.role_name === 'FIELD WORKER' && Number(tr.destination_custodian_id) !== Number(actor.employee_id)) {
                const err = new Error('Only the designated destination custodian or authorized manager can confirm receipt');
                err.status = 403;
                throw err;
            } else if (actor.role_name === 'MAINTENANCE STAFF') {
                const err = new Error('Maintenance staff cannot confirm transfer receipt');
                err.status = 403;
                throw err;
            }
            const check = validateTransferTransition(tr.status, targetStatus, { reason: notes || 'Arrival discrepancy reported' });
            if (!check.valid) {
                const err = new Error(check.error);
                err.status = check.status || 409;
                throw err;
            }
            const lock = await db.run(
                `UPDATE asset_transfers
                 SET status = ?,
                     received_at = CURRENT_TIMESTAMP,
                     condition_at_arrival = ?,
                     exception_notes = CASE WHEN ? = 'DISPUTED' THEN ? ELSE exception_notes END,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND organization_id = ? AND status = 'IN_TRANSIT'`,
                [targetStatus, cond, targetStatus, notes || `Arrived with condition: ${cond}`, tr.id, actor.organization_id]
            );
            if (!lock || lock.changes === 0) {
                const err = new Error('Transfer receipt was already processed concurrently');
                err.status = 409;
                throw err;
            }

            if (targetStatus === 'COMPLETED') {
                // Transactionally move asset to destination zone
                await db.run(
                    `UPDATE assets SET zone_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND organization_id = ?`,
                    [tr.destination_zone_id, tr.asset_id, actor.organization_id]
                );
                // If custodian handover changed, close previous active assignment and create new one
                if (tr.destination_custodian_id && Number(tr.destination_custodian_id) !== Number(tr.source_custodian_id)) {
                    await db.run(`UPDATE assignments SET returned_at = CURRENT_TIMESTAMP, condition_at_return = ? WHERE asset_id = ? AND returned_at IS NULL`, [cond, tr.asset_id]);
                    await db.run(
                        `INSERT INTO assignments (asset_id, employee_id, assigned_by_id, condition_at_issue, notes)
                         VALUES (?, ?, ?, ?, ?)`,
                        [tr.asset_id, tr.destination_custodian_id, actor.id, cond, `Received via transfer ${tr.code}`]
                    );
                }
            } else {
                // Restrict asset safety condition & alert; do NOT complete transfer
                const makeUnsafe = cond === 'UNSAFE';
                await db.run(
                    `UPDATE assets
                     SET operational_condition = ?,
                         safety_clearance_required = CASE WHEN ? = 1 THEN 1 ELSE safety_clearance_required END,
                         status = 'IN_MAINTENANCE',
                         updated_at = CURRENT_TIMESTAMP
                     WHERE id = ? AND organization_id = ?`,
                    [cond === 'SERVICEABLE' ? 'FAULTY' : cond, makeUnsafe ? 1 : 0, tr.asset_id, actor.organization_id]
                );
                await db.run(
                    `INSERT INTO alerts (organization_id, type, severity, message, related_entity_id)
                     VALUES (?, 'TRANSFER_DISCREPANCY', 'HIGH', ?, ?)`,
                    [actor.organization_id, `Transfer ${tr.code} disputed on arrival (${cond}): ${notes || 'Discrepancy reported'}`, tr.asset_id]
                );
            }

            await db.run(
                `INSERT INTO transfer_events (organization_id, transfer_id, event_type, actor_user_id, previous_status, new_status, condition_reported, notes)
                 VALUES (?, ?, ?, ?, 'IN_TRANSIT', ?, ?, ?)`,
                [actor.organization_id, tr.id, hasIssue ? 'DISPUTED_ON_ARRIVAL' : 'RECEIVED_COMPLETED', actor.id, targetStatus, cond, notes || 'Receipt confirmed']
            );
            await auditService.record({
                actor,
                action: hasIssue ? 'DISPUTED_ASSET_TRANSFER' : 'COMPLETED_ASSET_TRANSFER',
                entityType: 'asset_transfer',
                entityId: tr.id,
                previousState: { status: 'IN_TRANSIT', zone_id: tr.source_zone_id },
                newState: { status: targetStatus, condition_at_arrival: cond, zone_id: targetStatus === 'COMPLETED' ? tr.destination_zone_id : tr.source_zone_id },
                reason: notes || null
            });
        });
        await tx();
        return await this.getTransferDetails(id, actor);
    }

    async cancelOrRejectTransfer(actor, id, { action = 'CANCELLED', reason = '' } = {}) {
        const cleanNext = String(action).toUpperCase() === 'REJECTED' ? 'REJECTED' : 'CANCELLED';
        if (cleanNext === 'REJECTED' && !['ADMIN', 'OPERATIONS MANAGER'].includes(actor.role_name)) {
            const err = new Error('Only Operations Managers or Admins can reject transfers');
            err.status = 403;
            throw err;
        }
        if (!String(reason || '').trim()) {
            const err = new Error(`Reason is required to mark transfer as ${cleanNext}`);
            err.status = 400;
            throw err;
        }
        const db = connect();
        const tx = db.transaction(async () => {
            const tr = await db.get('SELECT * FROM asset_transfers WHERE id = ? AND organization_id = ?', [Number(id), actor.organization_id]);
            if (!tr) {
                const err = new Error('Transfer not found');
                err.status = 404;
                throw err;
            }
            const check = validateTransferTransition(tr.status, cleanNext, { reason });
            if (!check.valid) {
                const err = new Error(check.error);
                err.status = check.status || 409;
                throw err;
            }
            await db.run(
                `UPDATE asset_transfers SET status = ?, exception_notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND organization_id = ?`,
                [cleanNext, String(reason).trim(), tr.id, actor.organization_id]
            );
            await db.run(
                `INSERT INTO transfer_events (organization_id, transfer_id, event_type, actor_user_id, previous_status, new_status, notes)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [actor.organization_id, tr.id, cleanNext, actor.id, tr.status, cleanNext, String(reason).trim()]
            );
            await auditService.record({
                actor,
                action: `TRANSFER_${cleanNext}`,
                entityType: 'asset_transfer',
                entityId: tr.id,
                previousState: { status: tr.status },
                newState: { status: cleanNext },
                reason: String(reason).trim()
            });
        });
        await tx();
        return await this.getTransferDetails(id, actor);
    }
}

module.exports = new TransferService();
