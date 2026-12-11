const { connect } = require('../db/database');
const responsibilityService = require('../services/responsibility.service');

class TaskRepository {
    async findAll(user, filters = {}) {
        const db = connect();
        let query = `
            SELECT t.*, 
                   a.name as asset_name, a.tag_id as asset_tag,
                   e.first_name || ' ' || e.last_name as assigned_name,
                   z.name as zone_name,
                   (SELECT COUNT(*) FROM task_checklists WHERE task_id = t.id) as checklist_total,
                   (SELECT COUNT(*) FROM task_checklists WHERE task_id = t.id AND is_completed = TRUE) as checklist_completed
            FROM tasks t
            LEFT JOIN assets a ON t.asset_id = a.id
            LEFT JOIN employees e ON t.assignee_id = e.id
            LEFT JOIN zones z ON t.zone_id = z.id
            WHERE t.organization_id = ?
        `;
        const params = [user.organization_id];

        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const zoneIds = await responsibilityService.getEffectiveZonesForUser(user);
            if (!zoneIds.length) {
                return [];
            }
            const placeholders = zoneIds.map(() => '?').join(',');
            query += ` AND (
                t.zone_id IN (${placeholders})
                OR t.assignee_id IN (
                    SELECT employee_id FROM employee_zones
                    WHERE zone_id IN (${placeholders})
                )
            )`;
            params.push(...zoneIds, ...zoneIds);
        } else if (user.role_name === 'MAINTENANCE STAFF') {
            query += ` AND (
                t.asset_id IN (SELECT asset_id FROM maintenance_schedules) 
                OR t.asset_id IN (SELECT asset_id FROM maintenance_requests)
            )`;
        } else if (user.role_name === 'FIELD WORKER') {
            query += ` AND t.assignee_id = ?`;
            params.push(user.employee_id);
        }

        if (filters.status) {
            query += ` AND t.status = ?`;
            params.push(filters.status);
        }
        if (filters.assignee_id) {
            query += ` AND t.assignee_id = ?`;
            params.push(filters.assignee_id);
        }
        if (filters.asset_id) {
            query += ` AND t.asset_id = ?`;
            params.push(filters.asset_id);
        }
        if (filters.search) {
            query += ` AND (t.title LIKE ? OR t.description LIKE ? OR a.name LIKE ?)`;
            const term = `%${filters.search}%`;
            params.push(term, term, term);
        }

