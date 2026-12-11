const { connect } = require('../db/database');
const workOrderRepository = require('../repositories/workOrder.repository');
const taskRepository = require('../repositories/task.repository');
const responsibilityService = require('./responsibility.service');
const auditService = require('./audit.service');
const { canAllocateAsset } = require('../policies/assetState.policy');
const { validateWorkOrderTransition, normalizeTaskStatus } = require('../policies/workLifecycle.policy');
const { assertZoneInOrg, assertAssetInOrg, assertEmployeeInOrg } = require('../utils/tenantScope');

function computeTaskMetrics(tasks = []) {
    const now = new Date();
    const total = tasks.length;
    let notStarted = 0;
    let inProgress = 0;
    let submitted = 0;
    let correctionRequested = 0;
    let completed = 0;
    let blocked = 0;
    let cancelled = 0;
    let overdue = 0;

    for (const t of tasks) {
        const st = normalizeTaskStatus(t.status) || t.status;
        if (st === 'CREATED' || st === 'ASSIGNED') notStarted++;
        else if (st === 'IN_PROGRESS') inProgress++;
        else if (st === 'SUBMITTED') submitted++;
        else if (st === 'CORRECTION_REQUESTED') correctionRequested++;
        else if (st === 'VERIFIED' || st === 'COMPLETED') completed++;
        else if (st === 'ON_HOLD') blocked++;
        else if (st === 'CANCELLED') cancelled++;

        if (t.due_date && !['VERIFIED', 'COMPLETED', 'CANCELLED'].includes(st) && new Date(t.due_date) < now) {
            overdue++;
        }
    }

    const activeTotal = total - cancelled;
    return {
        total_tasks: total,
        not_started: notStarted,
        in_progress: inProgress,
        submitted_for_review: submitted,
        correction_requested: correctionRequested,
        verified_completed: completed,
        blocked,
        cancelled,
        overdue,
        percent_verified: activeTotal > 0 ? Math.round((completed / activeTotal) * 100) : 0
    };
}

class WorkOrderService {
    async listWorkOrders(user, filters = {}) {
        const all = await workOrderRepository.listByOrg(user.organization_id, filters);
        let scoped = all;
        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(user);
            scoped = all.filter(wo => wo.zone_id && zones.includes(Number(wo.zone_id)));
        } else if (user.role_name === 'FIELD WORKER' || user.role_name === 'MAINTENANCE STAFF') {
            const db = connect();
            const empId = user.employee_id || -1;
            const myWoRows = await db.all(
                `SELECT DISTINCT work_order_id FROM tasks WHERE organization_id = ? AND assignee_id = ? AND work_order_id IS NOT NULL
                 UNION
                 SELECT DISTINCT work_order_id FROM work_order_resources WHERE organization_id = ? AND employee_id = ?`,
                [user.organization_id, empId, user.organization_id, empId]
            );
            const myWoIds = new Set(myWoRows.map(r => Number(r.work_order_id)));
            scoped = all.filter(wo => myWoIds.has(Number(wo.id)));
        }

