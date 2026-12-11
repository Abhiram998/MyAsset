const taskRepository = require('../repositories/task.repository');
const taskVerificationService = require('../services/taskVerification.service');
const workOrderService = require('../services/workOrder.service');
const { normalizeTaskStatus } = require('../policies/workLifecycle.policy');
const { connect } = require('../db/database');
const { assertAssetInOrg, assertEmployeeInOrg, assertZoneInOrg } = require('../utils/tenantScope');
const {
    ROLES,
    canTransitionTaskStatus,
    canModifyTaskChecklistStructure,
    canToggleTaskChecklist,
    canAddTaskEvidence
} = require('../policies/authorization.policy');

function parseMultipartSingleFile(req) {
    const ct = String(req.headers['content-type'] || '');
    const m = ct.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
    if (!m || !Buffer.isBuffer(req.body)) return null;
    const boundary = Buffer.from('--' + (m[1] || m[2]));
    const parts = [];
    let pos = req.body.indexOf(boundary);
    while (pos !== -1) {
        const next = req.body.indexOf(boundary, pos + boundary.length);
        if (next === -1) break;
        const slice = req.body.slice(pos + boundary.length + 2, next - 2); // strip leading/trailing CRLF
        if (slice.length > 0) parts.push(slice);
        pos = next;
    }
    let fileResult = null;
    let evidenceType = 'PHOTO';
    for (const part of parts) {
        const headerEnd = part.indexOf(Buffer.from('\r\n\r\n'));
        if (headerEnd === -1) continue;
        const headerStr = part.slice(0, headerEnd).toString('utf8');
        const bodyBuf = part.slice(headerEnd + 4);
        const nameMatch = headerStr.match(/name="([^"]+)"/i);
        const fileMatch = headerStr.match(/filename="([^"]*)"/i);
        const typeMatch = headerStr.match(/Content-Type:\s*([^\r\n]+)/i);
        if (nameMatch && nameMatch[1] === 'evidence_type') {
            evidenceType = bodyBuf.toString('utf8').trim();
        } else if (fileMatch) {
            fileResult = {
                filename: fileMatch[1],
                mimeType: typeMatch ? typeMatch[1].trim() : 'application/octet-stream',
                buffer: bodyBuf
            };
        }
    }
    return fileResult ? { ...fileResult, evidence_type: evidenceType } : null;
}

