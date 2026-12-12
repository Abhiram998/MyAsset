const { connect } = require('../db/database');
const maintenanceRepository = require('../repositories/maintenance.repository');
const responsibilityService = require('./responsibility.service');
const activityService = require('./activity.service');
const auditService = require('./audit.service');
const { assertAssetInOrg, assertEmployeeInOrg } = require('../utils/tenantScope');
const { normalizeMaintenanceStatus, validateMaintenanceTransition } = require('../policies/maintenanceLifecycle.policy');

function isOverdueSchedule(s, now = new Date()) {
    if (!s || s.status === 'COMPLETED' || !s.due_date) return false;
    return new Date(s.due_date) < now;
}

class MaintenanceService {
    async listRequests(user, filters = {}) {
        const rows = await maintenanceRepository.getRequests(user, filters);
        const db = connect();
        const enriched = [];
        for (const r of rows) {
            const parts = await db.all('SELECT COALESCE(SUM(total_cost), 0) as parts_cost FROM maintenance_parts WHERE request_id = ? AND organization_id = ?', [r.id, user.organization_id]);
            const partsCost = Number(parts[0]?.parts_cost || 0);
            const labor = Number(r.labor_cost || 0);
            const ext = Number(r.external_service_cost || 0);
            enriched.push({
                ...r,
                canonical_status: normalizeMaintenanceStatus(r.status) || r.status,
                parts_cost: partsCost,
                total_cost: Number((partsCost + labor + ext).toFixed(2))
            });
        }
        return enriched;
    }

    async getRequestDetails(id, user) {
        const db = connect();
        const reqRow = await db.get(
            `SELECT mr.*, a.name as asset_name, a.tag_id as asset_tag, a.operational_condition, a.lifecycle_status,
                    a.safety_clearance_required, a.organization_id as asset_org_id, a.zone_id as asset_zone_id,
                    z.name as zone_name,
                    e1.first_name || ' ' || e1.last_name as reporter_name,
                    e2.first_name || ' ' || e2.last_name as assignee_name,
                    u_app.email as approved_by_email
             FROM maintenance_requests mr
             JOIN assets a ON mr.asset_id = a.id
             LEFT JOIN zones z ON a.zone_id = z.id
             LEFT JOIN employees e1 ON mr.reporter_id = e1.id
             LEFT JOIN employees e2 ON mr.assigned_staff_id = e2.id
             LEFT JOIN users u_app ON mr.approved_by_user_id = u_app.id
             WHERE mr.id = ? AND a.organization_id = ?`,
            [Number(id), user.organization_id]
        );
        if (!reqRow) return null;

        if (user.role_name === 'FIELD WORKER') {
            const assigned = await db.get('SELECT 1 FROM assignments WHERE asset_id = ? AND employee_id = ? AND returned_at IS NULL', [reqRow.asset_id, user.employee_id || -1]);
            if (Number(reqRow.reporter_id) !== Number(user.employee_id) && !assigned) return null;
        } else if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(user);
            if (!reqRow.asset_zone_id || !zones.includes(Number(reqRow.asset_zone_id))) return null;
        }

        const parts = await db.all('SELECT * FROM maintenance_parts WHERE request_id = ? AND organization_id = ? ORDER BY created_at DESC', [reqRow.id, user.organization_id]);
        const inspections = await db.all(
            `SELECT mi.*, u.email as inspector_email
             FROM maintenance_inspections mi
             JOIN users u ON mi.inspector_user_id = u.id
             WHERE mi.request_id = ? AND mi.organization_id = ?
             ORDER BY mi.created_at DESC, mi.id DESC`,
            [reqRow.id, user.organization_id]
        );
        const partsCost = parts.reduce((sum, p) => sum + Number(p.total_cost || 0), 0);
        const totalCost = Number((partsCost + Number(reqRow.labor_cost || 0) + Number(reqRow.external_service_cost || 0)).toFixed(2));

