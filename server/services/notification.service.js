const { connect } = require('../db/database');
const auditService = require('./audit.service');
const monitoringService = require('./monitoring.service');
const evaluatorService = require('./evaluator.service');

const ALLOWED_RULE_EVENTS = Object.freeze([
    'SAFETY_RESTRICTION',
    'OVERDUE_WORK_ORDER',
    'PENDING_VERIFICATION',
    'INSPECTION_PENDING',
    'OVERDUE_MAINTENANCE',
    'OVERDUE_TRANSFER',
    'DISPUTED_TRANSFER',
    'UNEXPECTED_ZONE_OBSERVATION',
    'RESPONSIBILITY_UNRESOLVED'
]);
const ALLOWED_TARGET_ROLES = Object.freeze([
    'ADMIN',
    'OPERATIONS MANAGER',
    'SITE / CREW SUPERVISOR',
    'MAINTENANCE STAFF',
    'FIELD WORKER'
]);
const ALLOWED_REPORT_TYPES = Object.freeze([
    'ASSETS',
    'WORKFORCE',
    'WORK_ORDERS',
    'MAINTENANCE',
    'TRANSFERS',
    'BLE_MONITORING',
    'AUDIT'
]);
const SEVERITY_RANK = { LOW: 1, MEDIUM: 2, HIGH: 3 };

