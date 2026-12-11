const { connect } = require('../db/database');
const { validateNewPassword, hashPassword } = require('../utils/password');
const { assertZoneInOrg } = require('../utils/tenantScope');

class EmployeeRepository {
    async findAll(user, filters = {}) {
        const db = connect();
        
        // Maintenance staff have no access to the employee directory
        if (user.role_name === 'MAINTENANCE STAFF') {
            return [];
        }
        
        let query = `
            SELECT e.*, u.email, r.name as role_name, r.id as role_id,
                   (SELECT COUNT(*) FROM tasks t WHERE t.assignee_id = e.id AND t.status != 'COMPLETED') as task_count,
                   (SELECT COUNT(*) FROM assignments asn WHERE asn.employee_id = e.id AND asn.returned_at IS NULL) as active_assignment_count,
                   (
                       SELECT GROUP_CONCAT(z.name, ', ')
                       FROM employee_zones ez
                       JOIN zones z ON ez.zone_id = z.id
                       WHERE ez.employee_id = e.id
                   ) as assigned_zones
            FROM employees e
            LEFT JOIN users u ON e.user_id = u.id
            LEFT JOIN roles r ON u.role_id = r.id
            WHERE e.organization_id = ?
        `;
        const params = [user.organization_id];

        if (user.role_name === 'SITE / CREW SUPERVISOR') {
            // Supervisors only see employees in their assigned zones
            query += ` AND e.id IN (
                SELECT employee_id FROM employee_zones 
                WHERE zone_id IN (SELECT zone_id FROM employee_zones WHERE employee_id = ?)
            )`;
            params.push(user.employee_id);
        } else if (user.role_name === 'FIELD WORKER') {
            // Field workers only see themselves
            query += ` AND e.id = ?`;
            params.push(user.employee_id);
        }

        if (filters.search) {
            query += ` AND (e.first_name LIKE ? OR e.last_name LIKE ? OR (e.first_name || ' ' || e.last_name) LIKE ? OR u.email LIKE ?)`;
            const term = `%${filters.search}%`;
            params.push(term, term, term, term);
        }
        if (filters.status) {
            query += ` AND e.status = ?`;
            params.push(filters.status);
        }
        if (filters.employment_status) {
            query += ` AND e.employment_status = ?`;
            params.push(filters.employment_status);
        }
        if (filters.availability_status) {
            query += ` AND e.availability_status = ?`;
            params.push(filters.availability_status);
        }
        if (filters.role) {
            query += ` AND r.name = ?`;
            params.push(filters.role);
        }

        query += ` ORDER BY e.created_at DESC`;
        const employees = await db.prepare(query).all(...params);
        return employees.map(emp => {
            let zones = [];
            if (emp.assigned_zones) {
                if (Array.isArray(emp.assigned_zones)) {
                    zones = emp.assigned_zones;
                } else if (typeof emp.assigned_zones === 'string') {
                    zones = emp.assigned_zones.split(',').map(s => s.trim()).filter(Boolean);
                }
            }
            return {
                ...emp,
                assigned_zones: zones,
                assigned_zone_names: zones.length > 0 ? zones.join(', ') : 'Unassigned'
            };
        });
    }

    async findById(id, user) {
        const db = connect();
        let query = `
            SELECT e.*, u.email, r.name as role_name, r.id as role_id
            FROM employees e
            LEFT JOIN users u ON e.user_id = u.id
            LEFT JOIN roles r ON u.role_id = r.id
            WHERE e.id = ? AND e.organization_id = ?
        `;
        const params = [id, user.organization_id];

        if ((user.role_name === 'FIELD WORKER' || user.role_name === 'MAINTENANCE STAFF') && Number(id) !== Number(user.employee_id)) {
            return null;
        }
        if (user.role_name === 'SITE / CREW SUPERVISOR' && Number(id) !== Number(user.employee_id)) {
            query += ` AND e.id IN (
                SELECT employee_id FROM employee_zones
                WHERE zone_id IN (SELECT zone_id FROM employee_zones WHERE employee_id = ?)
            )`;
            params.push(user.employee_id);
        }

        const employee = await db.prepare(query).get(...params);
        if (!employee) return null;

        employee.zones = await db.prepare(`
            SELECT z.id, z.name, l.name as location_name
            FROM employee_zones ez
            JOIN zones z ON ez.zone_id = z.id
            JOIN locations l ON z.location_id = l.id
            WHERE ez.employee_id = ?
        `).all(id);

        employee.assigned_zones = (employee.zones || []).map(z => z.name);
        employee.assigned_zone_names = employee.assigned_zones.length > 0 ? employee.assigned_zones.join(', ') : 'Unassigned';

        return employee;
    }

