const { connect } = require('../db/database');
const { canReturnAssignment } = require('../policies/authorization.policy');
const { canAllocateAsset, normalizeCondition, OPERATIONAL_CONDITIONS } = require('../policies/assetState.policy');
const responsibilityService = require('../services/responsibility.service');

class AssignmentRepository {
    async findAll(user, filters = {}) {
        if (user.role_name === 'MAINTENANCE STAFF') {
            return [];
        }
        const db = connect();
        let query = `
            SELECT asn.*, 
                   a.name as asset_name, a.tag_id as asset_tag, at.name as type_name, a.condition as asset_condition,
                   e.first_name || ' ' || e.last_name as employee_name,
                   z.name as zone_name,
                   u.email as assigned_by_email,
                   CASE 
                       WHEN asn.returned_at IS NOT NULL THEN 'RETURNED'
                       WHEN asn.expected_return IS NOT NULL AND asn.expected_return < CURRENT_TIMESTAMP THEN 'OVERDUE'
                       ELSE 'ACTIVE'
                   END as calculated_status
            FROM assignments asn
            JOIN assets a ON asn.asset_id = a.id
            JOIN asset_types at ON a.asset_type_id = at.id
            JOIN employees e ON asn.employee_id = e.id
            JOIN users u ON asn.assigned_by_id = u.id
            LEFT JOIN zones z ON a.zone_id = z.id
            WHERE a.organization_id = ?
        `;
        const params = [user.organization_id];

        // Role Scoping
        if (user.role_name === 'FIELD WORKER') {
            query += ` AND asn.employee_id = ?`;
            params.push(user.employee_id);
        } else if (user.role_name === 'SITE / CREW SUPERVISOR') {
            query += ` AND asn.employee_id IN (
                SELECT employee_id FROM employee_zones 
                WHERE zone_id IN (SELECT zone_id FROM employee_zones WHERE employee_id = ?)
            )`;
            params.push(user.employee_id);
        }

        // Filters
        if (filters.filter === 'checked-out' || filters.filter === 'active' || filters.activeOnly || filters.scope === 'current') {
            query += ` AND asn.returned_at IS NULL`;
        } else if (filters.filter === 'returned' || filters.scope === 'history') {
            query += ` AND asn.returned_at IS NOT NULL`;
        }
        if (filters.asset_id) {
            query += ` AND asn.asset_id = ?`;
            params.push(filters.asset_id);
        }
        // Only allow filtering by specific employee_id if caller is not a Field Worker
        if (filters.employee_id && user.role_name !== 'FIELD WORKER') {
            query += ` AND asn.employee_id = ?`;
            params.push(filters.employee_id);
        }
        if (filters.search) {
            query += ` AND (a.name LIKE ? OR a.tag_id LIKE ? OR (e.first_name || ' ' || e.last_name) LIKE ?)`;
            const term = `%${filters.search}%`;
            params.push(term, term, term);
        }

        query += ` ORDER BY asn.assigned_at DESC`;
        return await db.prepare(query).all(...params);
    }

    async findById(id, user) {
        if (user.role_name === 'MAINTENANCE STAFF') {
            return null;
        }
        const db = connect();
        let query = `
            SELECT asn.*, a.organization_id, a.name as asset_name, a.tag_id as asset_tag
            FROM assignments asn
            JOIN assets a ON asn.asset_id = a.id
            WHERE asn.id = ? AND a.organization_id = ?
        `;
        const params = [id, user.organization_id];

        if (user.role_name === 'FIELD WORKER') {
            query += ` AND asn.employee_id = ?`;
            params.push(user.employee_id);
        } else if (user.role_name === 'SITE / CREW SUPERVISOR') {
            query += ` AND asn.employee_id IN (
                SELECT employee_id FROM employee_zones 
                WHERE zone_id IN (SELECT zone_id FROM employee_zones WHERE employee_id = ?)
            )`;
            params.push(user.employee_id);
        }

        return await db.prepare(query).get(...params);
    }

