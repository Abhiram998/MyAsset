const { connect } = require('../db/database');
const taskRepository = require('../repositories/task.repository');
const workOrderService = require('./workOrder.service');
const responsibilityService = require('./responsibility.service');
const auditService = require('./audit.service');
const { getStorageProvider } = require('./storage.service');
const { normalizeTaskStatus } = require('../policies/workLifecycle.policy');
const { canTransitionTaskStatus, canAddTaskEvidence, canToggleTaskChecklist } = require('../policies/authorization.policy');

function parseRequirements(raw) {
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try { return JSON.parse(raw); } catch (_) { return {}; }
}

class TaskVerificationService {
    async uploadEvidenceFile(actor, taskId, { filename, mimeType, buffer, evidence_type = 'PHOTO' } = {}) {
        const task = await taskRepository.findById(taskId, actor);
        if (!task) {
            const err = new Error('Task not found or access denied');
            err.status = 404;
            throw err;
        }
        if (!canAddTaskEvidence(actor, task)) {
            const err = new Error('Forbidden: you cannot upload evidence to this task');
            err.status = 403;
            throw err;
        }
        const st = normalizeTaskStatus(task.status);
        if (st === 'COMPLETED' || st === 'VERIFIED' || st === 'CANCELLED') {
            const err = new Error(`Cannot upload evidence to a ${st} task`);
            err.status = 409;
            throw err;
        }
        const allowedTypes = new Set(['BEFORE_PHOTO', 'AFTER_PHOTO', 'PHOTO', 'DOCUMENT', 'NOTE']);
        const cleanType = allowedTypes.has(String(evidence_type).toUpperCase()) ? String(evidence_type).toUpperCase() : 'PHOTO';

        const storage = getStorageProvider();
        const stored = await storage.putObject({
            organizationId: actor.organization_id,
            filename,
            mimeType,
            buffer
        });

        const db = connect();
        const res = await db.run(
            `INSERT INTO task_evidence (
                task_id, organization_id, file_path, evidence_type, original_filename,
                mime_type, file_size, storage_key, storage_provider, uploaded_by_user_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                task.id,
                actor.organization_id,
                stored.storage_key,
                cleanType,
                stored.original_filename,
                stored.mime_type,
                stored.file_size,
                stored.storage_key,
                stored.provider,
                actor.id
            ]
        );
        const evId = res.lastInsertRowid;
        await db.run(`UPDATE task_evidence SET file_path = ? WHERE id = ?`, [`/api/v1/tasks/evidence/${evId}/download`, evId]);

        await auditService.record({
            actor,
            action: 'UPLOADED_TASK_EVIDENCE',
            entityType: 'task',
            entityId: task.id,
            newState: { evidence_id: evId, evidence_type: cleanType, mime_type: stored.mime_type, file_size: stored.file_size }
        });

        return await db.get('SELECT * FROM task_evidence WHERE id = ?', [evId]);
    }

    async downloadEvidenceFile(actor, evidenceId) {
        const db = connect();
        const ev = await db.get(
            `SELECT te.*, t.organization_id as task_org_id
             FROM task_evidence te
             JOIN tasks t ON te.task_id = t.id
             WHERE te.id = ? AND t.organization_id = ?`,
            [Number(evidenceId), actor.organization_id]
        );
        if (!ev) {
            const err = new Error('Evidence not found or access denied');
            err.status = 404;
            throw err;
        }
        const task = await taskRepository.findById(ev.task_id, actor);
        if (!task) {
            const err = new Error('Access denied');
            err.status = 403;
            throw err;
        }
        if (!ev.storage_key) {
            const err = new Error('Evidence has no binary file attached');
            err.status = 404;
            throw err;
        }
        const storage = getStorageProvider();
        const buffer = await storage.getObject({ organizationId: actor.organization_id, storageKey: ev.storage_key });
        return { evidence: ev, buffer };
    }

    async submitTask(actor, taskId, payload = {}) {
        const task = await taskRepository.findById(taskId, actor);
        if (!task) {
            const err = new Error('Task not found or access denied');
            err.status = 404;
            throw err;
        }
        const decision = canTransitionTaskStatus(actor, task, 'SUBMITTED');
        if (!decision.allowed) {
            const err = new Error(decision.reason);
            err.status = decision.code || 403;
            throw err;
        }

        const reqs = parseRequirements(task.verification_requirements_json);
        const checklists = task.checklists || [];
        const evidence = task.evidence || [];

        if (reqs.checklist || checklists.length > 0) {
            const incomplete = checklists.filter(c => !c.is_completed);
            if (incomplete.length > 0 && reqs.checklist !== false) {
                const err = new Error(`All ${incomplete.length} checklist item(s) must be completed before submission`);
                err.status = 400;
                throw err;
            }
        }

        const completionNotes = payload.completion_notes ? String(payload.completion_notes).trim() : '';
        if (reqs.notes && !completionNotes) {
            const err = new Error('Completion notes are required for this task');
            err.status = 400;
            throw err;
        }
        if (reqs.photo && !evidence.some(e => ['PHOTO', 'BEFORE_PHOTO', 'AFTER_PHOTO'].includes(e.evidence_type))) {
            const err = new Error('At least one work photograph is required before submission');
            err.status = 400;
            throw err;
        }
        if (reqs.before_photo && !evidence.some(e => e.evidence_type === 'BEFORE_PHOTO')) {
            const err = new Error('A BEFORE_PHOTO evidence upload is required');
            err.status = 400;
            throw err;
        }
        if (reqs.after_photo && !evidence.some(e => e.evidence_type === 'AFTER_PHOTO')) {
            const err = new Error('An AFTER_PHOTO evidence upload is required');
            err.status = 400;
            throw err;
        }
        if (reqs.document && !evidence.some(e => e.evidence_type === 'DOCUMENT')) {
            const err = new Error('A DOCUMENT attachment is required');
            err.status = 400;
            throw err;
        }
        if (reqs.measurement && (!payload.measurements || Object.keys(payload.measurements).length === 0)) {
            const err = new Error('Numeric measurements/readings are required for this task');
            err.status = 400;
            throw err;
        }

        const db = connect();
        let qrConfirmedAssetId = payload.qr_confirmed_asset_id ? Number(payload.qr_confirmed_asset_id) : null;
        if (payload.qr_token) {
            const qrAsset = await db.get('SELECT id FROM assets WHERE qr_token = ? AND organization_id = ?', [String(payload.qr_token).trim(), actor.organization_id]);
            if (!qrAsset) {
                const err = new Error('Invalid QR confirmation token');
                err.status = 400;
                throw err;
            }
            qrConfirmedAssetId = qrAsset.id;
        }
        if (reqs.qr_confirm) {
            if (!qrConfirmedAssetId || (task.asset_id && Number(qrConfirmedAssetId) !== Number(task.asset_id))) {
                const err = new Error('QR asset confirmation matching the assigned asset is required');
                err.status = 400;
                throw err;
            }
        }

        const prevSubs = await db.all('SELECT id FROM task_submissions WHERE task_id = ? AND organization_id = ?', [task.id, actor.organization_id]);
        const attemptNumber = prevSubs.length + 1;

        let submissionId;
        const tx = db.transaction(async () => {
            const lock = await db.run(
                `UPDATE tasks SET status = 'SUBMITTED', submitted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND organization_id = ? AND status IN ('IN_PROGRESS', 'IN PROGRESS', 'CORRECTION_REQUESTED')`,
                [task.id, actor.organization_id]
            );
            if (!lock || lock.changes === 0) {
                const err = new Error('Task cannot be submitted from its current state');
                err.status = 409;
                throw err;
            }

            const subRes = await db.run(
                `INSERT INTO task_submissions (
                    organization_id, task_id, submitted_by_user_id, employee_id, attempt_number,
                    completion_notes, measurements_json, qr_confirmed_asset_id, evidence_snapshot_json,
                    requirements_snapshot_json, status
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SUBMITTED')`,
                [
                    actor.organization_id,
                    task.id,
                    actor.id,
                    actor.employee_id || null,
                    attemptNumber,
                    completionNotes || null,
                    payload.measurements ? JSON.stringify(payload.measurements) : null,
                    qrConfirmedAssetId,
                    JSON.stringify(evidence.map(e => ({ id: e.id, evidence_type: e.evidence_type, original_filename: e.original_filename }))),
                    JSON.stringify(reqs)
                ]
            );
            submissionId = subRes.lastInsertRowid;

            await db.run(`UPDATE task_evidence SET submission_id = ? WHERE task_id = ? AND submission_id IS NULL`, [submissionId, task.id]);

            await auditService.record({
                actor,
                action: 'SUBMITTED_TASK_WORK',
                entityType: 'task',
                entityId: task.id,
                newState: { submission_id: submissionId, attempt_number: attemptNumber, status: 'SUBMITTED' }
            });
        });
        await tx();