    async create(employeeData, user) {
        const db = connect();
        let { first_name, last_name, status, employment_status, availability_status, phone, notes, email, password, role_id, role_name, zone_ids, zone_id, start_date, end_date } = employeeData;
        const allowedEmpStatus = new Set(['ACTIVE', 'ON_LEAVE', 'INACTIVE', 'TERMINATED']);
        const allowedAvailStatus = new Set(['AVAILABLE', 'ASSIGNED', 'UNAVAILABLE']);
        const cleanEmpStatus = allowedEmpStatus.has(String(employment_status || '').toUpperCase()) ? String(employment_status).toUpperCase() : 'ACTIVE';
        const cleanAvailStatus = allowedAvailStatus.has(String(availability_status || '').toUpperCase()) ? String(availability_status).toUpperCase() : 'AVAILABLE';

        let employeeId;
        const tx = db.transaction(async () => {
            let userId = null;

            // Resolve role_id if role_name provided
            let resolvedRoleId = role_id !== undefined && role_id !== null && role_id !== '' ? Number(role_id) : null;
            if (!resolvedRoleId && role_name) {
                const r = await db.prepare('SELECT id FROM roles WHERE UPPER(name) = UPPER(?)').get(String(role_name).trim());
                if (r) resolvedRoleId = r.id;
            }

            if (email && password) {
                const pwCheck = validateNewPassword(password);
                if (!pwCheck.valid) {
                    const err = new Error(pwCheck.error);
                    err.status = 400;
                    throw err;
                }
                if (!resolvedRoleId) {
                    const defaultRole = await db.prepare("SELECT id FROM roles WHERE name = 'FIELD WORKER'").get();
                    resolvedRoleId = defaultRole ? defaultRole.id : 5;
                }
                const existing = await db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?)').get(email.trim());
                if (existing) {
                    throw new Error('A user account with this email already exists');
                }
                const password_hash = await hashPassword(password);
                const userRes = await db.prepare(`
                    INSERT INTO users (organization_id, email, password_hash, role_id, is_active, token_version)
                    VALUES (?, ?, ?, ?, TRUE, 1)
                `).run(user.organization_id, email.trim().toLowerCase(), password_hash, resolvedRoleId);
                userId = userRes.lastInsertRowid;
            }

            const empRes = await db.prepare(`
                INSERT INTO employees (user_id, organization_id, first_name, last_name, status, employment_status, availability_status, phone, notes, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            `).run(userId, user.organization_id, first_name, last_name, status || 'ACTIVE', cleanEmpStatus, cleanAvailStatus, phone || null, notes || null);

            employeeId = empRes.lastInsertRowid;

            const targets = [];
            if (zone_ids && Array.isArray(zone_ids)) {
                targets.push(...zone_ids);
            } else if (zone_id) {
                targets.push(zone_id);
            }

            const activeVal = db.isPostgres ? true : 1;
            for (const zid of targets) {
                if (zid) {
                    await assertZoneInOrg(db, zid, user.organization_id);
                    await db.prepare(`
                        INSERT INTO employee_zones (employee_id, zone_id, start_date, end_date, is_active, assigned_by_user_id, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                        ON CONFLICT DO NOTHING
                    `).run(employeeId, Number(zid), start_date || null, end_date || null, activeVal, user.id);
                    await db.prepare(`
                        INSERT INTO employee_location_history (organization_id, employee_id, zone_id, action, start_date, end_date, changed_by_user_id, reason)
                        VALUES (?, ?, ?, 'ASSIGNED', ?, ?, ?, 'Initial location assignment')
                    `).run(user.organization_id, employeeId, Number(zid), start_date || null, end_date || null, user.id);
                }
            }
        });

