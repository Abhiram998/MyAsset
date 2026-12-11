const { connect } = require('../db/database');

class WorkOrderRepository {
    async generateNextCode(orgId) {
        const db = connect();
        const row = await db.get('SELECT COUNT(*) as cnt FROM work_orders WHERE organization_id = ?', [orgId]);
        const nextNum = Number(row?.cnt || 0) + 1;
        return `WO-${String(nextNum).padStart(4, '0')}`;
    }

    async listByOrg(orgId, filters = {}) {
        const db = connect();
        let sql = `
            SELECT wo.*,
                   wt.name as work_type_name,
                   z.name as zone_name,
                   l.name as location_name,
                   t.name as team_name,
                   u_ops.email as responsible_ops_email,
                   u_sup.email as assigned_supervisor_email
            FROM work_orders wo
            LEFT JOIN work_types wt ON wo.work_type_id = wt.id
            LEFT JOIN zones z ON wo.zone_id = z.id
            LEFT JOIN locations l ON z.location_id = l.id
            LEFT JOIN teams t ON wo.team_id = t.id
            LEFT JOIN users u_ops ON wo.responsible_ops_user_id = u_ops.id
            LEFT JOIN users u_sup ON wo.assigned_supervisor_user_id = u_sup.id
            WHERE wo.organization_id = ?
        `;
        const params = [orgId];
        if (filters.status) {
            sql += ' AND wo.status = ?';
            params.push(filters.status);
        }
        if (filters.zone_id) {
            sql += ' AND wo.zone_id = ?';
            params.push(Number(filters.zone_id));
        }
        sql += ' ORDER BY wo.created_at DESC, wo.id DESC';
        return await db.all(sql, params);
    }

    async findById(id, orgId) {
        const db = connect();
        return await db.get(
            `SELECT wo.*,
                    wt.name as work_type_name,
                    z.name as zone_name,
                    l.name as location_name,
                    t.name as team_name,
                    u_ops.email as responsible_ops_email,
                    u_sup.email as assigned_supervisor_email
             FROM work_orders wo
             LEFT JOIN work_types wt ON wo.work_type_id = wt.id
             LEFT JOIN zones z ON wo.zone_id = z.id
             LEFT JOIN locations l ON z.location_id = l.id
             LEFT JOIN teams t ON wo.team_id = t.id
             LEFT JOIN users u_ops ON wo.responsible_ops_user_id = u_ops.id
             LEFT JOIN users u_sup ON wo.assigned_supervisor_user_id = u_sup.id
             WHERE wo.id = ? AND wo.organization_id = ?`,
            [Number(id), orgId]
        );
    }

    async listTasksForWorkOrder(workOrderId, orgId) {
        const db = connect();
        return await db.all(
            `SELECT t.*,
                    a.name as asset_name, a.tag_id as asset_tag,
                    e.first_name || ' ' || e.last_name as assigned_name,
                    z.name as zone_name
             FROM tasks t
             LEFT JOIN assets a ON t.asset_id = a.id
             LEFT JOIN employees e ON t.assignee_id = e.id
             LEFT JOIN zones z ON t.zone_id = z.id
             WHERE t.work_order_id = ? AND t.organization_id = ?
             ORDER BY t.id ASC`,
            [Number(workOrderId), orgId]
        );
    }

    async listResourcesForWorkOrder(workOrderId, orgId) {
        const db = connect();
        return await db.all(
            `SELECT wor.*,
                    e.first_name || ' ' || e.last_name as employee_name,
                    a.name as asset_name, a.tag_id as asset_tag, a.operational_condition, a.lifecycle_status,
                    ar.status as reservation_status, ar.starts_at as reservation_starts_at, ar.ends_at as reservation_ends_at
             FROM work_order_resources wor
             LEFT JOIN employees e ON wor.employee_id = e.id
             LEFT JOIN assets a ON wor.asset_id = a.id
             LEFT JOIN asset_reservations ar ON wor.reservation_id = ar.id
             WHERE wor.work_order_id = ? AND wor.organization_id = ?`,
            [Number(workOrderId), orgId]
        );
    }

    async create(entry) {
        const db = connect();
        const res = await db.run(
            `INSERT INTO work_orders (
                organization_id, code, title, description, work_type_id, zone_id,
                responsible_ops_user_id, assigned_supervisor_user_id, priority,
                scheduled_start, due_date, timezone, status, team_id,
                verification_requirements_json, created_by_user_id
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                entry.organization_id,
                entry.code,
                entry.title,
                entry.description ?? null,
                entry.work_type_id ?? null,
                entry.zone_id ?? null,
                entry.responsible_ops_user_id ?? null,
                entry.assigned_supervisor_user_id ?? null,
                entry.priority || 'MEDIUM',
                entry.scheduled_start ?? null,
                entry.due_date ?? null,
                entry.timezone || 'UTC',
                entry.status || 'PLANNED',
                entry.team_id ?? null,
                entry.verification_requirements_json ?? null,
                entry.created_by_user_id
            ]
        );
        return res.lastInsertRowid;
    }

    async addResource(entry) {
        const db = connect();
        const res = await db.run(
            `INSERT INTO work_order_resources (organization_id, work_order_id, employee_id, asset_id, reservation_id, role_note)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [entry.organization_id, entry.work_order_id, entry.employee_id ?? null, entry.asset_id ?? null, entry.reservation_id ?? null, entry.role_note ?? null]
        );
        return res.lastInsertRowid;
    }

    async listExceptions(orgId, filters = {}) {
        const db = connect();
        let sql = `
            SELECT wer.*,
                   wo.code as work_order_code, wo.title as work_order_title, wo.zone_id as wo_zone_id,
                   t.title as task_title, t.zone_id as task_zone_id,
                   u_req.email as requested_by_email,
                   u_rev.email as reviewed_by_email
            FROM work_exception_requests wer
            LEFT JOIN work_orders wo ON wer.work_order_id = wo.id
            LEFT JOIN tasks t ON wer.task_id = t.id
            JOIN users u_req ON wer.requested_by_user_id = u_req.id
            LEFT JOIN users u_rev ON wer.reviewed_by_user_id = u_rev.id
            WHERE wer.organization_id = ?
        `;
        const params = [orgId];
        if (filters.status) {
            sql += ' AND wer.status = ?';
            params.push(filters.status);
        }
        sql += ' ORDER BY wer.created_at DESC, wer.id DESC LIMIT 200';
        return await db.all(sql, params);
    }
}

module.exports = new WorkOrderRepository();
