const userRepository = require('../repositories/user.repository');
const { connect } = require('../db/database');
const { validateNewPassword, hashPassword } = require('../utils/password');
const auditService = require('../services/audit.service');

class UserController {
    async getAllUsers(req, res) {
        try {
            const orgId = req.user ? req.user.organization_id : null;
            if (!orgId) {
                return res.status(400).json({ error: 'Organization ID is required' });
            }
            const filters = {
                role: req.query.role || req.query.role_name,
                search: req.query.search || req.query.q
            };
            const users = await userRepository.findAll(orgId, filters);
            const formatted = (users || []).map(u => ({
                ...u,
                role: u.role_name,
                employee_name: (u.first_name || u.last_name) ? `${u.first_name || ''} ${u.last_name || ''}`.trim() : null
            }));
            res.json(formatted);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }

    async createUser(req, res) {
        try {
            const { email, password, role_id, role_name, role, first_name, last_name } = req.body;
            
            if (!email || typeof email !== 'string' || !email.trim()) {
                return res.status(400).json({ error: 'Email, password, and role are required' });
            }
            if (!password || typeof password !== 'string' || !password.trim()) {
                return res.status(400).json({ error: 'Email, password, and role are required' });
            }
            const pwCheck = validateNewPassword(password);
            if (!pwCheck.valid) {
                return res.status(400).json({ error: pwCheck.error });
            }

            const rawRole = (role_id !== undefined && role_id !== null && role_id !== '') 
                ? role_id 
                : (role_name || role);
            if (!rawRole) {
                return res.status(400).json({ error: 'Email, password, and role are required' });
            }

            const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
            if (!emailRegex.test(email.trim())) {
                return res.status(400).json({ error: 'Please provide a valid work email address' });
            }

            const db = connect();
            let roleRecord;
            if (typeof rawRole === 'number' || /^\d+$/.test(String(rawRole).trim())) {
                roleRecord = await db.prepare('SELECT id, name FROM roles WHERE id = ?').get(Number(rawRole));
            } else {
                roleRecord = await db.prepare('SELECT id, name FROM roles WHERE UPPER(name) = UPPER(?)').get(String(rawRole).trim());
            }

            if (!roleRecord) {
                return res.status(400).json({ error: 'Invalid role specified' });
            }

            const cleanEmail = email.trim().toLowerCase();
            const existing = await userRepository.findByEmail(cleanEmail);
            if (existing) {
                return res.status(409).json({ error: 'A user with this email already exists' });
            }

            const password_hash = await hashPassword(password);
            
            let userId;
            const tx = db.transaction(async () => {
                userId = await userRepository.create({
                    organization_id: req.user.organization_id,
                    email: cleanEmail,
                    password_hash,
                    role_id: roleRecord.id
                });

                const firstNameToSave = (first_name && first_name.trim()) 
                    ? first_name.trim() 
                    : (cleanEmail.split('@')[0] || 'User');
                const lastNameToSave = (last_name && last_name.trim()) 
                    ? last_name.trim() 
                    : '';

                const empRes = await db.prepare(`
                    INSERT INTO employees (user_id, organization_id, first_name, last_name, status)
                    VALUES (?, ?, ?, ?, 'ACTIVE')
                `).run(userId, req.user.organization_id, firstNameToSave, lastNameToSave);
                const employeeId = empRes.lastInsertRowid;

                // Support optional zone_id / zone_ids (validated against caller org), or assign default primary zone
                const targetZoneId = req.body.zone_id || (Array.isArray(req.body.zone_ids) ? req.body.zone_ids[0] : null);
                if (targetZoneId) {
                    const orgZone = await db.prepare(`
                        SELECT z.id FROM zones z
                        JOIN locations l ON z.location_id = l.id
                        WHERE z.id = ? AND l.organization_id = ?
                    `).get(Number(targetZoneId), req.user.organization_id);
                    if (!orgZone) {
                        const zErr = new Error('Target zone not found in this organization');
                        zErr.status = 404;
                        throw zErr;
                    }
                    await db.prepare(`
                        INSERT INTO employee_zones (employee_id, zone_id)
                        VALUES (?, ?)
                        ON CONFLICT DO NOTHING
                    `).run(employeeId, orgZone.id);
                } else {
                    const defZone = await db.prepare(`
                        SELECT z.id FROM zones z
                        JOIN locations l ON z.location_id = l.id
                        WHERE l.organization_id = ?
                        ORDER BY z.id ASC LIMIT 1
                    `).get(req.user.organization_id);
                    if (defZone && defZone.id) {
                        await db.prepare(`
                            INSERT INTO employee_zones (employee_id, zone_id)
                            VALUES (?, ?)
                            ON CONFLICT DO NOTHING
                        `).run(employeeId, defZone.id);
                    }
                }
            });
            await tx();

            const activityService = require('../services/activity.service');
            await activityService.logActivity(req.user, 'CREATED_USER', null, null, null, `Created user ${cleanEmail} (${roleRecord.name})`);

            await auditService.record({
                actor: req.user,
                action: 'CREATED_USER',
                entityType: 'user',
                entityId: userId,
                newState: { email: cleanEmail, role_id: roleRecord.id, role_name: roleRecord.name }
            });

            res.status(201).json({ 
                id: userId, 
                message: 'User created successfully',
                email: cleanEmail,
                role: roleRecord.name,
                role_name: roleRecord.name,
                role_id: roleRecord.id
            });
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }

    async updateUserRole(req, res) {
        try {
            const userId = req.params.id;
            const { role_id, role_name, role } = req.body;
            const rawRole = (role_id !== undefined && role_id !== null && role_id !== '') 
                ? role_id 
                : (role_name || role);

            if (!rawRole) {
                return res.status(400).json({ error: 'role_id is required' });
            }

            const db = connect();
            let roleRecord;
            if (typeof rawRole === 'number' || /^\d+$/.test(String(rawRole).trim())) {
                roleRecord = await db.prepare('SELECT id, name FROM roles WHERE id = ?').get(Number(rawRole));
            } else {
                roleRecord = await db.prepare('SELECT id, name FROM roles WHERE UPPER(name) = UPPER(?)').get(String(rawRole).trim());
            }

            if (!roleRecord) {
                return res.status(400).json({ error: 'Invalid role specified' });
            }

            if (Number(userId) === Number(req.user.id) && roleRecord.name !== 'ADMIN') {
                return res.status(400).json({ error: 'Cannot demote your own administrator account' });
            }

            let targetUser;
            const runTx = db.transaction(async () => {
                targetUser = await userRepository.findById(Number(userId));
                if (!targetUser || Number(targetUser.organization_id) !== Number(req.user.organization_id)) {
                    const err = new Error('User not found in this organization');
                    err.status = 404;
                    throw err;
                }

                if (targetUser.role_name === 'ADMIN' && roleRecord.name !== 'ADMIN' && (targetUser.is_active === true || targetUser.is_active === 1)) {
                    const adminCount = await userRepository.countActiveAdmins(req.user.organization_id);
                    if (adminCount <= 1) {
                        const err = new Error('Cannot demote the last active organization administrator');
                        err.status = 400;
                        throw err;
                    }
                }

                const success = await userRepository.updateRole(userId, req.user.organization_id, roleRecord.id);
                if (!success) {
                    const err = new Error('User not found in this organization');
                    err.status = 404;
                    throw err;
                }

                await auditService.record({
                    actor: req.user,
                    action: 'UPDATED_USER_ROLE',
                    entityType: 'user',
                    entityId: userId,
                    previousState: { role_id: targetUser.role_id, role_name: targetUser.role_name },
                    newState: { role_id: roleRecord.id, role_name: roleRecord.name },
                    reason: req.body?.reason || null
                });
            });
            await runTx();

            const responsibilityService = require('../services/responsibility.service');
            await responsibilityService.handleUserLifecycleChange(req.user.organization_id, Number(userId), `Role changed to ${roleRecord.name}`);

            const activityService = require('../services/activity.service');
            await activityService.logActivity(req.user, 'UPDATED_USER_ROLE', null, null, null, `User ID ${userId} role changed to ${roleRecord.name}`);

            res.json({ message: 'User role updated successfully', role_id: roleRecord.id, role_name: roleRecord.name });
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to update user role' });
        }
    }

    async updateUserStatus(req, res) {
        try {
            const userId = Number(req.params.id);
            const { is_active } = req.body || {};

            if (typeof is_active !== 'boolean') {
                return res.status(400).json({ error: 'is_active boolean is required' });
            }

            if (userId === Number(req.user.id) && !is_active) {
                return res.status(400).json({ error: 'Cannot deactivate your own administrator account' });
            }

            const db = connect();
            const runTx = db.transaction(async () => {
                const targetUser = await userRepository.findById(userId);
                if (!targetUser || Number(targetUser.organization_id) !== Number(req.user.organization_id)) {
                    const err = new Error('User not found in this organization');
                    err.status = 404;
                    throw err;
                }

                if (!is_active && targetUser.role_name === 'ADMIN' && (targetUser.is_active === true || targetUser.is_active === 1)) {
                    const adminCount = await userRepository.countActiveAdmins(req.user.organization_id);
                    if (adminCount <= 1) {
                        const err = new Error('Cannot deactivate the last active organization administrator');
                        err.status = 400;
                        throw err;
                    }
                }

                const success = await userRepository.updateStatus(userId, req.user.organization_id, is_active);
                if (!success) {
                    const err = new Error('User not found in this organization');
                    err.status = 404;
                    throw err;
                }

                await auditService.record({
                    actor: req.user,
                    action: is_active ? 'ACTIVATED_USER' : 'DEACTIVATED_USER',
                    entityType: 'user',
                    entityId: userId,
                    previousState: { is_active: Boolean(targetUser.is_active) },
                    newState: { is_active },
                    reason: req.body?.reason || null
                });
            });
            await runTx();

            if (!is_active) {
                const responsibilityService = require('../services/responsibility.service');
                await responsibilityService.handleUserLifecycleChange(req.user.organization_id, userId, 'Account deactivated');
            }

            const activityService = require('../services/activity.service');
            await activityService.logActivity(
                req.user,
                is_active ? 'ACTIVATED_USER' : 'DEACTIVATED_USER',
                null,
                null,
                null,
                `User ID ${userId} ${is_active ? 'activated' : 'deactivated'}`
            );

            res.json({ message: `User ${is_active ? 'activated' : 'deactivated'} successfully`, is_active });
        } catch (error) {
            res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to update user status' });
        }
    }

    async getAllRoles(req, res) {
        try {
            const roles = await userRepository.findAllRoles();
            res.json(roles);
        } catch (error) {
            res.status(500).json({ error: error.message });
        }
    }
}

module.exports = new UserController();