        await tx();
        return employeeId;
    }

    async update(id, employeeData, user) {
        const db = connect();
        const { first_name, last_name, status, employment_status, availability_status, phone, notes, role_id, role_name, zone_ids, zone_id, start_date, end_date, reason } = employeeData;
        const allowedEmpStatus = new Set(['ACTIVE', 'ON_LEAVE', 'INACTIVE', 'TERMINATED']);
        const allowedAvailStatus = new Set(['AVAILABLE', 'ASSIGNED', 'UNAVAILABLE']);
        const cleanEmpStatus = employment_status && allowedEmpStatus.has(String(employment_status).toUpperCase()) ? String(employment_status).toUpperCase() : null;
        const cleanAvailStatus = availability_status && allowedAvailStatus.has(String(availability_status).toUpperCase()) ? String(availability_status).toUpperCase() : null;

        const employee = await this.findById(id, user);
        if (!employee) return false;

        const tx = db.transaction(async () => {
            await db.prepare(`
                UPDATE employees
                SET first_name = COALESCE(?, first_name),
                    last_name = COALESCE(?, last_name),
                    status = COALESCE(?, status),
                    employment_status = COALESCE(?, employment_status),
                    availability_status = COALESCE(?, availability_status),
                    phone = COALESCE(?, phone),
                    notes = COALESCE(?, notes),
                    updated_at = CURRENT_TIMESTAMP
                WHERE id = ? AND organization_id = ?
            `).run(first_name || null, last_name || null, status || null, cleanEmpStatus, cleanAvailStatus, phone !== undefined ? phone : null, notes !== undefined ? notes : null, id, user.organization_id);

            // Update user role if user account exists and caller has ADMIN permission
            if (employee.user_id && user.role_name === 'ADMIN') {
                let targetRoleId = role_id !== undefined && role_id !== null && role_id !== '' ? Number(role_id) : null;
                if (!targetRoleId && role_name) {
                    const r = await db.prepare('SELECT id FROM roles WHERE UPPER(name) = UPPER(?)').get(String(role_name).trim());
                    if (r) targetRoleId = r.id;
                }
                if (targetRoleId && Number(targetRoleId) !== Number(employee.role_id)) {
                    const targetRole = await db.prepare('SELECT id, name FROM roles WHERE id = ?').get(targetRoleId);
                    if (targetRole && employee.role_name === 'ADMIN' && targetRole.name !== 'ADMIN') {
                        const adminCountRow = await db.prepare(`
                            SELECT COUNT(*) as count FROM users u
                            JOIN roles r ON u.role_id = r.id
                            WHERE u.organization_id = ? AND r.name = 'ADMIN' AND u.is_active = TRUE
                        `).get(user.organization_id);
                        if ((adminCountRow?.count || 0) <= 1) {
                            throw new Error('Cannot demote the last active organization administrator');
                        }
                    }
                    await db.prepare('UPDATE users SET role_id = ?, token_version = COALESCE(token_version, 1) + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND organization_id = ?')
                        .run(targetRoleId, employee.user_id, user.organization_id);
                }
            }

            const targets = [];
            if (zone_ids && Array.isArray(zone_ids)) {
                targets.push(...zone_ids);
            } else if (zone_id !== undefined && zone_id !== null) {
                if (zone_id) targets.push(zone_id);
            }

            if (zone_ids !== undefined || zone_id !== undefined) {
                for (const zid of targets) {
                    if (zid) {
                        await assertZoneInOrg(db, zid, user.organization_id);
                    }
                }
                const prevZones = await db.prepare('SELECT zone_id FROM employee_zones WHERE employee_id = ?').all(id);
                const prevSet = new Set(prevZones.map(z => Number(z.zone_id)));
                const nextSet = new Set(targets.filter(Boolean).map(Number));

                await db.prepare('DELETE FROM employee_zones WHERE employee_id = ?').run(id);
                const activeVal = db.isPostgres ? true : 1;
                for (const zid of nextSet) {
                    await db.prepare(`
                        INSERT INTO employee_zones (employee_id, zone_id, start_date, end_date, is_active, assigned_by_user_id, created_at)
                        VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                        ON CONFLICT DO NOTHING
                    `).run(id, zid, start_date || null, end_date || null, activeVal, user.id);
                    if (!prevSet.has(zid)) {
                        await db.prepare(`
                            INSERT INTO employee_location_history (organization_id, employee_id, zone_id, action, start_date, end_date, changed_by_user_id, reason)
                            VALUES (?, ?, ?, 'ASSIGNED', ?, ?, ?, ?)
                        `).run(user.organization_id, id, zid, start_date || null, end_date || null, user.id, reason || 'Location assignment updated');
                    }
                }
                for (const oldZid of prevSet) {
                    if (!nextSet.has(oldZid)) {
                        await db.prepare(`
                            INSERT INTO employee_location_history (organization_id, employee_id, zone_id, action, changed_by_user_id, reason)
                            VALUES (?, ?, ?, 'UNASSIGNED', ?, ?)
                        `).run(user.organization_id, id, oldZid, user.id, reason || 'Location assignment updated');
                    }
                }
            }
        });

        await tx();
        return true;
    }
}

module.exports = new EmployeeRepository();
