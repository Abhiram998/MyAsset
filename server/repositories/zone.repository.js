const { connect } = require('../db/database');

class ZoneRepository {
    async findAll(user) {
        const db = connect();
        const orgId = typeof user === 'object' && user !== null ? user.organization_id : user;
        
        let query = `
            SELECT z.*, 
                   COALESCE(l.name, 'Primary Facility') as location_name, 
                   COALESCE(l.address, 'Main Address') as location_address,
                   (SELECT COUNT(*) FROM assets WHERE zone_id = z.id AND (status != 'ARCHIVED' OR status IS NULL)) as asset_count,
                   (SELECT COUNT(*) FROM employee_zones WHERE zone_id = z.id) as employee_count,
                   (SELECT COUNT(*) FROM alerts WHERE related_entity_id = z.id AND is_resolved = 0) as alert_count
            FROM zones z
            LEFT JOIN locations l ON z.location_id = l.id
            WHERE l.organization_id = ?
        `;
        const params = [orgId];

        if (user && (user.role_name === 'SITE / CREW SUPERVISOR' || user.role_name === 'FIELD WORKER')) {
            query += ` AND z.id IN (SELECT zone_id FROM employee_zones WHERE employee_id = ?)`;
            params.push(user.employee_id);
        }

        query += ` ORDER BY z.name ASC`;
        return await db.prepare(query).all(...params);
    }

    async findById(id, user) {
        const db = connect();
        const orgId = typeof user === 'object' && user !== null ? user.organization_id : user;
        const query = `
            SELECT z.*, 
                   COALESCE(l.name, 'Primary Facility') as location_name, 
                   COALESCE(l.address, 'Main Address') as location_address
            FROM zones z
            LEFT JOIN locations l ON z.location_id = l.id
            WHERE z.id = ? AND l.organization_id = ?
        `;
        const zone = await db.prepare(query).get(id, orgId);
        if (!zone) return null;

        if (user && (user.role_name === 'SITE / CREW SUPERVISOR' || user.role_name === 'FIELD WORKER')) {
            const hasAccess = await db.prepare(`SELECT 1 FROM employee_zones WHERE employee_id = ? AND zone_id = ?`).get(user.employee_id, id);
            if (!hasAccess) return null;
        }

        zone.assets = await db.prepare(`
            SELECT a.id, a.name, a.tag_id, a.status, at.name as type_name
            FROM assets a
            JOIN asset_types at ON a.asset_type_id = at.id
            WHERE a.zone_id = ? AND (a.status != 'ARCHIVED' OR a.status IS NULL)
        `).all(id);

        zone.crew = await db.prepare(`
            SELECT e.id, e.first_name, e.last_name, e.status, r.name as role_name
            FROM employee_zones ez
            JOIN employees e ON ez.employee_id = e.id
            LEFT JOIN users u ON e.user_id = u.id
            LEFT JOIN roles r ON u.role_id = r.id
            WHERE ez.zone_id = ?
        `).all(id);

        return zone;
    }

    async create(zoneData) {
        const db = connect();
        const { location_id, name, description, latitude, longitude, geofence_radius_m, attendance_policy_override } = zoneData;
        const result = await db.prepare(`
            INSERT INTO zones (location_id, name, description, latitude, longitude, geofence_radius_m, attendance_policy_override)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
            location_id,
            name.trim(),
            description ? description.trim() : null,
            latitude !== undefined && latitude !== null && latitude !== '' ? Number(latitude) : null,
            longitude !== undefined && longitude !== null && longitude !== '' ? Number(longitude) : null,
            geofence_radius_m !== undefined && geofence_radius_m !== null && geofence_radius_m !== '' ? Number(geofence_radius_m) : 150,
            attendance_policy_override ? (typeof attendance_policy_override === 'string' ? attendance_policy_override : JSON.stringify(attendance_policy_override)) : null
        );
        
        return result.lastInsertRowid;
    }

    async update(id, orgId, updates) {
        const db = connect();
        const existing = await this.findById(id, { organization_id: orgId });
        if (!existing) return false;
        const { name, description, latitude, longitude, geofence_radius_m, attendance_policy_override } = updates;
        await db.prepare(`
            UPDATE zones
            SET name = COALESCE(?, name),
                description = COALESCE(?, description),
                latitude = ?,
                longitude = ?,
                geofence_radius_m = COALESCE(?, geofence_radius_m),
                attendance_policy_override = ?
            WHERE id = ?
        `).run(
            name !== undefined ? String(name).trim() : null,
            description !== undefined ? (description ? String(description).trim() : null) : null,
            latitude !== undefined ? (latitude === null || latitude === '' ? null : Number(latitude)) : existing.latitude,
            longitude !== undefined ? (longitude === null || longitude === '' ? null : Number(longitude)) : existing.longitude,
            geofence_radius_m !== undefined && geofence_radius_m !== '' ? Number(geofence_radius_m) : null,
            attendance_policy_override !== undefined
                ? (attendance_policy_override === null ? null : (typeof attendance_policy_override === 'string' ? attendance_policy_override : JSON.stringify(attendance_policy_override)))
                : existing.attendance_policy_override,
            Number(id)
        );
        return true;
    }
}

module.exports = new ZoneRepository();
