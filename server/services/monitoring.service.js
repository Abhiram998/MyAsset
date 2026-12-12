const { connect } = require('../db/database');
const responsibilityService = require('./responsibility.service');
const { normalizeTaskStatus } = require('../policies/workLifecycle.policy');
const { normalizeMaintenanceStatus } = require('../policies/maintenanceLifecycle.policy');
const { isTransferOverdue } = require('../policies/transferLifecycle.policy');

function safeIso(raw) {
    if (!raw) return null;
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function validateZoneFilter(requestedZoneId, user, allowedZones) {
    if (requestedZoneId === undefined || requestedZoneId === null || requestedZoneId === '') {
        return null;
    }
    const zId = Number(requestedZoneId);
    if (!Number.isInteger(zId) || zId <= 0) {
        const err = new Error('Invalid zone_id filter');
        err.status = 400;
        throw err;
    }
    if (user.role_name === 'SITE / CREW SUPERVISOR' && !allowedZones.includes(zId)) {
        const err = new Error('Forbidden: zone_id is outside your assigned or delegated zones');
        err.status = 403;
        throw err;
    }
    return zId;
}

class MonitoringService {
    async _resolveScope(user, filters = {}) {
        const db = connect();
        const orgId = user.organization_id;
        let allowedZones = null;
        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            allowedZones = await responsibilityService.getEffectiveZonesForUser(user);
        }
        const selectedZoneId = validateZoneFilter(filters.zone_id, user, allowedZones || []);

        if (selectedZoneId) {
            const exists = await db.get(
                `SELECT z.id FROM zones z JOIN locations l ON z.location_id = l.id WHERE z.id = ? AND l.organization_id = ?`,
                [selectedZoneId, orgId]
            );
            if (!exists) {
                const err = new Error('Zone not found in organization');
                err.status = 404;
                throw err;
            }
        }

        return { orgId, allowedZones, selectedZoneId, role: user.role_name };
    }

    async getOperationalSummary(user, filters = {}) {
        const db = connect();
        const now = new Date();
        const { orgId, allowedZones, selectedZoneId, role } = await this._resolveScope(user, filters);
        const zoneList = selectedZoneId ? [selectedZoneId] : allowedZones;
        const zoneFilterSql = (col) => {
            if (!zoneList) return { clause: '', params: [] };
            if (zoneList.length === 0) return { clause: ' AND 1=0', params: [] };
            return { clause: ` AND ${col} IN (${zoneList.map(() => '?').join(',')})`, params: zoneList };
        };

        // ---- 1. Workforce ----
        let workforce = {
            active_employees: 0,
            scheduled_today: 0,
            checked_in: 0,
            checked_out: 0,
            on_break: 0,
            incomplete_sessions: 0,
            pending_attendance_review: 0,
            pending_corrections: 0,
            last_attendance_event_at: null
        };
        if (role === 'FIELD WORKER') {
            const myOpen = await db.get(
                `SELECT COUNT(*) as cnt FROM attendance_sessions WHERE organization_id = ? AND employee_id = ? AND status IN ('CHECKED_IN', 'ON_BREAK')`,
                [orgId, user.employee_id || -1]
            );
            const myLast = await db.get(
                `SELECT MAX(server_received_at) as last_ts FROM attendance_events WHERE organization_id = ? AND employee_id = ?`,
                [orgId, user.employee_id || -1]
            );
            const myCorr = await db.get(
                `SELECT COUNT(*) as cnt FROM attendance_corrections WHERE organization_id = ? AND employee_id = ? AND status = 'PENDING'`,
                [orgId, user.employee_id || -1]
            );
            workforce.active_employees = 1;
            workforce.checked_in = Number(myOpen?.cnt || 0);
            workforce.pending_corrections = Number(myCorr?.cnt || 0);
            workforce.last_attendance_event_at = myLast?.last_ts || null;
        } else if (role !== 'MAINTENANCE STAFF') {
            const zf = zoneFilterSql('ez.zone_id');
            const empRows = zoneList
                ? await db.all(
                    `SELECT DISTINCT e.id FROM employees e JOIN employee_zones ez ON e.id = ez.employee_id WHERE e.organization_id = ? AND e.employment_status = 'ACTIVE'${zf.clause}`,
                    [orgId, ...zf.params]
                )
                : await db.all(`SELECT id FROM employees WHERE organization_id = ? AND employment_status = 'ACTIVE'`, [orgId]);
            const empIds = empRows.map(e => e.id);
            workforce.active_employees = empIds.length;

            if (empIds.length > 0) {
                const ph = empIds.map(() => '?').join(',');
                const sessRows = await db.all(
                    `SELECT status, verification_status, check_in_at, check_out_at FROM attendance_sessions WHERE organization_id = ? AND employee_id IN (${ph})`,
                    [orgId, ...empIds]
                );
                for (const s of sessRows) {
                    if (s.status === 'CHECKED_IN' || s.status === 'INCOMPLETE') {
                        if (s.status === 'CHECKED_IN') workforce.checked_in++;
                        if (s.status === 'INCOMPLETE' || (s.check_in_at && (now - new Date(s.check_in_at)) > 16 * 3600000)) workforce.incomplete_sessions++;
                    } else if (s.status === 'ON_BREAK') {
                        workforce.on_break++;
                    } else if (s.status === 'CHECKED_OUT') {
                        workforce.checked_out++;
                    }
                    if (s.verification_status === 'PENDING_REVIEW') workforce.pending_attendance_review++;
                }
                const corrRow = await db.get(
                    `SELECT COUNT(*) as cnt FROM attendance_corrections WHERE organization_id = ? AND employee_id IN (${ph}) AND status = 'PENDING'`,
                    [orgId, ...empIds]
                );
                workforce.pending_corrections = Number(corrRow?.cnt || 0);
                const lastEv = await db.get(
                    `SELECT MAX(server_received_at) as last_ts FROM attendance_events WHERE organization_id = ? AND employee_id IN (${ph})`,
                    [orgId, ...empIds]
                );
                workforce.last_attendance_event_at = lastEv?.last_ts || null;
            }
        }

        // ---- 2. Work Orders & Tasks ----
        const woZf = zoneFilterSql('wo.zone_id');
        const tZf = zoneFilterSql('t.zone_id');
        let woRows = [];
        let taskRows = [];
        if (role === 'FIELD WORKER') {
            taskRows = await db.all(`SELECT * FROM tasks WHERE organization_id = ? AND assignee_id = ?`, [orgId, user.employee_id || -1]);
        } else if (role !== 'MAINTENANCE STAFF') {
            woRows = await db.all(`SELECT * FROM work_orders wo WHERE wo.organization_id = ?${woZf.clause}`, [orgId, ...woZf.params]);
            taskRows = await db.all(`SELECT * FROM tasks t WHERE t.organization_id = ?${tZf.clause}`, [orgId, ...tZf.params]);
        }

        const workOrders = {
            total: woRows.length, draft: 0, planned: 0, active: 0, on_hold: 0,
            pending_verification: 0, completed: 0, cancelled: 0, overdue: 0
        };
        for (const w of woRows) {
            const st = String(w.status || '').toUpperCase();
            if (st === 'DRAFT') workOrders.draft++;
            else if (st === 'PLANNED') workOrders.planned++;
            else if (st === 'ACTIVE') workOrders.active++;
            else if (st === 'ON_HOLD') workOrders.on_hold++;
            else if (st === 'PENDING_VERIFICATION') workOrders.pending_verification++;
            else if (st === 'COMPLETED') workOrders.completed++;
            else if (st === 'CANCELLED') workOrders.cancelled++;
            if (w.due_date && !['COMPLETED', 'CANCELLED'].includes(st) && new Date(w.due_date) < now) workOrders.overdue++;
        }

        const tasks = {
            total: taskRows.length, not_started: 0, in_progress: 0, submitted: 0,
            correction_requested: 0, verified_completed: 0, blocked: 0, cancelled: 0, overdue: 0,
            last_task_update_at: null
        };
        for (const t of taskRows) {
            const st = normalizeTaskStatus(t.status) || t.status;
            if (st === 'CREATED' || st === 'ASSIGNED') tasks.not_started++;
            else if (st === 'IN_PROGRESS') tasks.in_progress++;
            else if (st === 'SUBMITTED') tasks.submitted++;
            else if (st === 'CORRECTION_REQUESTED') tasks.correction_requested++;
            else if (st === 'VERIFIED' || st === 'COMPLETED') tasks.verified_completed++;
            else if (st === 'ON_HOLD') tasks.blocked++;
            else if (st === 'CANCELLED') tasks.cancelled++;
            if (t.due_date && !['VERIFIED', 'COMPLETED', 'CANCELLED'].includes(st) && new Date(t.due_date) < now) tasks.overdue++;
            if (t.updated_at && (!tasks.last_task_update_at || t.updated_at > tasks.last_task_update_at)) tasks.last_task_update_at = t.updated_at;
        }

        // ---- 3. Assets (Independent dimensions — explicitly labeled) ----
        let assetRows = [];
        if (role === 'FIELD WORKER') {
            assetRows = await db.all(
                `SELECT a.* FROM assets a JOIN assignments asn ON a.id = asn.asset_id WHERE a.organization_id = ? AND asn.employee_id = ? AND asn.returned_at IS NULL`,
                [orgId, user.employee_id || -1]
            );
        } else {
            const aZf = zoneFilterSql('a.zone_id');
            assetRows = await db.all(`SELECT * FROM assets a WHERE a.organization_id = ?${aZf.clause}`, [orgId, ...aZf.params]);
        }
        const activeAssignAssetIds = new Set(
            (await db.all(`SELECT DISTINCT asset_id FROM assignments WHERE returned_at IS NULL`)).map(r => r.asset_id)
        );
        const activeResvAssetIds = new Set(
            (await db.all(
                `SELECT DISTINCT asset_id FROM asset_reservations WHERE organization_id = ? AND status = 'ACTIVE' AND starts_at <= ? AND ends_at >= ?`,
                [orgId, now.toISOString(), now.toISOString()]
            )).map(r => r.asset_id)
        );
        const inTransitAssetIds = new Set(
            (await db.all(`SELECT DISTINCT asset_id FROM asset_transfers WHERE organization_id = ? AND status = 'IN_TRANSIT'`, [orgId])).map(r => r.asset_id)
        );

        const assets = {
            total: assetRows.length,
            active: 0,
            retired_or_disposed: 0,
            serviceable: 0,
            faulty: 0,
            under_maintenance: 0,
            unsafe: 0,
            safety_clearance_required: 0,
            available: 0,
            reserved: 0,
            assigned: 0,
            in_transit: 0
        };
        for (const a of assetRows) {
            const lc = String(a.lifecycle_status || 'ACTIVE').toUpperCase();
            const cond = String(a.operational_condition || 'SERVICEABLE').toUpperCase();
            if (lc === 'ACTIVE') assets.active++;
            else assets.retired_or_disposed++;

            if (cond === 'UNSAFE') assets.unsafe++;
            else if (cond === 'FAULTY') assets.faulty++;
            else if (cond === 'UNDER_MAINTENANCE') assets.under_maintenance++;
            else assets.serviceable++;

            if (Number(a.safety_clearance_required) === 1) assets.safety_clearance_required++;

            if (inTransitAssetIds.has(a.id)) assets.in_transit++;
            else if (activeAssignAssetIds.has(a.id)) assets.assigned++;
            else if (activeResvAssetIds.has(a.id)) assets.reserved++;
            else if (lc === 'ACTIVE' && cond === 'SERVICEABLE' && Number(a.safety_clearance_required) !== 1 && a.status === 'AVAILABLE') assets.available++;
        }

        // ---- 4. Maintenance ----
        let maintRows = [];
        let schedRows = [];
        if (role === 'FIELD WORKER') {
            maintRows = await db.all(`SELECT * FROM maintenance_requests WHERE organization_id = ? AND reporter_id = ?`, [orgId, user.employee_id || -1]);
        } else if (role === 'MAINTENANCE STAFF') {
            maintRows = await db.all(
                `SELECT * FROM maintenance_requests WHERE organization_id = ? AND (assigned_staff_id = ? OR assigned_staff_id IS NULL OR (is_safety_hazard = 1 AND status IN ('REPAIR_COMPLETED', 'INSPECTION_PENDING')))`,
                [orgId, user.employee_id || -1]
            );
            schedRows = await db.all(`SELECT * FROM maintenance_schedules WHERE organization_id = ?`, [orgId]);
        } else {
            const mZf = zoneFilterSql('a.zone_id');
            maintRows = await db.all(
                `SELECT mr.* FROM maintenance_requests mr JOIN assets a ON mr.asset_id = a.id WHERE a.organization_id = ?${mZf.clause}`,
                [orgId, ...mZf.params]
            );
            schedRows = await db.all(
                `SELECT ms.* FROM maintenance_schedules ms JOIN assets a ON ms.asset_id = a.id WHERE a.organization_id = ?${mZf.clause}`,
                [orgId, ...mZf.params]
            );
        }

        const maintenance = {
            open_requests: 0, assigned: 0, in_progress: 0, awaiting_inspection: 0,
            cleared: 0, closed: 0, overdue_schedules: 0, unsafe_assets_awaiting_clearance: assets.safety_clearance_required
        };
        for (const m of maintRows) {
            const st = normalizeMaintenanceStatus(m.status) || m.status;
            if (!['CLEARED', 'CLOSED', 'CANCELLED', 'REJECTED'].includes(st)) maintenance.open_requests++;
            if (st === 'ASSIGNED') maintenance.assigned++;
            else if (st === 'IN_PROGRESS') maintenance.in_progress++;
            else if (st === 'REPAIR_COMPLETED' || st === 'INSPECTION_PENDING') maintenance.awaiting_inspection++;
            else if (st === 'CLEARED') maintenance.cleared++;
            else if (st === 'CLOSED') maintenance.closed++;
        }
        for (const s of schedRows) {
            if (s.status !== 'COMPLETED' && s.due_date && new Date(s.due_date) < now) maintenance.overdue_schedules++;
        }

        // ---- 5. Transfers ----
        let trRows = await db.all(`SELECT * FROM asset_transfers WHERE organization_id = ?`, [orgId]);
        if (role === 'SITE / CREW SUPERVISOR' && zoneList) {
            trRows = trRows.filter(r =>
                Number(r.requested_by_user_id) === Number(user.id) ||
                (r.source_zone_id && zoneList.includes(Number(r.source_zone_id))) ||
                (r.destination_zone_id && zoneList.includes(Number(r.destination_zone_id)))
            );
        } else if (role === 'FIELD WORKER') {
            trRows = trRows.filter(r =>
                Number(r.source_custodian_id) === Number(user.employee_id) ||
                Number(r.destination_custodian_id) === Number(user.employee_id)
            );
        }
        const transfers = {
            total: trRows.length, requested: 0, approved: 0, in_transit: 0,
            completed: 0, disputed: 0, overdue: 0, expired_windows: 0
        };
        for (const tr of trRows) {
            if (tr.status === 'REQUESTED') transfers.requested++;
            else if (tr.status === 'APPROVED' || tr.status === 'READY_FOR_DISPATCH') transfers.approved++;
            else if (tr.status === 'IN_TRANSIT') transfers.in_transit++;
            else if (tr.status === 'COMPLETED') transfers.completed++;
            else if (tr.status === 'DISPUTED') transfers.disputed++;
            if (isTransferOverdue(tr, now)) transfers.overdue++;
            if (['APPROVED', 'READY_FOR_DISPATCH'].includes(tr.status) && tr.expected_arrival_at && new Date(tr.expected_arrival_at) < now) transfers.expired_windows++;
        }

        const exceptions = await this.getExceptions(user, filters);

        return {
            generated_at: now.toISOString(),
            scope: { role, zone_id: selectedZoneId, restricted_to_zones: Boolean(zoneList) },
            workforce,
            work_orders: workOrders,
            tasks,
            assets,
            maintenance,
            transfers,
            exceptions_count: exceptions.length,
            // Truthful Phase 8 MyAsset Connect BLE monitoring contract (no simulated telemetry)
            ble_monitoring: {
                status: 'NOT_MONITORED',
                gateway_heartbeat_at: null,
                message: 'BLE gateway monitoring is planned for Phase 8 (MyAsset Connect).'
            }
        };
    }

    async getExceptions(user, filters = {}) {
        const db = connect();
        const now = new Date();
        const { orgId, allowedZones, selectedZoneId, role } = await this._resolveScope(user, filters);
        const zoneList = selectedZoneId ? [selectedZoneId] : allowedZones;
        const inZone = (zId) => !zoneList || (zId && zoneList.includes(Number(zId)));

        const out = [];
        const add = (key, category, severity, title, sourceType, sourceId, sourceEventAt, url, zoneId = null) => {
            out.push({
                id: key,
                category,
                severity,
                title,
                source_type: sourceType,
                source_id: sourceId,
                source_event_at: safeIso(sourceEventAt),
                detected_at: now.toISOString(),
                zone_id: zoneId || null,
                drill_down_url: url
            });
        };

        // Unsafe assets awaiting formal clearance
        if (role !== 'FIELD WORKER') {
            const unsafeAssets = await db.all(
                `SELECT id, name, zone_id, updated_at FROM assets WHERE organization_id = ? AND safety_clearance_required = 1`,
                [orgId]
            );
            for (const a of unsafeAssets) {
                if (!inZone(a.zone_id)) continue;
                add(`unsafe-asset-${a.id}`, 'SAFETY_RESTRICTION', 'HIGH', `Unsafe asset "${a.name}" requires formal safety clearance`, 'asset', a.id, a.updated_at, `maintenance.html`, a.zone_id);
            }
        }

        // Maintenance awaiting inspection & overdue schedules
        if (role !== 'FIELD WORKER') {
            const inspPending = await db.all(
                `SELECT mr.id, a.name as asset_name, a.zone_id, mr.updated_at, mr.assigned_staff_id
                 FROM maintenance_requests mr JOIN assets a ON mr.asset_id = a.id
                 WHERE a.organization_id = ? AND mr.status IN ('REPAIR_COMPLETED', 'INSPECTION_PENDING')`,
                [orgId]
            );
            for (const m of inspPending) {
                if (role === 'SITE / CREW SUPERVISOR' && !inZone(m.zone_id)) continue;
                add(`maint-insp-${m.id}`, 'INSPECTION_PENDING', 'MEDIUM', `Repair #${m.id} (${m.asset_name}) awaits formal inspection`, 'maintenance_request', m.id, m.updated_at, `maintenance.html`, m.zone_id);
            }

            const overdueScheds = await db.all(
                `SELECT ms.id, ms.title, ms.due_date, a.zone_id
                 FROM maintenance_schedules ms JOIN assets a ON ms.asset_id = a.id
                 WHERE a.organization_id = ? AND ms.status != 'COMPLETED' AND ms.due_date < ?`,
                [orgId, now.toISOString()]
            );
            for (const s of overdueScheds) {
                if (role === 'SITE / CREW SUPERVISOR' && !inZone(s.zone_id)) continue;
                add(`maint-overdue-${s.id}`, 'OVERDUE_MAINTENANCE', 'MEDIUM', `Overdue service: "${s.title}"`, 'maintenance_schedule', s.id, s.due_date, `maintenance.html`, s.zone_id);
            }
        }

        // Work orders overdue & tasks awaiting verification / correction
        if (role !== 'MAINTENANCE STAFF') {
            if (role !== 'FIELD WORKER') {
                const overdueWos = await db.all(
                    `SELECT id, code, title, zone_id, due_date FROM work_orders WHERE organization_id = ? AND status NOT IN ('COMPLETED', 'CANCELLED') AND due_date < ?`,
                    [orgId, now.toISOString()]
                );
                for (const w of overdueWos) {
                    if (!inZone(w.zone_id)) continue;
                    add(`wo-overdue-${w.id}`, 'OVERDUE_WORK_ORDER', 'HIGH', `Overdue work order ${w.code}: ${w.title}`, 'work_order', w.id, w.due_date, `work-orders.html`, w.zone_id);
                }

                const pendingVerify = await db.all(
                    `SELECT id, title, zone_id, submitted_at FROM tasks WHERE organization_id = ? AND status IN ('SUBMITTED', 'VERIFICATION')`,
                    [orgId]
                );
                for (const t of pendingVerify) {
                    if (!inZone(t.zone_id)) continue;
                    add(`task-verify-${t.id}`, 'PENDING_VERIFICATION', 'MEDIUM', `Task awaits verification: "${t.title}"`, 'task', t.id, t.submitted_at, `work-orders.html`, t.zone_id);
                }

                // Pending attendance corrections (scoped to the actual session zone for Supervisors)
                const corrRows = zoneList
                    ? (zoneList.length === 0 ? [] : await db.all(
                        `SELECT DISTINCT ac.id, ac.employee_id, ac.created_at, ats.zone_id
                         FROM attendance_corrections ac
                         JOIN attendance_sessions ats ON ac.session_id = ats.id
                         WHERE ac.organization_id = ? AND ac.status = 'PENDING'
                           AND ats.zone_id IN (${zoneList.map(() => '?').join(',')})`,
                        [orgId, ...zoneList]
                    ))
                    : await db.all(
                        `SELECT ac.id, ac.employee_id, ac.created_at, ats.zone_id
                         FROM attendance_corrections ac
                         LEFT JOIN attendance_sessions ats ON ac.session_id = ats.id
                         WHERE ac.organization_id = ? AND ac.status = 'PENDING'`,
                        [orgId]
                    );
                for (const c of corrRows) {
                    add(`att-corr-${c.id}`, 'PENDING_ATTENDANCE_CORRECTION', 'LOW', `Attendance correction #${c.id} awaiting review`, 'attendance_correction', c.id, c.created_at, `workforce.html`, c.zone_id);
                }
            } else {
                const myCorr = await db.all(
                    `SELECT id, title, updated_at FROM tasks WHERE organization_id = ? AND assignee_id = ? AND status = 'CORRECTION_REQUESTED'`,
                    [orgId, user.employee_id || -1]
                );
                for (const t of myCorr) {
                    add(`task-corr-${t.id}`, 'CORRECTION_REQUESTED', 'HIGH', `Correction requested on "${t.title}"`, 'task', t.id, t.updated_at, `field.html`);
                }
            }
        }

        // Transfers overdue / disputed
        if (role !== 'FIELD WORKER') {
            const trs = await db.all(
                `SELECT id, code, status, source_zone_id, destination_zone_id, expected_arrival_at, updated_at FROM asset_transfers WHERE organization_id = ? AND status IN ('APPROVED', 'READY_FOR_DISPATCH', 'IN_TRANSIT', 'DISPUTED')`,
                [orgId]
            );
            for (const tr of trs) {
                if (role === 'SITE / CREW SUPERVISOR' && !inZone(tr.source_zone_id) && !inZone(tr.destination_zone_id)) continue;
                if (tr.status === 'DISPUTED') {
                    add(`tr-disputed-${tr.id}`, 'DISPUTED_TRANSFER', 'HIGH', `Transfer ${tr.code} arrived with discrepancy / disputed`, 'asset_transfer', tr.id, tr.updated_at, `transfers.html`, tr.destination_zone_id);
                } else if (isTransferOverdue(tr, now)) {
                    add(`tr-overdue-${tr.id}`, 'OVERDUE_TRANSFER', 'MEDIUM', `Transfer ${tr.code} is overdue`, 'asset_transfer', tr.id, tr.expected_arrival_at, `transfers.html`, tr.destination_zone_id);
                }
            }
        }

        // Responsibility ambiguity checks (Admin / Ops Manager)
        if (role === 'ADMIN' || role === 'OPERATIONS MANAGER') {
            const zones = await db.all(
                `SELECT z.id, z.name FROM zones z JOIN locations l ON z.location_id = l.id WHERE l.organization_id = ?`,
                [orgId]
            );
            for (const z of zones) {
                const res = await responsibilityService.resolveResponsibleUser({ organizationId: orgId, zoneId: z.id, operationType: 'WORK_VERIFICATION' });
                if (!res.resolved && res.reason) {
                    add(`resp-${res.reason}-${z.id}`, 'RESPONSIBILITY_UNRESOLVED', 'MEDIUM', `Zone "${z.name}": ${res.reason}`, 'zone', z.id, now.toISOString(), `locations.html`, z.id);
                }
            }
        }

        return out;
    }
}

module.exports = new MonitoringService();