        if (task.work_order_id) {
            await workOrderService.syncWorkOrderProgressStatus(task.work_order_id, actor.organization_id);
        }

        let verifier = null;
        if (task.zone_id) {
            verifier = await responsibilityService.resolveResponsibleUser({
                organizationId: actor.organization_id,
                zoneId: task.zone_id,
                operationType: 'WORK_VERIFICATION'
            });
        }

        return {
            submission_id: submissionId,
            attempt_number: attemptNumber,
            status: 'SUBMITTED',
            responsible_verifier: verifier
        };
    }

    async verifyOrRejectTask(actor, taskId, { decision, notes = '' } = {}) {
        const cleanDecision = String(decision || '').trim().toUpperCase();
        if (!['VERIFIED', 'CORRECTION_REQUESTED'].includes(cleanDecision)) {
            const err = new Error('decision must be VERIFIED or CORRECTION_REQUESTED');
            err.status = 400;
            throw err;
        }
        if (!String(notes || '').trim()) {
            const err = new Error('Verification or correction notes are required');
            err.status = 400;
            throw err;
        }

        const task = await taskRepository.findById(taskId, actor);
        if (!task) {
            const err = new Error('Task not found or access denied');
            err.status = 404;
            throw err;
        }
        if (normalizeTaskStatus(task.status) !== 'SUBMITTED') {
            const err = new Error(`Task must be in SUBMITTED state to verify (current: ${task.status})`);
            err.status = 409;
            throw err;
        }

        const db = connect();
        const latestSub = await db.get(
            `SELECT * FROM task_submissions WHERE task_id = ? AND organization_id = ? ORDER BY attempt_number DESC, id DESC LIMIT 1`,
            [task.id, actor.organization_id]
        );
        if ((task.assignee_id && Number(task.assignee_id) === Number(actor.employee_id)) ||
            (latestSub && Number(latestSub.submitted_by_user_id) === Number(actor.id))) {
            const err = new Error('Workers cannot verify or approve their own submitted work');
            err.status = 403;
            throw err;
        }

        if (actor.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(actor);
            if (!task.zone_id || !zones.includes(Number(task.zone_id))) {
                const err = new Error('Supervisors can only verify work within their assigned or delegated zones');
                err.status = 403;
                throw err;
            }
        } else if (actor.role_name === 'OPERATIONS MANAGER' && task.zone_id) {
            const resolved = await responsibilityService.resolveResponsibleUser({
                organizationId: actor.organization_id,
                zoneId: task.zone_id,
                operationType: 'WORK_VERIFICATION'
            });
            if (!resolved.resolved && resolved.reason === 'RESPONSIBILITY_ASSIGNMENT_REQUIRED') {
                const err = new Error('Multiple Operations Managers exist without an explicit zone assignment; Admin must assign zone responsibility first');
                err.status = 409;
                throw err;
            }
        } else if (!['ADMIN', 'OPERATIONS MANAGER'].includes(actor.role_name)) {
            const err = new Error('Only Supervisors, Operations Managers, or Admins can verify work');
            err.status = 403;
            throw err;
        }

        const nextTaskStatus = cleanDecision === 'VERIFIED' ? 'COMPLETED' : 'CORRECTION_REQUESTED';

        const tx = db.transaction(async () => {
            const lock = await db.run(
                `UPDATE tasks
                 SET status = ?,
                     verified_at = CASE WHEN ? = 'COMPLETED' THEN CURRENT_TIMESTAMP ELSE verified_at END,
                     completed_at = CASE WHEN ? = 'COMPLETED' THEN CURRENT_TIMESTAMP ELSE completed_at END,
                     verified_by_user_id = CASE WHEN ? = 'COMPLETED' THEN ? ELSE verified_by_user_id END,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND organization_id = ? AND status IN ('SUBMITTED', 'VERIFICATION')`,
                [nextTaskStatus, nextTaskStatus, nextTaskStatus, nextTaskStatus, actor.id, task.id, actor.organization_id]
            );
            if (!lock || lock.changes === 0) {
                const err = new Error('Task submission was already processed concurrently');
                err.status = 409;
                throw err;
            }

            if (latestSub) {
                await db.run(`UPDATE task_submissions SET status = ? WHERE id = ?`, [cleanDecision, latestSub.id]);
                await db.run(
                    `INSERT INTO task_verification_history (organization_id, task_id, submission_id, reviewer_user_id, decision, notes)
                     VALUES (?, ?, ?, ?, ?, ?)`,
                    [actor.organization_id, task.id, latestSub.id, actor.id, cleanDecision, String(notes).trim()]
                );
            }

            await auditService.record({
                actor,
                action: `TASK_${cleanDecision}`,
                entityType: 'task',
                entityId: task.id,
                previousState: { status: 'SUBMITTED' },
                newState: { status: nextTaskStatus },
                reason: String(notes).trim()
            });
        });
        await tx();

        if (task.work_order_id) {
            await workOrderService.syncWorkOrderProgressStatus(task.work_order_id, actor.organization_id);
        }

        return await taskRepository.findById(task.id, actor);
    }

    async syncOfflineWorkEvents(actor, events = []) {
        if (!Array.isArray(events) || events.length === 0) {
            const err = new Error('events array is required');
            err.status = 400;
            throw err;
        }
        const db = connect();
        const ordered = [...events].sort((a, b) => new Date(a.client_timestamp || 0) - new Date(b.client_timestamp || 0));
        const results = [];

        for (const ev of ordered) {
            const key = String(ev.idempotency_key || '').trim();
            if (!key || !ev.task_id || !ev.event_type) {
                results.push({ idempotency_key: key || null, status: 'REJECTED', error: 'idempotency_key, task_id, and event_type are required' });
                continue;
            }
            const existing = await db.get(
                'SELECT * FROM work_offline_events WHERE organization_id = ? AND idempotency_key = ?',
                [actor.organization_id, key]
            );
            if (existing) {
                results.push({ idempotency_key: key, status: 'DUPLICATE', sync_status: existing.sync_status });
                continue;
            }

            const taskId = Number(ev.task_id);
            const evType = String(ev.event_type).toUpperCase();
            let ts;

            try {
                if (!Number.isInteger(taskId) || taskId <= 0) {
                    const badTaskErr = new Error('Valid numeric task_id is required');
                    badTaskErr.status = 400;
                    throw badTaskErr;
                }
                if (ev.client_timestamp) {
                    const parsedDate = new Date(ev.client_timestamp);
                    if (Number.isNaN(parsedDate.getTime())) {
                        const badDateErr = new Error('Invalid client_timestamp');
                        badDateErr.status = 400;
                        throw badDateErr;
                    }
                    ts = parsedDate.toISOString();
                } else {
                    ts = new Date().toISOString();
                }

                const task = await taskRepository.findById(taskId, actor);
                if (!task) {
                    const notFoundErr = new Error('Task not found or access denied');
                    notFoundErr.status = 404;
                    throw notFoundErr;
                }
                const currentTaskStatus = normalizeTaskStatus(task.status);
                if (['COMPLETED', 'VERIFIED', 'CANCELLED'].includes(currentTaskStatus)) {
                    const closedErr = new Error(`Task is already ${currentTaskStatus} and cannot accept offline updates`);
                    closedErr.status = 409;
                    throw closedErr;
                }

                if (evType === 'TASK_START') {
                    const dec = canTransitionTaskStatus(actor, task, 'IN_PROGRESS');
                    if (!dec.allowed) {
                        const decErr = new Error(dec.reason);
                        decErr.status = dec.code || 409;
                        throw decErr;
                    }
                    await taskRepository.updateStatus(task.id, actor.organization_id, 'IN_PROGRESS', 'started_at');
                } else if (evType === 'CHECKLIST_TOGGLE') {
                    if (!canToggleTaskChecklist(actor, task)) {
                        const forbErr = new Error('Forbidden');
                        forbErr.status = 403;
                        throw forbErr;
                    }
                    const item = await taskRepository.findChecklistById(Number(ev.checklist_item_id));
                    if (!item || Number(item.organization_id) !== Number(actor.organization_id) || Number(item.task_id) !== Number(task.id)) {
                        const itemErr = new Error('Checklist item does not belong to this task');
                        itemErr.status = 404;
                        throw itemErr;
                    }
                    await taskRepository.toggleChecklist(item.id, Boolean(ev.is_completed));
                } else if (evType === 'PROGRESS_NOTE') {
                    if (!canAddTaskEvidence(actor, task)) {
                        const forbErr = new Error('Forbidden');
                        forbErr.status = 403;
                        throw forbErr;
                    }
                    await db.run(
                        `INSERT INTO activity (organization_id, employee_id, action, task_id, zone_id, details)
                         VALUES (?, ?, 'OFFLINE_PROGRESS_NOTE', ?, ?, ?)`,
                        [actor.organization_id, actor.employee_id || null, task.id, task.zone_id || null, String(ev.note || '').slice(0, 500)]
                    );
                } else if (evType === 'TASK_SUBMIT') {
                    await this.submitTask(actor, task.id, ev.payload || {});
                } else {
                    const unsupErr = new Error(`Unsupported offline work event_type: ${evType}`);
                    unsupErr.status = 400;
                    throw unsupErr;
                }

                await db.run(
                    `INSERT INTO work_offline_events (organization_id, user_id, employee_id, task_id, event_type, idempotency_key, client_timestamp, payload_json, sync_status, sync_reason)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'SYNCED', 'OK')`,
                    [actor.organization_id, actor.id, actor.employee_id || null, task.id, evType, key, ts, JSON.stringify(ev.payload || {})]
                );
                results.push({ idempotency_key: key, status: 'SYNCED' });
            } catch (err) {
                const outcome = err.status === 409 ? 'CONFLICTED' : 'REJECTED';
                const safeTs = ts || new Date().toISOString();
                await db.run(
                    `INSERT INTO work_offline_events (organization_id, user_id, employee_id, task_id, event_type, idempotency_key, client_timestamp, payload_json, sync_status, sync_reason)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [actor.organization_id, actor.id, actor.employee_id || null, Number.isInteger(taskId) && taskId > 0 ? taskId : null, evType, key, safeTs, JSON.stringify(ev.payload || {}), outcome, err.message]
                );
                results.push({ idempotency_key: key, status: outcome, error: err.message });
            }
        }
        return results;
    }
}

module.exports = new TaskVerificationService();
