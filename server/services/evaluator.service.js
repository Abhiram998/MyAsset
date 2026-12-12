const { connect } = require('../db/database');
const { isTransferOverdue } = require('../policies/transferLifecycle.policy');

/**
 * Phase 7: Idempotent Background Operational Evaluator
 * Can be invoked safely by a standalone worker process or an authorized manual endpoint.
 * NOT automatically scheduled on Vercel serverless functions.
 */
class EvaluatorService {
    async _ensureAlert(db, organizationId, type, severity, message, relatedEntityId) {
        const existing = await db.get(
            `SELECT id FROM alerts WHERE organization_id = ? AND type = ? AND related_entity_id = ? AND is_resolved = 0`,
            [organizationId, type, relatedEntityId]
        );
        if (existing) return false;
        await db.run(
            `INSERT INTO alerts (organization_id, type, severity, message, related_entity_id)
             VALUES (?, ?, ?, ?, ?)`,
            [organizationId, type, severity, message, relatedEntityId]
        );
        return true;
    }

    async evaluateOrganization(organizationId) {
        const key = String(organizationId);
        if (!this._locks) this._locks = new Map();
        const prev = this._locks.get(key) || Promise.resolve();
        const runPromise = prev.then(() => this._evaluateOrganizationLocked(organizationId), () => this._evaluateOrganizationLocked(organizationId));
        this._locks.set(key, runPromise.finally(() => {
            if (this._locks.get(key) === runPromise) this._locks.delete(key);
        }));
        return runPromise;
    }

    async _evaluateOrganizationLocked(organizationId) {
        const db = connect();
        const now = new Date();
        const nowIso = now.toISOString();
        const report = {
            organization_id: Number(organizationId),
            evaluated_at: nowIso,
            expired_reservations: 0,
            overdue_schedules: 0,
            overdue_transfers: 0,
            delayed_work_orders: 0,
            incomplete_attendance: 0,
            alerts_created: 0,
            errors: []
        };

        try {
            // 1. Expire past-end active reservations
            const expired = await db.run(
                `UPDATE asset_reservations SET status = 'EXPIRED'
                 WHERE organization_id = ? AND status = 'ACTIVE' AND ends_at < ?`,
                [organizationId, nowIso]
            );
            report.expired_reservations = Number(expired?.changes || 0);

            // 2. Overdue preventive maintenance schedules
            const overdueScheds = await db.all(
                `SELECT ms.id, ms.title FROM maintenance_schedules ms
                 JOIN assets a ON ms.asset_id = a.id
                 WHERE a.organization_id = ? AND ms.status != 'COMPLETED' AND ms.due_date < ?`,
                [organizationId, nowIso]
            );
            report.overdue_schedules = overdueScheds.length;
            for (const s of overdueScheds) {
                if (await this._ensureAlert(db, organizationId, 'MAINTENANCE_DUE', 'MEDIUM', `Overdue maintenance schedule: "${s.title}"`, s.id)) {
                    report.alerts_created++;
                }
            }

            // 3. Overdue active transfers
            const trs = await db.all(
                `SELECT id, code, status, expected_arrival_at FROM asset_transfers
                 WHERE organization_id = ? AND status IN ('APPROVED', 'READY_FOR_DISPATCH', 'IN_TRANSIT')`,
                [organizationId]
            );
            for (const tr of trs) {
                if (isTransferOverdue(tr, now)) {
                    report.overdue_transfers++;
                    if (await this._ensureAlert(db, organizationId, 'TRANSFER_OVERDUE', 'MEDIUM', `Transfer ${tr.code} is overdue`, tr.id)) {
                        report.alerts_created++;
                    }
                }
            }

            // 4. Delayed work orders
            const delayedWos = await db.all(
                `SELECT id, code, title FROM work_orders
                 WHERE organization_id = ? AND status NOT IN ('COMPLETED', 'CANCELLED') AND due_date < ?`,
                [organizationId, nowIso]
            );
            report.delayed_work_orders = delayedWos.length;
            for (const wo of delayedWos) {
                if (await this._ensureAlert(db, organizationId, 'WORK_ORDER_OVERDUE', 'HIGH', `Work order ${wo.code} (${wo.title}) is past deadline`, wo.id)) {
                    report.alerts_created++;
                }
            }

            // 5. Incomplete attendance sessions (>16h open)
            const openAtt = await db.all(
                `SELECT id, employee_id, check_in_at FROM attendance_sessions WHERE organization_id = ? AND status = 'CHECKED_IN'`,
                [organizationId]
            );
            for (const a of openAtt) {
                if (a.check_in_at && (now - new Date(a.check_in_at)) > 16 * 3600000) {
                    report.incomplete_attendance++;
                    if (await this._ensureAlert(db, organizationId, 'INCOMPLETE_ATTENDANCE', 'LOW', `Attendance session #${a.id} open >16h`, a.id)) {
                        report.alerts_created++;
                    }
                }
            }
        } catch (err) {
            report.errors.push(err.message);
        }
        return report;
    }
}

module.exports = new EvaluatorService();