    async checkout(data, user) {
        const db = connect();
        const { asset_id, employee_id, expected_return, notes, reservation_id } = data;

        // Verify asset availability and state policy
        const asset = await db.prepare(`SELECT * FROM assets WHERE id = ? AND organization_id = ?`).get(asset_id, user.organization_id);
        if (!asset) {
            const err = new Error('Asset not found');
            err.status = 404;
            throw err;
        }
        const allocCheck = canAllocateAsset(asset);
        if (!allocCheck.allowed) {
            const err = new Error(allocCheck.reason);
            err.status = 409;
            throw err;
        }
        if (asset.status !== 'AVAILABLE') {
            const err = new Error(`Asset cannot be checked out because it is currently ${asset.status}`);
            err.status = 409;
            throw err;
        }

        // Verify employee
        const employee = await db.prepare(`SELECT * FROM employees WHERE id = ? AND organization_id = ?`).get(employee_id, user.organization_id);
        if (!employee) {
            const err = new Error('Employee not found');
            err.status = 404;
            throw err;
        }

        // Check active reservation conflict
        const nowIso = new Date().toISOString();
        const activeReservation = await db.prepare(`
            SELECT * FROM asset_reservations
            WHERE asset_id = ? AND organization_id = ? AND status IN ('ACTIVE', 'PENDING')
            AND starts_at <= ? AND ends_at > ?
            LIMIT 1
        `).get(asset_id, user.organization_id, nowIso, nowIso);
        if (activeReservation) {
            const matchesExplicit = reservation_id && Number(reservation_id) === activeReservation.id;
            const matchesActorOrEmployee = activeReservation.requested_by_user_id === user.id ||
                (employee.user_id && activeReservation.requested_by_user_id === employee.user_id);
            if (!matchesExplicit && !matchesActorOrEmployee) {
                const err = new Error('Asset is currently reserved for another booking');
                err.status = 409;
                throw err;
            }
        }

        // Authorization check for supervisor (including active delegations)
        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            const zones = await responsibilityService.getEffectiveZonesForUser(user);
            if (!zones || zones.length === 0) {
                const err = new Error('You can only assign equipment to crew members in your assigned sites/zones');
                err.status = 403;
                throw err;
            }
            const placeholders = zones.map(() => '?').join(',');
            const isAuthorized = await db.prepare(`
                SELECT 1 FROM employee_zones
                WHERE employee_id = ? AND zone_id IN (${placeholders})
            `).get(employee_id, ...zones);
            if (!isAuthorized) {
                const err = new Error('You can only assign equipment to crew members in your assigned sites/zones');
                err.status = 403;
                throw err;
            }
        }

        const conditionAtIssue = normalizeCondition(asset.operational_condition || asset.condition) || 'SERVICEABLE';
        let assignmentId;
        const tx = db.transaction(async () => {
            // Atomic conditional update prevents concurrent double-checkout race conditions
            const lockRes = await db.prepare(`
                UPDATE assets
                SET status = 'ASSIGNED', updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND organization_id = ? AND status = 'AVAILABLE'
                  AND COALESCE(lifecycle_status, 'ACTIVE') = 'ACTIVE'
                  AND COALESCE(operational_condition, 'SERVICEABLE') = 'SERVICEABLE'
            `).run(asset_id, user.organization_id);

            if (!lockRes || lockRes.changes === 0) {
                const current = await db.prepare(`SELECT status, lifecycle_status, operational_condition FROM assets WHERE id = ? AND organization_id = ?`).get(asset_id, user.organization_id);
                const err = new Error(`Asset cannot be checked out because it is currently ${current ? `${current.status} (${current.lifecycle_status || 'ACTIVE'}/${current.operational_condition || 'SERVICEABLE'})` : 'UNAVAILABLE'}`);
                err.status = 409;
                throw err;
            }

            if (activeReservation) {
                await db.prepare(`
                    UPDATE asset_reservations
                    SET status = 'FULFILLED'
                    WHERE id = ? AND organization_id = ?
                `).run(activeReservation.id, user.organization_id);
            }

            const result = await db.prepare(`
                INSERT INTO assignments (asset_id, employee_id, assigned_by_id, expected_return, notes, condition_at_issue)
                VALUES (?, ?, ?, ?, ?, ?)
            `).run(asset_id, employee_id, user.id, expected_return || null, notes || null, conditionAtIssue);

            assignmentId = result.lastInsertRowid;

            await db.prepare(`
                INSERT INTO activity (organization_id, employee_id, action, asset_id, zone_id, details)
                VALUES (?, ?, 'CHECKED_OUT_ASSET', ?, ?, ?)
            `).run(
                user.organization_id,
                employee_id,
                asset_id,
                asset.zone_id,
                `Checked out to ${employee.first_name} ${employee.last_name}${expected_return ? ` (Expected: ${expected_return})` : ''}`
            );
        });