        return {
            ...reqRow,
            canonical_status: normalizeMaintenanceStatus(reqRow.status) || reqRow.status,
            parts,
            inspections,
            parts_cost: Number(partsCost.toFixed(2)),
            total_cost: totalCost
        };
    }

    async createRequest(actor, payload = {}) {
        const {
            asset_id, description, priority = 'MEDIUM', severity = 'MEDIUM',
            is_safety_hazard = false, request_source = 'INTERNAL', currency_code = 'USD'
        } = payload;

        if (!asset_id || !description || !String(description).trim()) {
            const err = new Error('Asset and issue description are required');
            err.status = 400;
            throw err;
        }
        if (!actor.employee_id) {
            const err = new Error('Employee profile is required to submit a maintenance request');
            err.status = 403;
            throw err;
        }

        const db = connect();
        const asset = await assertAssetInOrg(db, asset_id, actor.organization_id);

        if (actor.role_name === 'FIELD WORKER') {
            const isAssignee = await db.get('SELECT 1 FROM assignments WHERE asset_id = ? AND employee_id = ? AND returned_at IS NULL', [asset.id, actor.employee_id]);
            if (!isAssignee) {
                const err = new Error('You can only create requests for your assigned assets');
                err.status = 403;
                throw err;
            }
        } else if (actor.role_name === 'SITE / CREW SUPERVISOR') {
            const effectiveZones = await responsibilityService.getEffectiveZonesForUser(actor);
            if (!asset.zone_id || !effectiveZones.includes(Number(asset.zone_id))) {
                const err = new Error('You can only create maintenance requests for assets in your assigned zones');
                err.status = 403;
                throw err;
            }
        }

        const cleanSeverity = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(String(severity).toUpperCase()) ? String(severity).toUpperCase() : 'MEDIUM';
        const hazard = Boolean(is_safety_hazard) || cleanSeverity === 'CRITICAL';
        const cleanCurrency = String(currency_code || 'USD').toUpperCase().slice(0, 8);
        const initialStatus = 'OPEN'; // Kept compatible with legacy status queries; mapped to REPORTED canonically

        let requestId;
        const tx = db.transaction(async () => {
            const res = await db.run(
                `INSERT INTO maintenance_requests (
                    organization_id, zone_id, asset_id, reporter_id, description, priority, severity,
                    is_safety_hazard, clearance_required, request_source, status, currency_code,
                    downtime_start, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
                [
                    actor.organization_id,
                    asset.zone_id || null,
                    asset.id,
                    actor.employee_id,
                    String(description).trim(),
                    String(priority || 'MEDIUM').toUpperCase(),
                    cleanSeverity,
                    db.isPostgres ? Boolean(hazard) : (hazard ? 1 : 0),
                    db.isPostgres ? Boolean(hazard) : (hazard ? 1 : 0),
                    String(request_source || 'INTERNAL').toUpperCase(),
                    initialStatus,
                    cleanCurrency
                ]
            );
            requestId = res.lastInsertRowid;

            // Immediate safety restriction vs routine maintenance condition
            if (hazard) {
                await db.run(
                    `UPDATE assets SET operational_condition = 'UNSAFE', safety_clearance_required = 1, status = 'IN_MAINTENANCE', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND organization_id = ?`,
                    [asset.id, actor.organization_id]
                );
                await db.run(
                    `INSERT INTO alerts (organization_id, type, severity, message, related_entity_id)
                     VALUES (?, 'SAFETY_RESTRICTION', 'HIGH', ?, ?)`,
                    [actor.organization_id, `Asset "${asset.name}" flagged UNSAFE — formal safety clearance required`, asset.id]
                );
            } else {
                await db.run(
                    `UPDATE assets SET status = 'IN_MAINTENANCE', operational_condition = CASE WHEN operational_condition = 'UNSAFE' THEN 'UNSAFE' ELSE 'UNDER_MAINTENANCE' END, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND organization_id = ?`,
                    [asset.id, actor.organization_id]
                );
            }

            await auditService.record({
                actor,
                action: hazard ? 'REPORTED_SAFETY_HAZARD' : 'CREATED_MAINTENANCE_REQUEST',
                entityType: 'maintenance_request',
                entityId: requestId,
                newState: { asset_id: asset.id, priority, severity: cleanSeverity, is_safety_hazard: hazard }
            });
        });
        await tx();

        const routedTo = await responsibilityService.resolveResponsibleUser({
            organizationId: actor.organization_id,
            zoneId: asset.zone_id,
            operationType: 'MAINTENANCE_REQUESTS'
        });
        await activityService.logActivity(actor, 'CREATED_MAINTENANCE_REQUEST', asset.id, null, asset.zone_id, String(description).trim());

        return { id: requestId, is_safety_hazard: hazard, routed_to: routedTo, message: hazard ? 'Safety hazard reported; asset locked as UNSAFE pending formal clearance' : 'Maintenance request created successfully' };
    }

    async approveRequest(actor, id, { assigned_staff_id = null, notes = '' } = {}) {
        if (!['ADMIN', 'OPERATIONS MANAGER'].includes(actor.role_name)) {
            const err = new Error('Only Operations Managers or Admins can approve maintenance requests');
            err.status = 403;
            throw err;
        }
        const db = connect();
        const reqRow = await this.getRequestDetails(id, actor);
        if (!reqRow) {
            const err = new Error('Maintenance request not found');
            err.status = 404;
            throw err;
        }
        if (assigned_staff_id) {
            await assertEmployeeInOrg(db, assigned_staff_id, actor.organization_id);
        }
        const nextStatus = assigned_staff_id ? 'ASSIGNED' : 'APPROVED';
        const check = validateMaintenanceTransition(reqRow.status, nextStatus);
        if (!check.valid) {
            const err = new Error(check.error);
            err.status = check.status || 409;
            throw err;
        }

        await db.run(
            `UPDATE maintenance_requests
             SET status = ?,
                 approved_by_user_id = ?,
                 approved_at = CURRENT_TIMESTAMP,
                 assigned_staff_id = COALESCE(?, assigned_staff_id),
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND organization_id = ?`,
            [nextStatus, actor.id, assigned_staff_id ? Number(assigned_staff_id) : null, reqRow.id, actor.organization_id]
        );
        await auditService.record({
            actor,
            action: 'APPROVED_MAINTENANCE_REQUEST',
            entityType: 'maintenance_request',
            entityId: reqRow.id,
            previousState: { status: reqRow.status },
            newState: { status: nextStatus, assigned_staff_id: assigned_staff_id ? Number(assigned_staff_id) : reqRow.assigned_staff_id },
            reason: notes || null
        });
        return await this.getRequestDetails(reqRow.id, actor);
    }

    async assignRequest(actor, id, { assigned_staff_id } = {}) {
        if (!['ADMIN', 'OPERATIONS MANAGER'].includes(actor.role_name)) {
            const err = new Error('Only Operations Managers or Admins can assign maintenance jobs');
            err.status = 403;
            throw err;
        }
        if (!assigned_staff_id) {
            const err = new Error('assigned_staff_id is required');
            err.status = 400;
            throw err;
        }
        const db = connect();
        const reqRow = await this.getRequestDetails(id, actor);
        if (!reqRow) {
            const err = new Error('Maintenance request not found');
            err.status = 404;
            throw err;
        }
        await assertEmployeeInOrg(db, assigned_staff_id, actor.organization_id);

        const nextStatus = ['REPORTED', 'TRIAGED', 'APPROVED', 'OPEN'].includes(reqRow.status) ? 'ASSIGNED' : reqRow.status;
        await db.run(
            `UPDATE maintenance_requests SET assigned_staff_id = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND organization_id = ?`,
            [Number(assigned_staff_id), nextStatus, reqRow.id, actor.organization_id]
        );
        await auditService.record({
            actor,
            action: 'ASSIGNED_MAINTENANCE_JOB',
            entityType: 'maintenance_request',
            entityId: reqRow.id,
            newState: { assigned_staff_id: Number(assigned_staff_id), status: nextStatus }
        });
        return await this.getRequestDetails(reqRow.id, actor);
    }

    async updateRepairProgress(actor, id, payload = {}) {
        if (!['ADMIN', 'OPERATIONS MANAGER', 'MAINTENANCE STAFF'].includes(actor.role_name)) {
            const err = new Error('Unauthorized to update maintenance repair progress');
            err.status = 403;
            throw err;
        }
        const db = connect();
        const reqRow = await this.getRequestDetails(id, actor);
        if (!reqRow) {
            const err = new Error('Maintenance request not found');
            err.status = 404;
            throw err;
        }
        if (actor.role_name === 'MAINTENANCE STAFF' && reqRow.assigned_staff_id && Number(reqRow.assigned_staff_id) !== Number(actor.employee_id)) {
            const err = new Error('You can only update maintenance jobs assigned to you');
            err.status = 403;
            throw err;
        }

        const requestedStatus = payload.status ? normalizeMaintenanceStatus(payload.status) : reqRow.canonical_status;
        const reason = payload.reason || payload.notes || '';
        const passedInsp = (reqRow.inspections || []).some(i => i.decision === 'CLEARED' || i.decision === 'PASSED');

        if (payload.status) {
            const check = validateMaintenanceTransition(reqRow.status, requestedStatus, {
                reason,
                clearanceRequired: Boolean(reqRow.clearance_required || reqRow.is_safety_hazard),
                hasPassedInspection: passedInsp
            });
            if (!check.valid) {
                const err = new Error(check.error);
                err.status = check.status || 409;
                throw err;
            }
        }

        const labor = payload.labor_cost !== undefined ? Number(payload.labor_cost) : Number(reqRow.labor_cost || 0);
        const ext = payload.external_service_cost !== undefined ? Number(payload.external_service_cost) : Number(reqRow.external_service_cost || 0);
        const duration = payload.repair_duration_minutes !== undefined ? Number(payload.repair_duration_minutes) : Number(reqRow.repair_duration_minutes || 0);
        if (Number.isNaN(labor) || labor < 0 || Number.isNaN(ext) || ext < 0 || Number.isNaN(duration) || duration < 0) {
            const err = new Error('Costs and repair duration must be non-negative numbers');
            err.status = 400;
            throw err;
        }

        const dbStatus = payload.status ? String(requestedStatus).toUpperCase() : reqRow.status;
        const isClosed = dbStatus === 'CLOSED';
        const tx = db.transaction(async () => {
            await db.run(
                `UPDATE maintenance_requests
                 SET status = ?,
                     diagnosis = COALESCE(?, diagnosis),
                     repair_summary = COALESCE(?, repair_summary),
                     resolution_notes = COALESCE(?, resolution_notes),
                     hold_reason = CASE WHEN ? = 'ON_HOLD' THEN ? ELSE hold_reason END,
                     rejected_reason = CASE WHEN ? = 'REJECTED' THEN ? ELSE rejected_reason END,
                     cancelled_reason = CASE WHEN ? = 'CANCELLED' THEN ? ELSE cancelled_reason END,
                     labor_cost = ?,
                     external_service_cost = ?,
                     repair_duration_minutes = ?,
                     service_provider = COALESCE(?, service_provider),
                     downtime_end = CASE WHEN ? IN ('REPAIR_COMPLETED', 'CLEARED', 'CLOSED') THEN COALESCE(downtime_end, CURRENT_TIMESTAMP) ELSE downtime_end END,
                     completed_at = CASE WHEN ? IN ('CLEARED', 'CLOSED') THEN COALESCE(completed_at, CURRENT_TIMESTAMP) ELSE completed_at END,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND organization_id = ?`,
                [
                    dbStatus,
                    payload.diagnosis !== undefined ? String(payload.diagnosis).trim() : null,
                    payload.repair_summary !== undefined ? String(payload.repair_summary).trim() : null,
                    payload.notes !== undefined ? String(payload.notes).trim() : null,
                    dbStatus, reason || null,
                    dbStatus, reason || null,
                    dbStatus, reason || null,
                    labor,
                    ext,
                    duration,
                    payload.service_provider !== undefined ? String(payload.service_provider).trim() : null,
                    dbStatus,
                    dbStatus,
                    reqRow.id,
                    actor.organization_id
                ]
            );

            // If non-hazard routine repair completes cleanly, write maintenance record & restore asset availability if no other hazard holds
            if (isClosed) {
                const partsTotal = await db.get('SELECT COALESCE(SUM(total_cost), 0) as s FROM maintenance_parts WHERE request_id = ? AND organization_id = ?', [reqRow.id, actor.organization_id]);
                const pCost = Number(partsTotal?.s || 0);
                await db.run(
                    `INSERT INTO maintenance_records (organization_id, asset_id, staff_id, request_id, notes, labor_cost, external_service_cost, parts_cost, total_cost, currency_code, downtime_minutes, service_provider)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        actor.organization_id,
                        reqRow.asset_id,
                        actor.employee_id || reqRow.assigned_staff_id || reqRow.reporter_id,
                        reqRow.id,
                        payload.repair_summary || payload.notes || 'Maintenance completed',
                        labor,
                        ext,
                        pCost,
                        Number((labor + ext + pCost).toFixed(2)),
                        reqRow.currency_code || 'USD',
                        duration,
                        payload.service_provider || reqRow.service_provider || null
                    ]
                );
                const otherUnsafe = await db.get(
                    `SELECT id FROM maintenance_requests WHERE asset_id = ? AND organization_id = ? AND id != ? AND is_safety_hazard = 1 AND status NOT IN ('CLEARED', 'CLOSED', 'CANCELLED', 'REJECTED')`,
                    [reqRow.asset_id, actor.organization_id, reqRow.id]
                );
                if (!otherUnsafe && !reqRow.clearance_required) {
                    await db.run(
                        `UPDATE assets SET operational_condition = 'SERVICEABLE', status = 'AVAILABLE', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND organization_id = ? AND safety_clearance_required = 0`,
                        [reqRow.asset_id, actor.organization_id]
                    );
                }
            }

            await auditService.record({
                actor,
                action: `MAINTENANCE_${dbStatus}`,
                entityType: 'maintenance_request',
                entityId: reqRow.id,
                previousState: { status: reqRow.status },
                newState: { status: dbStatus },
                reason: reason || null
            });
        });
        await tx();

        return await this.getRequestDetails(reqRow.id, actor);
    }

    async addPart(actor, requestId, payload = {}) {
        if (!['ADMIN', 'OPERATIONS MANAGER', 'MAINTENANCE STAFF'].includes(actor.role_name)) {
            const err = new Error('Unauthorized to record maintenance parts');
            err.status = 403;
            throw err;
        }
        const db = connect();
        const reqRow = await this.getRequestDetails(requestId, actor);
        if (!reqRow) {
            const err = new Error('Maintenance request not found');
            err.status = 404;
            throw err;
        }
        if (actor.role_name === 'MAINTENANCE STAFF' && reqRow.assigned_staff_id && Number(reqRow.assigned_staff_id) !== Number(actor.employee_id)) {
            const err = new Error('You can only add parts to maintenance jobs assigned to you');
            err.status = 403;
            throw err;
        }
        const partName = String(payload.part_name || '').trim();
        const qty = Number(payload.quantity);
        const unitCost = Number(payload.unit_cost || 0);
        if (!partName || Number.isNaN(qty) || qty <= 0 || Number.isNaN(unitCost) || unitCost < 0) {
            const err = new Error('part_name, positive quantity, and non-negative unit_cost are required');
            err.status = 400;
            throw err;
        }
        const cur = String(payload.currency_code || reqRow.currency_code || 'USD').toUpperCase();
        if (cur !== String(reqRow.currency_code || 'USD').toUpperCase()) {
            const err = new Error(`Currency mismatch: request uses ${reqRow.currency_code}, part used ${cur}`);
            err.status = 400;
            throw err;
        }
        const total = Number((qty * unitCost).toFixed(2));
        const res = await db.run(
            `INSERT INTO maintenance_parts (organization_id, request_id, part_name, part_code, quantity, unit_cost, total_cost, currency_code, added_by_user_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [actor.organization_id, reqRow.id, partName, payload.part_code || null, qty, unitCost, total, cur, actor.id]
        );
        return await db.get('SELECT * FROM maintenance_parts WHERE id = ?', [res.lastInsertRowid]);
    }

    async recordInspection(actor, requestId, payload = {}) {
        if (!['ADMIN', 'OPERATIONS MANAGER', 'MAINTENANCE STAFF'].includes(actor.role_name)) {
            const err = new Error('Only Maintenance Staff, Operations Managers, or Admins can record safety inspections and clearance');
            err.status = 403;
            throw err;
        }
        const db = connect();
        const reqRow = await this.getRequestDetails(requestId, actor);
        if (!reqRow) {
            const err = new Error('Maintenance request not found');
            err.status = 404;
            throw err;
        }
        const decision = String(payload.decision || '').trim().toUpperCase();
        if (!['PASSED', 'FAILED', 'CLEARED', 'REJECTED'].includes(decision)) {
            const err = new Error('decision must be PASSED, FAILED, CLEARED, or REJECTED');
            err.status = 400;
            throw err;
        }
        const notes = String(payload.notes || '').trim();
        if (!notes) {
            const err = new Error('Inspection notes/reason are required');
            err.status = 400;
            throw err;
        }
        const funcPass = Boolean(payload.functional_test_passed);
        const safePass = Boolean(payload.safety_test_passed);

        if (decision === 'CLEARED' && (!funcPass || !safePass)) {
            const err = new Error('Both functional_test_passed and safety_test_passed must be true before clearing equipment');
            err.status = 409;
            throw err;
        }

        // Separation of duties: the technician assigned to a safety-hazard repair cannot independently self-clear (unless Admin override with reason)
        if (decision === 'CLEARED' && reqRow.is_safety_hazard && reqRow.assigned_staff_id && Number(reqRow.assigned_staff_id) === Number(actor.employee_id) && actor.role_name !== 'ADMIN') {
            const err = new Error('Separation of duties: another authorized inspector must clear a safety-hazard repair you performed');
            err.status = 403;
            throw err;
        }

        let inspId;
        const tx = db.transaction(async () => {
            const res = await db.run(
                `INSERT INTO maintenance_inspections (
                    organization_id, request_id, asset_id, inspector_user_id,
                    checklist_json, functional_test_passed, safety_test_passed,
                    measurements_json, decision, notes, evidence_ids_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    actor.organization_id,
                    reqRow.id,
                    reqRow.asset_id,
                    actor.id,
                    payload.checklist ? JSON.stringify(payload.checklist) : null,
                    funcPass ? 1 : 0,
                    safePass ? 1 : 0,
                    payload.measurements ? JSON.stringify(payload.measurements) : null,
                    decision,
                    notes,
                    payload.evidence_ids ? JSON.stringify(payload.evidence_ids) : null
                ]
            );
            inspId = res.lastInsertRowid;

            if (decision === 'CLEARED') {
                const lock = await db.run(
                    `UPDATE maintenance_requests
                     SET status = 'CLEARED',
                         completed_at = COALESCE(completed_at, CURRENT_TIMESTAMP),
                         downtime_end = COALESCE(downtime_end, CURRENT_TIMESTAMP),
                         updated_at = CURRENT_TIMESTAMP
                     WHERE id = ? AND organization_id = ? AND status IN ('REPAIR_COMPLETED', 'INSPECTION_PENDING')`,
                    [reqRow.id, actor.organization_id]
                );
                if (!lock || lock.changes === 0) {
                    const err = new Error('Maintenance request was already cleared or is not awaiting inspection');
                    err.status = 409;
                    throw err;
                }
                // Only remove safety_clearance_required if no other open safety hazard request exists on the asset
                const otherOpenHazard = await db.get(
                    `SELECT id FROM maintenance_requests WHERE asset_id = ? AND organization_id = ? AND id != ? AND is_safety_hazard = 1 AND status NOT IN ('CLEARED', 'CLOSED', 'CANCELLED', 'REJECTED')`,
                    [reqRow.asset_id, actor.organization_id, reqRow.id]
                );
                if (!otherOpenHazard) {
                    await db.run(
                        `UPDATE assets SET safety_clearance_required = 0, operational_condition = 'SERVICEABLE', status = 'AVAILABLE', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND organization_id = ?`,
                        [reqRow.asset_id, actor.organization_id]
                    );
                }
            } else if (decision === 'FAILED' || decision === 'REJECTED') {
                await db.run(
                    `UPDATE maintenance_requests SET status = 'IN_PROGRESS', updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
                    [reqRow.id]
                );
            }

            await auditService.record({
                actor,
                action: `SAFETY_INSPECTION_${decision}`,
                entityType: 'maintenance_request',
                entityId: reqRow.id,
                newState: { inspection_id: inspId, asset_id: reqRow.asset_id, functional_test_passed: funcPass, safety_test_passed: safePass },
                reason: notes
            });
        });
        await tx();

        return await this.getRequestDetails(reqRow.id, actor);
    }

    async listSchedules(user, filters = {}) {
        const rows = await maintenanceRepository.getSchedules(user, filters);
        const now = new Date();
        return rows.map(s => ({
            ...s,
            is_overdue: isOverdueSchedule(s, now)
        }));
    }

    async createSchedule(actor, payload = {}) {
        const { asset_id, title, due_date, priority = 'MEDIUM', notes = null, interval_days = null, timezone = 'UTC', is_recurring = false, restrict_on_overdue = false, assigned_staff_id = null } = payload;
        if (!asset_id || !title || !due_date) {
            const err = new Error('Asset ID, title, and due date are required');
            err.status = 400;
            throw err;
        }
        const db = connect();
        await assertAssetInOrg(db, asset_id, actor.organization_id);
        if (assigned_staff_id) await assertEmployeeInOrg(db, assigned_staff_id, actor.organization_id);

        const res = await db.run(
            `INSERT INTO maintenance_schedules (organization_id, asset_id, title, due_date, priority, notes, status, interval_days, timezone, is_recurring, restrict_on_overdue, assigned_staff_id, next_service_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, 'UPCOMING', ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
            [
                actor.organization_id, Number(asset_id), String(title).trim(), due_date,
                String(priority || 'MEDIUM').toUpperCase(), notes,
                interval_days ? Number(interval_days) : null, timezone || 'UTC',
                is_recurring ? 1 : 0, restrict_on_overdue ? 1 : 0,
                assigned_staff_id ? Number(assigned_staff_id) : null, due_date
            ]
        );
        return { id: res.lastInsertRowid, message: 'Maintenance schedule created successfully' };
    }

    async completeSchedule(actor, id, { notes = '', labor_cost = 0, external_service_cost = 0 } = {}) {
        const db = connect();
        const s = await db.get(
            `SELECT ms.*, a.organization_id FROM maintenance_schedules ms JOIN assets a ON ms.asset_id = a.id WHERE ms.id = ? AND a.organization_id = ?`,
            [Number(id), actor.organization_id]
        );
        if (!s) {
            const err = new Error('Schedule not found');
            err.status = 404;
            throw err;
        }
        const labor = Number(labor_cost || 0);
        const ext = Number(external_service_cost || 0);
        let nextScheduleId = null;

        const tx = db.transaction(async () => {
            await db.run(`UPDATE maintenance_schedules SET status = 'COMPLETED', completed_at = CURRENT_TIMESTAMP, last_service_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [s.id]);
            await db.run(
                `INSERT INTO maintenance_records (organization_id, asset_id, staff_id, schedule_id, notes, labor_cost, external_service_cost, parts_cost, total_cost)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
                [actor.organization_id, s.asset_id, actor.employee_id || 1, s.id, notes || 'Routine scheduled maintenance completed', labor, ext, Number((labor + ext).toFixed(2))]
            );
            if (s.is_recurring && s.interval_days && Number(s.interval_days) > 0) {
                const nextDate = new Date(Date.now() + Number(s.interval_days) * 86400000).toISOString();
                const r = await db.run(
                    `INSERT INTO maintenance_schedules (organization_id, asset_id, title, due_date, priority, notes, status, interval_days, timezone, is_recurring, restrict_on_overdue, assigned_staff_id, next_service_at)
                     VALUES (?, ?, ?, ?, ?, ?, 'UPCOMING', ?, ?, 1, ?, ?, ?)`,
                    [actor.organization_id, s.asset_id, s.title, nextDate, s.priority, s.notes, s.interval_days, s.timezone || 'UTC', s.restrict_on_overdue ? 1 : 0, s.assigned_staff_id, nextDate]
                );
                nextScheduleId = r.lastInsertRowid;
            }
        });
        await tx();
        return { message: 'Maintenance schedule marked completed', next_schedule_id: nextScheduleId };
    }

    async getSummary(user) {
        const db = connect();
        const unsafe = await db.get(`SELECT COUNT(*) as cnt FROM assets WHERE organization_id = ? AND (operational_condition = 'UNSAFE' OR safety_clearance_required = 1)`, [user.organization_id]);
        const openReqs = await db.get(`SELECT COUNT(*) as cnt FROM maintenance_requests WHERE organization_id = ? AND status NOT IN ('CLEARED', 'CLOSED', 'COMPLETED', 'CANCELLED', 'REJECTED')`, [user.organization_id]);
        const inspPending = await db.get(`SELECT COUNT(*) as cnt FROM maintenance_requests WHERE organization_id = ? AND status IN ('REPAIR_COMPLETED', 'INSPECTION_PENDING')`, [user.organization_id]);
        const costRows = await db.all(`SELECT currency_code, COALESCE(SUM(total_cost), 0) as total_cost FROM maintenance_records WHERE organization_id = ? GROUP BY currency_code`, [user.organization_id]);
        const schedules = await this.listSchedules(user);
        return {
            unsafe_assets: Number(unsafe?.cnt || 0),
            open_requests: Number(openReqs?.cnt || 0),
            inspection_pending: Number(inspPending?.cnt || 0),
            overdue_schedules: schedules.filter(s => s.is_overdue).length,
            total_recorded_costs: costRows.map(c => ({ currency_code: c.currency_code || 'USD', total_cost: Number(Number(c.total_cost || 0).toFixed(2)) }))
        };
    }
}

module.exports = new MaintenanceService();