class NotificationService {
    async createNotification({
        organization_id, recipient_user_id, category, severity = 'MEDIUM',
        title, message, source_type = null, source_id = null, source_event_at = null,
        drill_down_url = null, dedup_key, channel = 'IN_APP', is_mandatory = false
    }) {
        const db = connect();
        const cleanChan = ['IN_APP', 'EMAIL', 'PUSH', 'SMS'].includes(String(channel).toUpperCase()) ? String(channel).toUpperCase() : 'IN_APP';
        const cleanSev = ['LOW', 'MEDIUM', 'HIGH'].includes(String(severity).toUpperCase()) ? String(severity).toUpperCase() : 'MEDIUM';

        // Respect user preferences unless notification is mandatory (safety/security)
        if (!is_mandatory && cleanChan === 'IN_APP') {
            const pref = await db.get('SELECT * FROM notification_preferences WHERE organization_id = ? AND user_id = ?', [organization_id, recipient_user_id]);
            if (pref && SEVERITY_RANK[cleanSev] < (SEVERITY_RANK[pref.min_severity] || 1)) {
                return { created: false, reason: 'BELOW_MIN_SEVERITY' };
            }
        }

        // External delivery providers are not configured in this build — report truthfully
        const deliveryStatus = cleanChan === 'IN_APP' ? 'DELIVERED' : 'NOT_CONFIGURED';

        try {
            const res = await db.run(
                `INSERT INTO notifications (
                    organization_id, recipient_user_id, category, severity, title, message,
                    source_type, source_id, source_event_at, drill_down_url, dedup_key,
                    channel, delivery_status, is_mandatory
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    organization_id, recipient_user_id, category, cleanSev, title, message,
                    source_type, source_id, source_event_at, drill_down_url, dedup_key,
                    cleanChan, deliveryStatus, is_mandatory ? 1 : 0
                ]
            );
            return { created: true, id: res.lastInsertRowid, delivery_status: deliveryStatus };
        } catch (err) {
            if (String(err.message).includes('UNIQUE')) {
                return { created: false, duplicate: true };
            }
            throw err;
        }
    }

    async listForUser(user, { unread_only = false } = {}) {
        const db = connect();
        let sql = `SELECT * FROM notifications WHERE organization_id = ? AND recipient_user_id = ?`;
        if (unread_only) sql += ` AND read_at IS NULL`;
        sql += ` ORDER BY created_at DESC, id DESC LIMIT 100`;
        return await db.all(sql, [user.organization_id, user.id]);
    }

    async unreadCount(user) {
        const db = connect();
        const row = await db.get(
            `SELECT COUNT(*) as cnt FROM notifications WHERE organization_id = ? AND recipient_user_id = ? AND read_at IS NULL`,
            [user.organization_id, user.id]
        );
        return { unread: Number(row?.cnt || 0) };
    }

    async markRead(user, id) {
        const db = connect();
        const n = await db.get('SELECT * FROM notifications WHERE id = ? AND organization_id = ? AND recipient_user_id = ?', [Number(id), user.organization_id, user.id]);
        if (!n) {
            const err = new Error('Notification not found or access denied');
            err.status = 404;
            throw err;
        }
        await db.run(`UPDATE notifications SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP) WHERE id = ?`, [n.id]);
        return await db.get('SELECT * FROM notifications WHERE id = ?', [n.id]);
    }

    async acknowledge(user, id) {
        const db = connect();
        const n = await db.get('SELECT * FROM notifications WHERE id = ? AND organization_id = ? AND recipient_user_id = ?', [Number(id), user.organization_id, user.id]);
        if (!n) {
            const err = new Error('Notification not found or access denied');
            err.status = 404;
            throw err;
        }
        // Acknowledgement does NOT resolve the underlying operational/safety issue!
        await db.run(
            `UPDATE notifications SET read_at = COALESCE(read_at, CURRENT_TIMESTAMP), acknowledged_at = CURRENT_TIMESTAMP, acknowledged_by_user_id = ? WHERE id = ?`,
            [user.id, n.id]
        );
        return await db.get('SELECT * FROM notifications WHERE id = ?', [n.id]);
    }

    async getPreferences(user) {
        const db = connect();
        const pref = await db.get('SELECT * FROM notification_preferences WHERE organization_id = ? AND user_id = ?', [user.organization_id, user.id]);
        return pref || { user_id: user.id, min_severity: 'LOW', quiet_hours_start: null, quiet_hours_end: null, timezone: 'UTC' };
    }

    async updatePreferences(user, payload = {}) {
        const db = connect();
        const minSev = ['LOW', 'MEDIUM', 'HIGH'].includes(String(payload.min_severity || 'LOW').toUpperCase()) ? String(payload.min_severity || 'LOW').toUpperCase() : 'LOW';
        const tz = String(payload.timezone || 'UTC').slice(0, 64);
        const existing = await db.get('SELECT id FROM notification_preferences WHERE user_id = ?', [user.id]);
        if (existing) {
            await db.run(
                `UPDATE notification_preferences SET min_severity = ?, quiet_hours_start = ?, quiet_hours_end = ?, timezone = ?, updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND organization_id = ?`,
                [minSev, payload.quiet_hours_start || null, payload.quiet_hours_end || null, tz, user.id, user.organization_id]
            );
        } else {
            await db.run(
                `INSERT INTO notification_preferences (organization_id, user_id, min_severity, quiet_hours_start, quiet_hours_end, timezone) VALUES (?, ?, ?, ?, ?, ?)`,
                [user.organization_id, user.id, minSev, payload.quiet_hours_start || null, payload.quiet_hours_end || null, tz]
            );
        }
        return await this.getPreferences(user);
    }

    async listRules(user) {
        const db = connect();
        return await db.all('SELECT * FROM automation_rules WHERE organization_id = ? ORDER BY rule_key ASC', [user.organization_id]);
    }

    async upsertRule(actor, payload = {}) {
        if (actor.role_name !== 'ADMIN') {
            const err = new Error('Only Admins can configure automation rules');
            err.status = 403;
            throw err;
        }
        const eventType = String(payload.event_type || '').toUpperCase();
        const targetRole = String(payload.target_role || '').toUpperCase();
        if (!ALLOWED_RULE_EVENTS.includes(eventType)) {
            const err = new Error(`Unsupported event_type. Allowed: ${ALLOWED_RULE_EVENTS.join(', ')}`);
            err.status = 400;
            throw err;
        }
        if (!ALLOWED_TARGET_ROLES.includes(targetRole)) {
            const err = new Error(`Unsupported target_role. Allowed: ${ALLOWED_TARGET_ROLES.join(', ')}`);
            err.status = 400;
            throw err;
        }
        const ruleKey = String(payload.rule_key || `${eventType}_${targetRole}`).toUpperCase().replace(/[^A-Z0-9_]/g, '_');
        const sev = ['LOW', 'MEDIUM', 'HIGH'].includes(String(payload.severity || 'MEDIUM').toUpperCase()) ? String(payload.severity || 'MEDIUM').toUpperCase() : 'MEDIUM';
        const enabled = payload.is_enabled === false ? 0 : 1;
        const db = connect();
        const existing = await db.get('SELECT id FROM automation_rules WHERE organization_id = ? AND rule_key = ?', [actor.organization_id, ruleKey]);
        if (existing) {
            await db.run(
                `UPDATE automation_rules SET event_type = ?, is_enabled = ?, severity = ?, target_role = ?, threshold_minutes = ?, escalation_minutes = ?, updated_by_user_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
                [eventType, enabled, sev, targetRole, Number(payload.threshold_minutes || 0), payload.escalation_minutes ? Number(payload.escalation_minutes) : null, actor.id, existing.id]
            );
        } else {
            await db.run(
                `INSERT INTO automation_rules (organization_id, rule_key, event_type, is_enabled, severity, target_role, threshold_minutes, escalation_minutes, updated_by_user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [actor.organization_id, ruleKey, eventType, enabled, sev, targetRole, Number(payload.threshold_minutes || 0), payload.escalation_minutes ? Number(payload.escalation_minutes) : null, actor.id]
            );
        }
        await auditService.record({ actor, action: 'CONFIGURED_AUTOMATION_RULE', entityType: 'automation_rule', entityId: ruleKey, newState: { event_type: eventType, target_role: targetRole, is_enabled: Boolean(enabled) } });
        return await db.get('SELECT * FROM automation_rules WHERE organization_id = ? AND rule_key = ?', [actor.organization_id, ruleKey]);
    }

    async runWorkerJob(organizationId, leaseOwner = 'manual-api', options = {}) {
        const db = connect();
        const jobName = options.jobName || 'OPERATIONAL_EVALUATION';
        const leaseMs = Number.isFinite(Number(options.leaseMs)) && Number(options.leaseMs) > 0
            ? Number(options.leaseMs)
            : 5 * 60 * 1000;
        const maxAttempts = Number.isFinite(Number(options.maxAttempts)) && Number(options.maxAttempts) > 0
            ? Number(options.maxAttempts)
            : 3;

        // Atomic lease acquisition (BEGIN IMMEDIATE on SQLite, advisory xact lock on PostgreSQL)
        const acquireLease = db.transaction(async () => {
            if (db.isPostgres) {
                await db.run('SELECT pg_advisory_xact_lock(hashtext(?))', [`${jobName}:${organizationId}`]);
            }
            const nowIso = new Date().toISOString();
            const runningRows = await db.all(
                `SELECT id, lease_owner, lease_expires_at, attempts
                 FROM worker_job_runs
                 WHERE organization_id = ? AND job_name = ? AND status = 'RUNNING'
                 ORDER BY id DESC`,
                [organizationId, jobName]
            );

            let expiredAttempts = 0;
            for (const row of runningRows) {
                const expMs = row.lease_expires_at ? new Date(row.lease_expires_at).getTime() : 0;
                if (!Number.isNaN(expMs) && expMs > Date.now()) {
                    return {
                        acquired: false,
                        skipped: true,
                        status: 'SKIPPED_LEASE_ACTIVE',
                        job_run_id: row.id,
                        active_lease_owner: row.lease_owner,
                        lease_expires_at: row.lease_expires_at
                    };
                }
                await db.run(
                    `UPDATE worker_job_runs
                     SET status = 'FAILED', error_message = 'LEASE_EXPIRED_RECOVERED', finished_at = CURRENT_TIMESTAMP
                     WHERE id = ? AND status = 'RUNNING'`,
                    [row.id]
                );
                expiredAttempts = Math.max(expiredAttempts, Number(row.attempts || 1));
            }

            const attemptNumber = expiredAttempts > 0 ? expiredAttempts + 1 : 1;
            if (expiredAttempts > 0 && attemptNumber > maxAttempts) {
                const failRes = await db.run(
                    `INSERT INTO worker_job_runs (organization_id, job_name, lease_owner, lease_expires_at, status, attempts, error_message, finished_at)
                     VALUES (?, ?, ?, ?, 'FAILED', ?, 'MAX_RETRIES_EXCEEDED', CURRENT_TIMESTAMP)`,
                    [organizationId, jobName, leaseOwner, nowIso, attemptNumber]
                );
                return {
                    acquired: false,
                    skipped: true,
                    status: 'MAX_RETRIES_EXCEEDED',
                    job_run_id: failRes.lastInsertRowid,
                    attempts: attemptNumber
                };
            }

            const leaseExpiresAt = new Date(Date.now() + leaseMs).toISOString();
            const runRes = await db.run(
                `INSERT INTO worker_job_runs (organization_id, job_name, lease_owner, lease_expires_at, status, attempts)
                 VALUES (?, ?, ?, ?, 'RUNNING', ?)`,
                [organizationId, jobName, leaseOwner, leaseExpiresAt, attemptNumber]
            );
            return {
                acquired: true,
                runId: runRes.lastInsertRowid,
                attemptNumber,
                leaseExpiresAt,
                recoveredExpiredLease: expiredAttempts > 0
            };
        });

        const lease = await acquireLease();
        if (!lease.acquired) {
            return lease;
        }
        const runId = lease.runId;

        try {
            if (typeof options._beforeComplete === 'function') {
                await options._beforeComplete({ runId, leaseOwner });
            }
            const evalReport = await evaluatorService.evaluateOrganization(organizationId);

            // Dispatch in-app notifications to active org Admins & Ops Managers from live exceptions
            const adminUser = { id: 0, organization_id: organizationId, role_name: 'ADMIN' };
            const exceptions = await monitoringService.getExceptions(adminUser);
            const recipients = await db.all(
                `SELECT u.id, r.name as role_name FROM users u JOIN roles r ON u.role_id = r.id
                 WHERE u.organization_id = ? AND u.is_active = 1 AND r.name IN ('ADMIN', 'OPERATIONS MANAGER')`,
                [organizationId]
            );

            let notificationsCreated = 0;
            for (const ex of exceptions) {
                const isMandatory = ex.category === 'SAFETY_RESTRICTION' || ex.severity === 'HIGH';
                for (const rec of recipients) {
                    if (ex.category === 'RESPONSIBILITY_UNRESOLVED' && rec.role_name !== 'ADMIN') continue;
                    const created = await this.createNotification({
                        organization_id: organizationId,
                        recipient_user_id: rec.id,
                        category: ex.category,
                        severity: ex.severity,
                        title: ex.category.replace(/_/g, ' '),
                        message: ex.title,
                        source_type: ex.source_type,
                        source_id: ex.source_id,
                        source_event_at: ex.source_event_at,
                        drill_down_url: ex.drill_down_url,
                        dedup_key: `exc-${ex.id}`,
                        is_mandatory: isMandatory
                    });
                    if (created.created) notificationsCreated++;
                }
            }

            const summary = {
                ...evalReport,
                notifications_created: notificationsCreated,
                exceptions_evaluated: exceptions.length,
                recovered_expired_lease: lease.recoveredExpiredLease,
                attempts: lease.attemptNumber
            };
            await db.run(
                `UPDATE worker_job_runs SET status = 'COMPLETED', summary_json = ?, finished_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND lease_owner = ? AND status = 'RUNNING'`,
                [JSON.stringify(summary), runId, leaseOwner]
            );
            return { job_run_id: runId, status: 'COMPLETED', attempts: lease.attemptNumber, summary };
        } catch (err) {
            await db.run(
                `UPDATE worker_job_runs SET status = 'FAILED', error_message = ?, finished_at = CURRENT_TIMESTAMP
                 WHERE id = ? AND lease_owner = ? AND status = 'RUNNING'`,
                [err.message, runId, leaseOwner]
            );
            throw err;
        }
    }

    async listWorkerRuns(user) {
        const db = connect();
        return await db.all(
            `SELECT * FROM worker_job_runs WHERE organization_id = ? ORDER BY started_at DESC, id DESC LIMIT 50`,
            [user.organization_id]
        );
    }

    async listScheduledReports(user) {
        const db = connect();
        return await db.all(
            `SELECT * FROM scheduled_reports WHERE organization_id = ? ORDER BY id DESC`,
            [user.organization_id]
        );
    }

    async createScheduledReport(actor, payload = {}) {
        if (!['ADMIN', 'OPERATIONS MANAGER'].includes(actor.role_name)) {
            const err = new Error('Only Admins or Operations Managers can configure scheduled reports');
            err.status = 403;
            throw err;
        }
        const reportType = String(payload.report_type || '').toUpperCase();
        const cadence = String(payload.cadence || '').toUpperCase();
        const channel = String(payload.delivery_channel || 'IN_APP').toUpperCase();
        if (!payload.name || !ALLOWED_REPORT_TYPES.includes(reportType) || !['DAILY', 'WEEKLY', 'MONTHLY'].includes(cadence)) {
            const err = new Error('Valid name, report_type, and cadence (DAILY/WEEKLY/MONTHLY) are required');
            err.status = 400;
            throw err;
        }
        // Truthful delivery status: email delivery is not configured in this build
        const deliveryStatus = channel === 'EMAIL' ? 'NOT_CONFIGURED' : 'NOT_SCHEDULED';
        const days = cadence === 'DAILY' ? 1 : (cadence === 'WEEKLY' ? 7 : 30);
        const nextRunAt = new Date(Date.now() + days * 86400000).toISOString();
        const db = connect();
        const res = await db.run(
            `INSERT INTO scheduled_reports (organization_id, name, report_type, cadence, timezone, filters_json, delivery_channel, delivery_status, next_run_at, created_by_user_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [actor.organization_id, String(payload.name).trim(), reportType, cadence, payload.timezone || 'UTC', JSON.stringify(payload.filters || {}), channel === 'EMAIL' ? 'EMAIL' : 'IN_APP', deliveryStatus, nextRunAt, actor.id]
        );
        return await db.get('SELECT * FROM scheduled_reports WHERE id = ?', [res.lastInsertRowid]);
    }
}

module.exports = new NotificationService();
