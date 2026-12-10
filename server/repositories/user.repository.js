const { connect } = require('../db/database');

class UserRepository {
    async findByEmail(email) {
        const db = connect();
        const stmt = db.prepare(`
            SELECT u.id, u.organization_id, u.email, u.password_hash, u.role_id, r.name as role_name,
                   u.is_active, u.token_version,
                   e.id as employee_id, e.first_name, e.last_name
            FROM users u
            JOIN roles r ON u.role_id = r.id
            LEFT JOIN employees e ON u.id = e.user_id
            WHERE LOWER(u.email) = LOWER(?)
        `);
        return await stmt.get(email);
    }

    async findById(id) {
        const db = connect();
        const stmt = db.prepare(`
            SELECT u.id, u.organization_id, u.email, u.role_id, r.name as role_name,
                   u.is_active, u.token_version,
                   e.id as employee_id, e.first_name, e.last_name
            FROM users u
            JOIN roles r ON u.role_id = r.id
            LEFT JOIN employees e ON u.id = e.user_id
            WHERE u.id = ?
        `);
        return await stmt.get(id);
    }

    async findAll(orgId, filters = {}) {
        const db = connect();
        let query = `
            SELECT u.id, u.organization_id, u.email, u.role_id, r.name as role_name,
                   u.is_active, u.token_version,
                   e.id as employee_id, e.first_name, e.last_name, e.status as employee_status,
                   u.created_at
            FROM users u
            JOIN roles r ON u.role_id = r.id
            LEFT JOIN employees e ON u.id = e.user_id
            WHERE u.organization_id = ?
        `;
        const params = [orgId];

        if (filters && filters.role) {
            query += ' AND (r.name = ? OR r.id = ?)';
            const rVal = filters.role;
            params.push(rVal, isNaN(Number(rVal)) ? -1 : Number(rVal));
        }

        if (filters && filters.search) {
            query += ' AND (LOWER(u.email) LIKE ? OR LOWER(e.first_name) LIKE ? OR LOWER(e.last_name) LIKE ?)';
            const s = `%${filters.search.toLowerCase()}%`;
            params.push(s, s, s);
        }

        query += ' ORDER BY u.created_at DESC';
        return await db.prepare(query).all(...params);
    }

    async create(userData) {
        const db = connect();
        const { organization_id, email, password_hash, role_id } = userData;
        const result = await db.prepare(`
            INSERT INTO users (organization_id, email, password_hash, role_id)
            VALUES (?, ?, ?, ?)
        `).run(organization_id, email, password_hash, role_id);
        return result.lastInsertRowid;
    }

    async updateRole(userId, orgId, roleId) {
        const db = connect();
        const result = await db.prepare(`
            UPDATE users
            SET role_id = ?, token_version = COALESCE(token_version, 1) + 1, updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND organization_id = ?
        `).run(roleId, userId, orgId);
        return result.changes > 0;
    }

    async updateStatus(userId, orgId, isActive) {
        const db = connect();
        const activeLiteral = isActive ? 'TRUE' : 'FALSE';
        const result = await db.prepare(`
            UPDATE users
            SET is_active = ${activeLiteral}, token_version = COALESCE(token_version, 1) + 1, updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND organization_id = ?
        `).run(userId, orgId);
        return result.changes > 0;
    }

    async countActiveAdmins(orgId) {
        const db = connect();
        const row = await db.prepare(`
            SELECT COUNT(*) as count
            FROM users u
            JOIN roles r ON u.role_id = r.id
            WHERE u.organization_id = ? AND r.name = 'ADMIN' AND u.is_active = TRUE
        `).get(orgId);
        return row?.count || 0;
    }

    async findAllRoles() {
        const db = connect();
        return await db.prepare('SELECT id, name, description FROM roles ORDER BY id ASC').all();
    }

    async createOrganizationWithAdmin({ companyName, firstName, lastName, email, password_hash }) {
        const db = connect();
        const execute = async () => {
            // 1. Verify ADMIN system role exists (never fall back to arbitrary ID)
            const adminRole = await db.prepare("SELECT id FROM roles WHERE name = 'ADMIN'").get();
            if (!adminRole || !adminRole.id) {
                throw new Error('System roles are not initialized');
            }
            const roleId = adminRole.id;

            // 2. Insert organization
            const orgResult = await db.prepare('INSERT INTO organizations (name) VALUES (?)').run(companyName);
            const organizationId = orgResult.lastInsertRowid;

            // 3. Insert company settings
            await db.prepare(`
                INSERT INTO settings (organization_id, company_name)
                VALUES (?, ?)
            `).run(organizationId, companyName);

            // 4. Insert user
            const userResult = await db.prepare(`
                INSERT INTO users (organization_id, email, password_hash, role_id, is_active, token_version)
                VALUES (?, ?, ?, ?, TRUE, 1)
            `).run(organizationId, email, password_hash, roleId);
            const userId = userResult.lastInsertRowid;

            // 5. Insert employee profile for primary administrator
            const empResult = await db.prepare(`
                INSERT INTO employees (user_id, organization_id, first_name, last_name, status)
                VALUES (?, ?, ?, ?, 'ACTIVE')
            `).run(userId, organizationId, firstName, lastName);
            const employeeId = empResult.lastInsertRowid;

            // 6. Seed standard asset types / categories for the organization
            const defaultAssetTypes = [
                'Heavy Equipment',
                'Vehicles & Transport',
                'Power Tools & Machinery',
                'Hand Tools & Hardware',
                'Safety & Protective Gear',
                'Electronics & Diagnostics'
            ];
            for (const typeName of defaultAssetTypes) {
                await db.prepare('INSERT INTO asset_types (organization_id, name) VALUES (?, ?)').run(organizationId, typeName);
            }

            // 7. Seed initial primary operational site and zone
            const locResult = await db.prepare(`
                INSERT INTO locations (organization_id, name, address)
                VALUES (?, 'Primary Operating Depot', 'Headquarters / Main Yard')
            `).run(organizationId);
            const locationId = locResult.lastInsertRowid;

            const zoneResult = await db.prepare(`
                INSERT INTO zones (location_id, name, description)
                VALUES (?, 'Main Equipment Yard', 'Primary staging area for all fleet units')
            `).run(locationId);
            const zoneId = zoneResult.lastInsertRowid;

            // Link initial admin employee to default zone so they are not Unassigned
            await db.prepare(`
                INSERT INTO employee_zones (employee_id, zone_id)
                VALUES (?, ?)
            `).run(employeeId, zoneId);

            // 8. Log system activity
            await db.prepare(`
                INSERT INTO activity (organization_id, employee_id, action, details)
                VALUES (?, ?, 'REGISTERED_ORGANIZATION', ?)
            `).run(organizationId, employeeId, `Registered company "${companyName}" with primary admin ${email}`);

            return {
                organizationId,
                userId,
                employeeId
            };
        };

        const tx = db.transaction(execute);
        return await tx();
    }
}

module.exports = new UserRepository();