        await tx();
        return assignmentId;
    }

    async returnAsset(assignmentId, user, returnData = {}) {
        if (user.role_name === 'MAINTENANCE STAFF') {
            const err = new Error('Maintenance Staff cannot return operational equipment assignments');
            err.status = 403;
            throw err;
        }
        const db = connect();
        const assignment = await this.findById(assignmentId, user);
        if (!assignment) {
            const err = new Error('Assignment record not found');
            err.status = 404;
            throw err;
        }
        if (assignment.returned_at) {
            const err = new Error('Asset has already been returned');
            err.status = 409;
            throw err;
        }

        const decision = canReturnAssignment(user, assignment);
        if (!decision.allowed) {
            const err = new Error(decision.reason);
            err.status = decision.code || 403;
            throw err;
        }

        const employee = await db.prepare(`SELECT * FROM employees WHERE id = ?`).get(assignment.employee_id);
        const asset = await db.prepare(`SELECT * FROM assets WHERE id = ?`).get(assignment.asset_id);

        let conditionAtReturn = returnData.condition_at_return
            ? String(returnData.condition_at_return).trim().toUpperCase()
            : (normalizeCondition(asset ? (asset.operational_condition || asset.condition) : 'SERVICEABLE') || 'SERVICEABLE');
        if (!OPERATIONAL_CONDITIONS.includes(conditionAtReturn)) {
            const err = new Error(`Invalid condition_at_return. Allowed: ${OPERATIONAL_CONDITIONS.join(', ')}`);
            err.status = 400;
            throw err;
        }

        const discrepancyReported = Boolean(returnData.discrepancy_reported);
        const discrepancyVal = db.isPostgres ? discrepancyReported : (discrepancyReported ? 1 : 0);
        const returnNotes = returnData.return_notes ? String(returnData.return_notes).trim() : null;
        const discrepancyNotes = returnData.discrepancy_notes ? String(returnData.discrepancy_notes).trim() : null;

        const requiresMaintenance = conditionAtReturn === 'UNSAFE' || conditionAtReturn === 'FAULTY' || conditionAtReturn === 'UNDER_MAINTENANCE' || discrepancyReported;
        const nextAssetStatus = requiresMaintenance ? 'IN_MAINTENANCE' : 'AVAILABLE';
        const nextAssetCondition = (conditionAtReturn === 'SERVICEABLE' && discrepancyReported) ? 'FAULTY' : conditionAtReturn;

        const tx = db.transaction(async () => {
            const retRes = await db.prepare(`
                UPDATE assignments
                SET returned_at = CURRENT_TIMESTAMP,
                    received_by_user_id = ?,
                    condition_at_return = ?,
                    return_notes = ?,
                    discrepancy_reported = ?,
                    discrepancy_notes = ?
                WHERE id = ? AND returned_at IS NULL
            `).run(user.id, conditionAtReturn, returnNotes, discrepancyVal, discrepancyNotes, assignmentId);

            if (!retRes || retRes.changes === 0) {
                const err = new Error('Asset has already been returned');
                err.status = 409;
                throw err;
            }

            // Never allow returning an asset to silently clear an active UNSAFE / safety_clearance_required lock
            const preserveSafetyLock = Boolean(asset && Number(asset.safety_clearance_required) === 1);
            const finalAssetStatus = preserveSafetyLock ? 'IN_MAINTENANCE' : nextAssetStatus;
            const finalAssetCondition = (preserveSafetyLock && nextAssetCondition === 'SERVICEABLE')
                ? (asset.operational_condition || 'UNSAFE')
                : nextAssetCondition;
            const setSafetyLock = preserveSafetyLock ? 1 : 0;

            await db.prepare(`
                UPDATE assets
                SET status = ?,
                    operational_condition = ?,
                    safety_clearance_required = ?,
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND organization_id = ?
            `).run(finalAssetStatus, finalAssetCondition, setSafetyLock, assignment.asset_id, user.organization_id);

            await db.prepare(`
                INSERT INTO activity (organization_id, employee_id, action, asset_id, zone_id, details)
                VALUES (?, ?, 'RETURNED_ASSET', ?, ?, ?)
            `).run(
                user.organization_id,
                assignment.employee_id,
                assignment.asset_id,
                asset ? asset.zone_id : null,
                `Returned by ${employee ? `${employee.first_name} ${employee.last_name}` : 'employee'} (Condition: ${nextAssetCondition}${discrepancyReported ? ', Discrepancy Reported' : ''})`
            );
        });

        await tx();
        return true;
    }

    async getStats(user) {
        const db = connect();
        const orgId = user.organization_id;

        let roleFilter = '';
        const params = [orgId];

        if (user.role_name === 'FIELD WORKER') {
            roleFilter = ` AND asn.employee_id = ?`;
            params.push(user.employee_id);
        } else if (user.role_name === 'SITE / CREW SUPERVISOR') {
            roleFilter = ` AND asn.employee_id IN (
                SELECT employee_id FROM employee_zones 
                WHERE zone_id IN (SELECT zone_id FROM employee_zones WHERE employee_id = ?)
            )`;
            params.push(user.employee_id);
        }

        const totalCheckedOutRow = await db.prepare(`
            SELECT COUNT(*) as count 
            FROM assignments asn
            JOIN assets a ON asn.asset_id = a.id
            WHERE a.organization_id = ? AND asn.returned_at IS NULL ${roleFilter}
        `).get(...params);
        const totalCheckedOut = totalCheckedOutRow?.count || 0;

        const overdueRow = await db.prepare(`
            SELECT COUNT(*) as count 
            FROM assignments asn
            JOIN assets a ON asn.asset_id = a.id
            WHERE a.organization_id = ? 
              AND asn.returned_at IS NULL 
              AND asn.expected_return IS NOT NULL 
              AND asn.expected_return < CURRENT_TIMESTAMP ${roleFilter}
        `).get(...params);
        const overdue = overdueRow?.count || 0;

        const dueTodayRow = await db.prepare(`
            SELECT COUNT(*) as count 
            FROM assignments asn
            JOIN assets a ON asn.asset_id = a.id
            WHERE a.organization_id = ? 
              AND asn.returned_at IS NULL 
              AND asn.expected_return IS NOT NULL 
              AND date(asn.expected_return) = date('now') ${roleFilter}
        `).get(...params);
        const dueToday = dueTodayRow?.count || 0;

        const returnedTodayRow = await db.prepare(`
            SELECT COUNT(*) as count 
            FROM assignments asn
            JOIN assets a ON asn.asset_id = a.id
            WHERE a.organization_id = ? 
              AND asn.returned_at IS NOT NULL 
              AND date(asn.returned_at) = date('now') ${roleFilter}
        `).get(...params);
        const returnedToday = returnedTodayRow?.count || 0;

        const siteCountRow = await db.prepare(`
            SELECT COUNT(DISTINCT a.zone_id) as count 
            FROM assignments asn
            JOIN assets a ON asn.asset_id = a.id
            WHERE a.organization_id = ? AND asn.returned_at IS NULL AND a.zone_id IS NOT NULL ${roleFilter}
        `).get(...params);
        const siteCount = siteCountRow?.count || 0;

        return {
            checkedOut: totalCheckedOut,
            checked_out: totalCheckedOut,
            overdue,
            dueToday,
            due_today: dueToday,
            returnedToday,
            returned_today: returnedToday,
            siteCount,
            site_count: siteCount
        };
    }
}

module.exports = new AssignmentRepository();