        const enriched = [];
        for (const wo of scoped) {
            const tasks = await workOrderRepository.listTasksForWorkOrder(wo.id, user.organization_id);
            enriched.push({
                ...wo,
                verification_requirements: wo.verification_requirements_json ? JSON.parse(wo.verification_requirements_json) : null,
                progress: computeTaskMetrics(tasks)
            });
        }
        return enriched;
    }

    async getWorkOrderDetails(id, user) {
        const wo = await workOrderRepository.findById(id, user.organization_id);
        if (!wo) return null;

        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(user);
            if (!wo.zone_id || !zones.includes(Number(wo.zone_id))) return null;
        } else if (user.role_name === 'FIELD WORKER' || user.role_name === 'MAINTENANCE STAFF') {
            const db = connect();
            const hasAccess = await db.get(
                `SELECT 1 FROM tasks WHERE work_order_id = ? AND assignee_id = ?
                 UNION
                 SELECT 1 FROM work_order_resources WHERE work_order_id = ? AND employee_id = ?`,
                [wo.id, user.employee_id || -1, wo.id, user.employee_id || -1]
            );
            if (!hasAccess) return null;
        }

        const [tasks, resources] = await Promise.all([
            workOrderRepository.listTasksForWorkOrder(wo.id, user.organization_id),
            workOrderRepository.listResourcesForWorkOrder(wo.id, user.organization_id)
        ]);

        return {
            ...wo,
            verification_requirements: wo.verification_requirements_json ? JSON.parse(wo.verification_requirements_json) : null,
            progress: computeTaskMetrics(tasks),
            tasks,
            resources
        };
    }

    async createWorkOrder(actor, payload = {}) {
        const {
            title, description = null, work_type_id = null, zone_id = null,
            priority = 'MEDIUM', scheduled_start = null, due_date = null, timezone = 'UTC',
            status = 'PLANNED', team_id = null, verification_requirements = null,
            employee_ids = [], asset_ids = [], reservation_ids = []
        } = payload;

        if (!title || !String(title).trim()) {
            const err = new Error('Work order title is required');
            err.status = 400;
            throw err;
        }
        const cleanStatus = ['DRAFT', 'PLANNED', 'ACTIVE'].includes(String(status).toUpperCase()) ? String(status).toUpperCase() : 'PLANNED';
        const cleanPriority = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(String(priority).toUpperCase()) ? String(priority).toUpperCase() : 'MEDIUM';

        const db = connect();
        if (zone_id) await assertZoneInOrg(db, zone_id, actor.organization_id);
        if (work_type_id) {
            const wt = await db.get('SELECT id FROM work_types WHERE id = ? AND organization_id = ?', [Number(work_type_id), actor.organization_id]);
            if (!wt) {
                const err = new Error('Work type not found in organization');
                err.status = 404;
                throw err;
            }
        }
        if (team_id) {
            const tm = await db.get('SELECT id FROM teams WHERE id = ? AND organization_id = ?', [Number(team_id), actor.organization_id]);
            if (!tm) {
                const err = new Error('Team not found in organization');
                err.status = 404;
                throw err;
            }
        }

        // Validate allocated assets (must be in org, allocatable, and free of conflicting active assignments/reservations)
        const winStart = scheduled_start ? new Date(scheduled_start).toISOString() : new Date().toISOString();
        const winEnd = due_date ? new Date(due_date).toISOString() : winStart;
        for (const aid of (Array.isArray(asset_ids) ? asset_ids : [])) {
            const asset = await assertAssetInOrg(db, aid, actor.organization_id);
            const alloc = canAllocateAsset(asset);
            if (!alloc.allowed) {
                const err = new Error(`Asset "${asset.name}" unavailable for work order: ${alloc.reason}`);
                err.status = 409;
                throw err;
            }
            const activeAssign = await db.get(
                `SELECT id FROM assignments WHERE asset_id = ? AND returned_at IS NULL`,
                [asset.id]
            );
            if (activeAssign) {
                const err = new Error(`Asset "${asset.name}" has an active custody assignment and cannot be allocated`);
                err.status = 409;
                throw err;
            }
            const overlappingResv = await db.get(
                `SELECT id FROM asset_reservations
                 WHERE asset_id = ? AND organization_id = ? AND status = 'ACTIVE'
                   AND starts_at <= ? AND ends_at >= ?`,
                [asset.id, actor.organization_id, winEnd, winStart]
            );
            if (overlappingResv) {
                const err = new Error(`Asset "${asset.name}" has a conflicting active reservation`);
                err.status = 409;
                throw err;
            }
        }
        for (const eid of (Array.isArray(employee_ids) ? employee_ids : [])) {
            const emp = await assertEmployeeInOrg(db, eid, actor.organization_id);
            if (emp.employment_status && emp.employment_status !== 'ACTIVE') {
                const err = new Error(`Employee "${emp.first_name} ${emp.last_name}" is ${emp.employment_status} and cannot be allocated`);
                err.status = 409;
                throw err;
            }
        }
        for (const rid of (Array.isArray(reservation_ids) ? reservation_ids : [])) {
            const resv = await db.get('SELECT * FROM asset_reservations WHERE id = ? AND organization_id = ?', [Number(rid), actor.organization_id]);
            if (!resv) {
                const err = new Error('Referenced asset reservation not found in organization');
                err.status = 404;
                throw err;
            }
            if (resv.status !== 'ACTIVE') {
                const err = new Error(`Referenced reservation is ${resv.status} and cannot be attached`);
                err.status = 409;
                throw err;
            }
            const resvAsset = await assertAssetInOrg(db, resv.asset_id, actor.organization_id);
            const alloc = canAllocateAsset(resvAsset);
            if (!alloc.allowed) {
                const err = new Error(`Reserved asset "${resvAsset.name}" is unavailable: ${alloc.reason}`);
                err.status = 409;
                throw err;
            }
        }

        let responsibleOpsId = actor.role_name === 'OPERATIONS MANAGER' ? actor.id : null;
        let assignedSupId = null;
        if (zone_id) {
            const resolvedSup = await responsibilityService.resolveResponsibleUser({
                organizationId: actor.organization_id,
                zoneId: Number(zone_id),
                operationType: 'WORK_VERIFICATION'
            });
            if (resolvedSup.resolved && resolvedSup.source === 'ASSIGNED_SUPERVISOR') {
                assignedSupId = resolvedSup.user.user_id;
            } else if (resolvedSup.resolved && resolvedSup.user) {
                responsibleOpsId = resolvedSup.user.user_id;
            }
        }

        const code = await workOrderRepository.generateNextCode(actor.organization_id);
        const verifJson = verification_requirements ? JSON.stringify(verification_requirements) : null;

        let woId;
        const tx = db.transaction(async () => {
            woId = await workOrderRepository.create({
                organization_id: actor.organization_id,
                code,
                title: String(title).trim().slice(0, 160),
                description: description ? String(description).trim() : null,
                work_type_id: work_type_id ? Number(work_type_id) : null,
                zone_id: zone_id ? Number(zone_id) : null,
                responsible_ops_user_id: responsibleOpsId,
                assigned_supervisor_user_id: assignedSupId,
                priority: cleanPriority,
                scheduled_start,
                due_date,
                timezone,
                status: cleanStatus,
                team_id: team_id ? Number(team_id) : null,
                verification_requirements_json: verifJson,
                created_by_user_id: actor.id
            });

            for (const eid of (Array.isArray(employee_ids) ? employee_ids : [])) {
                await workOrderRepository.addResource({ organization_id: actor.organization_id, work_order_id: woId, employee_id: Number(eid) });
            }
            for (const aid of (Array.isArray(asset_ids) ? asset_ids : [])) {
                await workOrderRepository.addResource({ organization_id: actor.organization_id, work_order_id: woId, asset_id: Number(aid) });
            }
            for (const rid of (Array.isArray(reservation_ids) ? reservation_ids : [])) {
                const resv = await db.get('SELECT asset_id FROM asset_reservations WHERE id = ?', [Number(rid)]);
                await workOrderRepository.addResource({
                    organization_id: actor.organization_id,
                    work_order_id: woId,
                    asset_id: resv?.asset_id || null,
                    reservation_id: Number(rid)
                });
            }

            await auditService.record({
                actor,
                action: 'CREATED_WORK_ORDER',
                entityType: 'work_order',
                entityId: woId,
                newState: { code, title, status: cleanStatus, zone_id }
            });
        });
        await tx();

        return await this.getWorkOrderDetails(woId, actor);
    }

    async transitionWorkOrderStatus(actor, id, { status, reason = '', due_date = undefined } = {}) {
        const wo = await workOrderRepository.findById(id, actor.organization_id);
        if (!wo) {
            const err = new Error('Work order not found');
            err.status = 404;
            throw err;
        }
        const tasks = await workOrderRepository.listTasksForWorkOrder(wo.id, actor.organization_id);
        const allTasksCompleted = tasks.every(t => ['VERIFIED', 'COMPLETED', 'CANCELLED'].includes(normalizeTaskStatus(t.status)));
        const check = validateWorkOrderTransition(wo.status, status, {
            reason,
            allTasksCompleted,
            taskCount: tasks.length
        });
        if (!check.valid) {
            const err = new Error(check.error);
            err.status = check.status || 400;
            throw err;
        }

        const nextStatus = String(status).toUpperCase();
        const db = connect();
        await db.run(
            `UPDATE work_orders
             SET status = ?,
                 hold_reason = CASE WHEN ? = 'ON_HOLD' THEN ? ELSE hold_reason END,
                 cancel_reason = CASE WHEN ? = 'CANCELLED' THEN ? ELSE cancel_reason END,
                 completed_at = CASE WHEN ? = 'COMPLETED' THEN CURRENT_TIMESTAMP ELSE completed_at END,
                 due_date = COALESCE(?, due_date),
                 reschedule_reason = COALESCE(?, reschedule_reason),
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = ? AND organization_id = ?`,
            [
                nextStatus,
                nextStatus, reason || null,
                nextStatus, reason || null,
                nextStatus,
                due_date || null,
                due_date ? (reason || 'Rescheduled') : null,
                wo.id,
                actor.organization_id
            ]
        );

        await auditService.record({
            actor,
            action: `WORK_ORDER_${nextStatus}`,
            entityType: 'work_order',
            entityId: wo.id,
            previousState: { status: wo.status },
            newState: { status: nextStatus },
            reason: reason || null
        });

        return await this.getWorkOrderDetails(wo.id, actor);
    }

    async addTaskToWorkOrder(actor, workOrderId, payload = {}) {
        const wo = await workOrderRepository.findById(workOrderId, actor.organization_id);
        if (!wo) {
            const err = new Error('Work order not found');
            err.status = 404;
            throw err;
        }
        if (['COMPLETED', 'CANCELLED'].includes(wo.status)) {
            const err = new Error(`Cannot add tasks to a ${wo.status} work order`);
            err.status = 409;
            throw err;
        }
        if (actor.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(actor);
            if (!wo.zone_id || !zones.includes(Number(wo.zone_id))) {
                const err = new Error('Supervisors can only distribute tasks for work orders in their assigned or delegated zones');
                err.status = 403;
                throw err;
            }
        }

        const { title, description = null, assignee_id = null, asset_id = null, priority = wo.priority, due_date = wo.due_date, checklists = [], verification_requirements = null } = payload;
        if (!title || !String(title).trim()) {
            const err = new Error('Task title is required');
            err.status = 400;
            throw err;
        }

        const db = connect();
        if (assignee_id) await assertEmployeeInOrg(db, assignee_id, actor.organization_id);
        if (asset_id) {
            const asset = await assertAssetInOrg(db, asset_id, actor.organization_id);
            const alloc = canAllocateAsset(asset);
            if (!alloc.allowed) {
                const err = new Error(`Asset unavailable: ${alloc.reason}`);
                err.status = 409;
                throw err;
            }
        }

        const verifJson = verification_requirements
            ? JSON.stringify(verification_requirements)
            : wo.verification_requirements_json;

        const taskId = await taskRepository.create({
            organization_id: actor.organization_id,
            work_order_id: wo.id,
            asset_id: asset_id ? Number(asset_id) : null,
            title: String(title).trim(),
            description: description ? String(description).trim() : null,
            status: assignee_id ? 'ASSIGNED' : 'CREATED',
            priority: priority || 'MEDIUM',
            assignee_id: assignee_id ? Number(assignee_id) : null,
            zone_id: wo.zone_id || null,
            due_date: due_date || null,
            created_by_id: actor.id,
            verification_requirements_json: verifJson,
            checklists: Array.isArray(checklists) ? checklists : []
        });

        // Auto-activate PLANNED work order when first task is distributed
        if (wo.status === 'PLANNED' || wo.status === 'DRAFT') {
            await db.run(`UPDATE work_orders SET status = 'ACTIVE', updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [wo.id]);
        }

        await auditService.record({
            actor,
            action: 'DISTRIBUTED_WORK_ORDER_TASK',
            entityType: 'task',
            entityId: taskId,
            newState: { work_order_id: wo.id, assignee_id, title }
        });

        return await taskRepository.findById(taskId, actor);
    }

    async syncWorkOrderProgressStatus(workOrderId, orgId) {
        if (!workOrderId) return;
        const db = connect();
        const wo = await workOrderRepository.findById(workOrderId, orgId);
        if (!wo || ['CANCELLED', 'ON_HOLD', 'DRAFT'].includes(wo.status)) return;
        const tasks = await workOrderRepository.listTasksForWorkOrder(workOrderId, orgId);
        if (tasks.length === 0) return;

        const allDone = tasks.every(t => ['VERIFIED', 'COMPLETED', 'CANCELLED'].includes(normalizeTaskStatus(t.status)));
        const allSubmittedOrDone = tasks.every(t => ['SUBMITTED', 'VERIFIED', 'COMPLETED', 'CANCELLED'].includes(normalizeTaskStatus(t.status)));

        let nextStatus = wo.status;
        if (allDone) {
            nextStatus = 'PENDING_VERIFICATION'; // Remains PENDING_VERIFICATION until Manager/WO verification or auto-complete if all tasks verified
            // Actually if every task is already VERIFIED/COMPLETED, the work order can move to COMPLETED or PENDING_VERIFICATION
            // Let's set PENDING_VERIFICATION when tasks are SUBMITTED, and COMPLETED only when all tasks are VERIFIED/COMPLETED
            nextStatus = 'COMPLETED';
        } else if (allSubmittedOrDone) {
            nextStatus = 'PENDING_VERIFICATION';
        } else {
            nextStatus = 'ACTIVE';
        }

        if (nextStatus !== wo.status) {
            await db.run(
                `UPDATE work_orders
                 SET status = ?,
                     completed_at = CASE WHEN ? = 'COMPLETED' THEN CURRENT_TIMESTAMP ELSE completed_at END,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND organization_id = ?`,
                [nextStatus, nextStatus, workOrderId, orgId]
            );
        }
    }

    async getProgressSummary(user) {
        const orders = await this.listWorkOrders(user);
        const agg = {
            total_work_orders: orders.length,
            draft_or_planned: orders.filter(o => o.status === 'DRAFT' || o.status === 'PLANNED').length,
            active: orders.filter(o => o.status === 'ACTIVE').length,
            on_hold: orders.filter(o => o.status === 'ON_HOLD').length,
            pending_verification: orders.filter(o => o.status === 'PENDING_VERIFICATION').length,
            completed: orders.filter(o => o.status === 'COMPLETED').length,
            cancelled: orders.filter(o => o.status === 'CANCELLED').length,
            total_tasks: 0,
            not_started: 0,
            in_progress: 0,
            submitted_for_review: 0,
            correction_requested: 0,
            verified_completed: 0,
            overdue: 0,
            blocked: 0,
            cancelled: 0,
            last_updated_at: orders.length > 0 ? orders[0].updated_at || orders[0].created_at : null
        };
        for (const o of orders) {
            const p = o.progress || {};
            agg.total_tasks += p.total_tasks || 0;
            agg.not_started += p.not_started || 0;
            agg.in_progress += p.in_progress || 0;
            agg.submitted_for_review += p.submitted_for_review || 0;
            agg.correction_requested += p.correction_requested || 0;
            agg.verified_completed += p.verified_completed || 0;
            agg.overdue += p.overdue || 0;
            agg.blocked += p.blocked || 0;
            agg.cancelled += p.cancelled || 0;
        }
        return agg;
    }

    async listExceptions(user, filters = {}) {
        const all = await workOrderRepository.listExceptions(user.organization_id, filters);
        if (user.role_name === 'FIELD WORKER' || user.role_name === 'MAINTENANCE STAFF') {
            return all.filter(e => Number(e.requested_by_user_id) === Number(user.id));
        }
        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(user);
            return all.filter(e => {
                const z = e.task_zone_id || e.wo_zone_id;
                return Number(e.requested_by_user_id) === Number(user.id) || (z && zones.includes(Number(z)));
            });
        }
        return all;
    }

    async createException(actor, payload = {}) {
        const { work_order_id = null, task_id = null, exception_type, reason, requested_due_date = null } = payload;
        if (!exception_type || !reason || !String(reason).trim()) {
            const err = new Error('exception_type and reason are required');
            err.status = 400;
            throw err;
        }
        if (!work_order_id && !task_id) {
            const err = new Error('work_order_id or task_id is required');
            err.status = 400;
            throw err;
        }
        const db = connect();
        if (work_order_id) {
            const wo = await workOrderRepository.findById(work_order_id, actor.organization_id);
            if (!wo) {
                const err = new Error('Work order not found');
                err.status = 404;
                throw err;
            }
        }
        if (task_id) {
            const t = await db.get('SELECT id FROM tasks WHERE id = ? AND organization_id = ?', [Number(task_id), actor.organization_id]);
            if (!t) {
                const err = new Error('Task not found');
                err.status = 404;
                throw err;
            }
        }
        const res = await db.run(
            `INSERT INTO work_exception_requests (organization_id, work_order_id, task_id, requested_by_user_id, exception_type, reason, requested_due_date)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [actor.organization_id, work_order_id ? Number(work_order_id) : null, task_id ? Number(task_id) : null, actor.id, String(exception_type).toUpperCase(), String(reason).trim(), requested_due_date]
        );
        await auditService.record({
            actor,
            action: 'CREATED_WORK_EXCEPTION',
            entityType: 'work_exception',
            entityId: res.lastInsertRowid,
            newState: { work_order_id, task_id, exception_type },
            reason: String(reason).trim()
        });
        return await db.get('SELECT * FROM work_exception_requests WHERE id = ?', [res.lastInsertRowid]);
    }

    async reviewException(actor, id, { decision, review_notes = '' } = {}) {
        const cleanDecision = String(decision || '').toUpperCase();
        if (!['APPROVED', 'REJECTED'].includes(cleanDecision)) {
            const err = new Error('decision must be APPROVED or REJECTED');
            err.status = 400;
            throw err;
        }
        if (!String(review_notes || '').trim()) {
            const err = new Error('review_notes reason is required');
            err.status = 400;
            throw err;
        }
        const db = connect();
        const ex = await db.get('SELECT * FROM work_exception_requests WHERE id = ? AND organization_id = ?', [Number(id), actor.organization_id]);
        if (!ex) {
            const err = new Error('Exception request not found');
            err.status = 404;
            throw err;
        }
        if (ex.status !== 'PENDING') {
            const err = new Error(`Exception is already ${ex.status}`);
            err.status = 409;
            throw err;
        }
        if (Number(ex.requested_by_user_id) === Number(actor.id)) {
            const err = new Error('Requesters cannot approve their own work exception');
            err.status = 403;
            throw err;
        }
        if (actor.role_name === 'SITE / CREW SUPERVISOR') {
            let exZoneId = null;
            if (ex.task_id) {
                const t = await db.get('SELECT zone_id FROM tasks WHERE id = ?', [ex.task_id]);
                exZoneId = t?.zone_id || null;
            }
            if (!exZoneId && ex.work_order_id) {
                const w = await db.get('SELECT zone_id FROM work_orders WHERE id = ?', [ex.work_order_id]);
                exZoneId = w?.zone_id || null;
            }
            const zones = await responsibilityService.getEffectiveZonesForUser(actor);
            if (!exZoneId || !zones.includes(Number(exZoneId))) {
                const err = new Error('Supervisors can only review exceptions within their assigned or delegated zones');
                err.status = 403;
                throw err;
            }
        }
        await db.run(
            `UPDATE work_exception_requests SET status = ?, reviewed_by_user_id = ?, review_notes = ?, reviewed_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [cleanDecision, actor.id, String(review_notes).trim(), ex.id]
        );
        if (cleanDecision === 'APPROVED' && ex.exception_type === 'DEADLINE_EXTENSION' && ex.requested_due_date) {
            if (ex.task_id) await db.run('UPDATE tasks SET due_date = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [ex.requested_due_date, ex.task_id]);
            if (ex.work_order_id) await db.run('UPDATE work_orders SET due_date = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [ex.requested_due_date, ex.work_order_id]);
        }
        await auditService.record({
            actor,
            action: `WORK_EXCEPTION_${cleanDecision}`,
            entityType: 'work_exception',
            entityId: ex.id,
            newState: { status: cleanDecision },
            reason: String(review_notes).trim()
        });
        return await db.get('SELECT * FROM work_exception_requests WHERE id = ?', [ex.id]);
    }
}

module.exports = new WorkOrderService();
module.exports.computeTaskMetrics = computeTaskMetrics;