        query += ` ORDER BY t.created_at DESC`;
        return await db.prepare(query).all(...params);
    }

    async create(taskData) {
        const db = connect();
        const {
            organization_id, work_order_id = null, asset_id, title, description,
            status, priority = 'MEDIUM', assignee_id, zone_id, due_date, created_by_id,
            verification_requirements_json = null, checklists
        } = taskData;
        
        let taskId;
        const tx = db.transaction(async () => {
            const result = await db.prepare(`
                INSERT INTO tasks (
                    organization_id, work_order_id, asset_id, title, description,
                    status, priority, assignee_id, zone_id, due_date, created_by_id,
                    verification_requirements_json, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            `).run(
                organization_id, work_order_id, asset_id || null, title, description || null,
                status || 'ASSIGNED', priority, assignee_id || null, zone_id || null,
                due_date || null, created_by_id, verification_requirements_json
            );
            
            taskId = result.lastInsertRowid;

            if (checklists && Array.isArray(checklists)) {
                for (const item of checklists) {
                    if (item && typeof item === 'string' && item.trim()) {
                        await db.prepare(`
                            INSERT INTO task_checklists (task_id, item_text, is_completed)
                            VALUES (?, ?, FALSE)
                        `).run(taskId, item.trim());
                    }
                }
            }
        });

        await tx();
        return taskId;
    }

    async findById(taskId, user) {
        const db = connect();
        const query = `
            SELECT t.*, 
                   a.name as asset_name, a.tag_id as asset_tag,
                   e.first_name || ' ' || e.last_name as assigned_name,
                   z.name as zone_name
            FROM tasks t
            LEFT JOIN assets a ON t.asset_id = a.id
            LEFT JOIN employees e ON t.assignee_id = e.id
            LEFT JOIN zones z ON t.zone_id = z.id
            WHERE t.id = ? AND t.organization_id = ?
        `;
        const task = await db.prepare(query).get(taskId, user.organization_id);
        if (!task) return null;

        // Apply strict scopes
        if (user.role_name === 'FIELD WORKER') {
            if (task.assignee_id !== user.employee_id) return null;
        } else if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const effectiveZones = await responsibilityService.getEffectiveZonesForUser(user);
            const inZone = task.zone_id && effectiveZones.includes(Number(task.zone_id));
            let inCrew = false;
            if (!inZone && task.assignee_id && effectiveZones.length > 0) {
                const placeholders = effectiveZones.map(() => '?').join(',');
                const row = await db.prepare(
                    `SELECT 1 FROM employee_zones WHERE employee_id = ? AND zone_id IN (${placeholders})`
                ).get(task.assignee_id, ...effectiveZones);
                inCrew = Boolean(row);
            }
            if (!inZone && !inCrew) return null;
        } else if (user.role_name === 'MAINTENANCE STAFF') {
            const inMaint = await db.prepare(`
                SELECT 1 FROM assets a
                WHERE a.id = ? AND (
                    a.id IN (SELECT asset_id FROM maintenance_schedules)
                    OR a.id IN (SELECT asset_id FROM maintenance_requests)
                    OR a.status = 'IN_MAINTENANCE'
                )
            `).get(task.asset_id);
            if (!inMaint) return null;
        }

        task.checklists = await db.prepare(`
            SELECT * FROM task_checklists WHERE task_id = ? ORDER BY id ASC
        `).all(taskId);

        task.evidence = await db.prepare(`
            SELECT * FROM task_evidence WHERE task_id = ? ORDER BY uploaded_at ASC
        `).all(taskId);

        task.submissions = await db.prepare(`
            SELECT ts.*, u.email as submitted_by_email
            FROM task_submissions ts
            JOIN users u ON ts.submitted_by_user_id = u.id
            WHERE ts.task_id = ? AND ts.organization_id = ?
            ORDER BY ts.attempt_number DESC
        `).all(taskId, user.organization_id);

        task.verification_history = await db.prepare(`
            SELECT tvh.*, u.email as reviewer_email
            FROM task_verification_history tvh
            JOIN users u ON tvh.reviewer_user_id = u.id
            WHERE tvh.task_id = ? AND tvh.organization_id = ?
            ORDER BY tvh.created_at DESC
        `).all(taskId, user.organization_id);

        if (task.verification_requirements_json) {
            try { task.verification_requirements = JSON.parse(task.verification_requirements_json); } catch (_) { task.verification_requirements = null; }
        }

        return task;
    }

    async updateStatus(taskId, orgId, status, timestampField) {
        const db = connect();
        let query = `UPDATE tasks SET status = ?`;
        if (timestampField === 'started_at') query += `, started_at = CURRENT_TIMESTAMP`;
        if (timestampField === 'completed_at') query += `, completed_at = CURRENT_TIMESTAMP`;
        query += ` WHERE id = ? AND organization_id = ?`;
        await db.prepare(query).run(status, taskId, orgId);
    }

    async findChecklistById(checklistId) {
        const db = connect();
        return await db.prepare(`
            SELECT tc.*, t.organization_id
            FROM task_checklists tc
            JOIN tasks t ON tc.task_id = t.id
            WHERE tc.id = ?
        `).get(checklistId);
    }

    async addChecklist(taskId, itemText) {
        const db = connect();
        const result = await db.prepare(`
            INSERT INTO task_checklists (task_id, item_text, is_completed)
            VALUES (?, ?, FALSE)
        `).run(taskId, itemText);
        return result.lastInsertRowid;
    }

    async toggleChecklist(checklistId, isCompleted) {
        const db = connect();
        const query = isCompleted
            ? `UPDATE task_checklists SET is_completed = TRUE, completed_at = CURRENT_TIMESTAMP WHERE id = ?`
            : `UPDATE task_checklists SET is_completed = FALSE, completed_at = NULL WHERE id = ?`;
        await db.prepare(query).run(checklistId);
    }

    async addEvidence(taskId, filePath) {
        const db = connect();
        const result = await db.prepare(`
            INSERT INTO task_evidence (task_id, file_path)
            VALUES (?, ?)
        `).run(taskId, filePath);
        return result.lastInsertRowid;
    }
}

module.exports = new TaskRepository();
