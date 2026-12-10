const taskRepository = require('../repositories/task.repository');
const { connect } = require('../db/database');
const { assertAssetInOrg, assertEmployeeInOrg, assertZoneInOrg } = require('../utils/tenantScope');
const {
    ROLES,
    canTransitionTaskStatus,
    canModifyTaskChecklistStructure,
    canToggleTaskChecklist,
    canAddTaskEvidence
} = require('../policies/authorization.policy');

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

            let timestampField = null;
            if (status === 'IN PROGRESS' && task.status === 'ASSIGNED') timestampField = 'started_at';
            if (status === 'COMPLETED') timestampField = 'completed_at';

            await taskRepository.updateStatus(taskId, req.user.organization_id, status, timestampField);

            const activityService = require('../services/activity.service');
            await activityService.logActivity(req.user, `UPDATED_TASK_STATUS_TO_${status.replace(/\s+/g, '_')}`, task.asset_id, taskId, task.zone_id, `Task "${task.title}" status changed to ${status}`);

            res.json({ message: 'Task status updated successfully', status });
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
}

module.exports = new TaskController();