class TaskController {
    async getAllTasks(req, res) {
        try {
            const filters = {
                status: req.query.status,
                assignee_id: req.query.assignee_id ? Number(req.query.assignee_id) : undefined,
                asset_id: req.query.asset_id ? Number(req.query.asset_id) : undefined,
                search: req.query.search
            };
            const tasks = await taskRepository.findAll(req.user, filters);
            res.json(tasks);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }

    async getTaskById(req, res) {
        try {
            const task = await taskRepository.findById(req.params.id, req.user);
            if (!task) return res.status(404).json({ error: 'Task not found or access denied' });
            res.json(task);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }

    async createTask(req, res) {
        try {
            const { title, description, asset_id, assignee_id, zone_id, due_date, checklists } = req.body || {};
            if (!title || typeof title !== 'string' || !title.trim()) {
                return res.status(400).json({ error: 'Task title is required' });
            }

            const db = connect();
            const orgId = req.user.organization_id;
            if (asset_id) await assertAssetInOrg(db, asset_id, orgId);
            if (assignee_id) await assertEmployeeInOrg(db, assignee_id, orgId);
            if (zone_id) {
                await assertZoneInOrg(db, zone_id, orgId);
                if (req.user.role_name === ROLES.SUPERVISOR) {
                    const inZone = await db.prepare('SELECT 1 FROM employee_zones WHERE employee_id = ? AND zone_id = ?')
                        .get(req.user.employee_id, Number(zone_id));
                    if (!inZone) {
                        return res.status(403).json({ error: 'Supervisors can only create tasks in their assigned zones' });
                    }
                }
            }

            const taskData = {
                organization_id: orgId,
                created_by_id: req.user.id,
                title: title.trim(),
                description: description ? String(description).trim() : null,
                status: 'ASSIGNED',
                asset_id: asset_id ? Number(asset_id) : null,
                assignee_id: assignee_id ? Number(assignee_id) : null,
                zone_id: zone_id ? Number(zone_id) : null,
                due_date: due_date || null,
                checklists: Array.isArray(checklists) ? checklists : undefined
            };
            const id = await taskRepository.create(taskData);

            const activityService = require('../services/activity.service');
            await activityService.logActivity(req.user, 'CREATED_TASK', taskData.asset_id, id, taskData.zone_id, `Created task: ${taskData.title}`);

            res.status(201).json({ id, message: 'Task created successfully' });
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to create task' });
        }
    }

    async updateTaskStatus(req, res) {
        try {
            const taskId = Number(req.params.id);
            const { status } = req.body || {};

            const task = await taskRepository.findById(taskId, req.user);
            if (!task) return res.status(404).json({ error: 'Task not found or access denied' });

            const decision = canTransitionTaskStatus(req.user, task, status);
            if (!decision.allowed) {
                return res.status(decision.code || 403).json({ error: decision.reason });
            }

            const canonicalStatus = normalizeTaskStatus(status);
            if (!canonicalStatus) {
                return res.status(400).json({ error: `Invalid task status: ${status}` });
            }

            let timestampField = null;
            if (canonicalStatus === 'IN_PROGRESS' && (task.status === 'ASSIGNED' || task.status === 'CREATED')) timestampField = 'started_at';
            if (canonicalStatus === 'COMPLETED') timestampField = 'completed_at';

            await taskRepository.updateStatus(taskId, req.user.organization_id, canonicalStatus, timestampField);
            if (task.work_order_id) {
                await workOrderService.syncWorkOrderProgressStatus(task.work_order_id, req.user.organization_id);
            }

            const activityService = require('../services/activity.service');
            await activityService.logActivity(req.user, `UPDATED_TASK_STATUS_TO_${canonicalStatus.replace(/\s+/g, '_')}`, task.asset_id, taskId, task.zone_id, `Task "${task.title}" status changed to ${canonicalStatus}`);

            res.json({ message: 'Task status updated successfully', status: canonicalStatus });
        } catch (error) {
            res.status(500).json({ error: 'Failed to update task status' });
        }
    }

    async addChecklistItem(req, res) {
        try {
            if (!canModifyTaskChecklistStructure(req.user)) {
                return res.status(403).json({ error: 'Forbidden: Insufficient permissions to modify task checklist' });
            }
            const taskId = Number(req.params.id);
            const { text } = req.body || {};
            if (!text || typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'Item text is required' });

            const task = await taskRepository.findById(taskId, req.user);
            if (!task) return res.status(404).json({ error: 'Task not found' });

            const id = await taskRepository.addChecklist(taskId, text.trim());
            res.status(201).json({ id, message: 'Checklist item added' });
        } catch (error) {
            res.status(500).json({ error: 'Failed to add checklist item' });
        }
    }

    async toggleChecklistItem(req, res) {
        try {
            const checklistId = Number(req.params.itemId);
            const { is_completed } = req.body || {};

            const item = await taskRepository.findChecklistById(checklistId);
            if (!item || Number(item.organization_id) !== Number(req.user.organization_id)) {
                return res.status(404).json({ error: 'Checklist item not found' });
            }

            const task = await taskRepository.findById(item.task_id, req.user);
            if (!task || !canToggleTaskChecklist(req.user, task)) {
                return res.status(403).json({ error: 'Forbidden: You cannot modify this checklist item' });
            }

            await taskRepository.toggleChecklist(checklistId, !!is_completed);
            res.json({ message: 'Checklist item updated' });
        } catch (error) {
            res.status(500).json({ error: 'Failed to update checklist item' });
        }
    }

    async addEvidence(req, res) {
        try {
            const taskId = Number(req.params.id);
            const { file_path } = req.body || {};
            if (!file_path || typeof file_path !== 'string' || !file_path.trim()) {
                return res.status(400).json({ error: 'file_path is required' });
            }

            const task = await taskRepository.findById(taskId, req.user);
            if (!task) return res.status(404).json({ error: 'Task not found' });
            if (!canAddTaskEvidence(req.user, task)) {
                return res.status(403).json({ error: 'Forbidden: You cannot submit evidence for this task' });
            }

            const id = await taskRepository.addEvidence(taskId, file_path.trim());
            res.status(201).json({ id, message: 'Evidence recorded' });
        } catch (error) {
            res.status(500).json({ error: 'Failed to record evidence' });
        }
    }

    async uploadEvidence(req, res) {
        try {
            const taskId = Number(req.params.id);
            let parsed = null;
            if (String(req.headers['content-type'] || '').includes('multipart/form-data')) {
                parsed = parseMultipartSingleFile(req);
            } else if (req.body && req.body.content_base64) {
                parsed = {
                    filename: req.body.filename || 'evidence.bin',
                    mimeType: req.body.mime_type || 'application/octet-stream',
                    buffer: Buffer.from(String(req.body.content_base64), 'base64'),
                    evidence_type: req.body.evidence_type || 'PHOTO'
                };
            }
            if (!parsed) {
                return res.status(400).json({ error: 'No valid file upload payload provided' });
            }
            const created = await taskVerificationService.uploadEvidenceFile(req.user, taskId, parsed);
            res.status(201).json(created);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to upload evidence' });
        }
    }

    async downloadEvidence(req, res) {
        try {
            const { evidence, buffer } = await taskVerificationService.downloadEvidenceFile(req.user, req.params.evidenceId);
            res.setHeader('Content-Type', evidence.mime_type || 'application/octet-stream');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            const safeFilename = String(evidence.original_filename || 'evidence').replace(/["\r\n]/g, '_');
            res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
            res.send(buffer);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to retrieve evidence' });
        }
    }

    async submitTask(req, res) {
        try {
            const result = await taskVerificationService.submitTask(req.user, Number(req.params.id), req.body || {});
            res.status(201).json(result);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to submit task' });
        }
    }

    async verifyTask(req, res) {
        try {
            const updated = await taskVerificationService.verifyOrRejectTask(req.user, Number(req.params.id), req.body || {});
            res.json(updated);
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to verify task' });
        }
    }

    async offlineSync(req, res) {
        try {
            const results = await taskVerificationService.syncOfflineWorkEvents(req.user, req.body?.events);
            res.json({ results });
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to sync offline task events' });
        }
    }
}

module.exports = new TaskController();
