/**
 * Tenant Isolation & Foreign-Key Ownership Validation Helpers
 * Ensures all referenced entities belong to the caller's authenticated organization.
 */
function createHttpError(status, message) {
    const err = new Error(message);
    err.status = status;
    return err;
}

async function assertLocationInOrg(db, locationId, orgId) {
    const row = await db.prepare('SELECT id FROM locations WHERE id = ? AND organization_id = ?').get(Number(locationId), orgId);
    if (!row) throw createHttpError(404, 'Location not found in this organization');
    return row;
}

async function assertZoneInOrg(db, zoneId, orgId) {
    const row = await db.prepare(`
        SELECT z.id, z.location_id
        FROM zones z
        JOIN locations l ON z.location_id = l.id
        WHERE z.id = ? AND l.organization_id = ?
    `).get(Number(zoneId), orgId);
    if (!row) throw createHttpError(404, 'Zone not found in this organization');
    return row;
}

async function assertAssetTypeInOrg(db, typeId, orgId) {
    const row = await db.prepare('SELECT id FROM asset_types WHERE id = ? AND organization_id = ?').get(Number(typeId), orgId);
    if (!row) throw createHttpError(404, 'Asset category not found in this organization');
    return row;
}

async function assertAssetInOrg(db, assetId, orgId) {
    const row = await db.prepare('SELECT id, name, zone_id, status, asset_type_id, lifecycle_status, operational_condition FROM assets WHERE id = ? AND organization_id = ?').get(Number(assetId), orgId);
    if (!row) throw createHttpError(404, 'Asset not found in this organization');
    return row;
}

async function assertEmployeeInOrg(db, employeeId, orgId) {
    const row = await db.prepare('SELECT id, user_id, first_name, last_name, employment_status FROM employees WHERE id = ? AND organization_id = ?').get(Number(employeeId), orgId);
    if (!row) throw createHttpError(404, 'Employee not found in this organization');
    return row;
}

async function assertTaskInOrg(db, taskId, orgId) {
    const row = await db.prepare('SELECT id, zone_id, assignee_id, asset_id FROM tasks WHERE id = ? AND organization_id = ?').get(Number(taskId), orgId);
    if (!row) throw createHttpError(404, 'Task not found in this organization');
    return row;
}

async function assertCustomFieldsBelongToType(db, customValues, typeId) {
    if (!Array.isArray(customValues) || customValues.length === 0) return;
    const validRows = await db.prepare('SELECT id FROM asset_custom_fields WHERE asset_type_id = ?').all(Number(typeId));
    const validIds = new Set(validRows.map(r => Number(r.id)));
    for (const cv of customValues) {
        if (!cv || cv.field_id === undefined || !validIds.has(Number(cv.field_id))) {
            throw createHttpError(400, 'Invalid custom field reference for this asset category');
        }
    }
}

module.exports = {
    createHttpError,
    assertLocationInOrg,
    assertZoneInOrg,
    assertAssetTypeInOrg,
    assertAssetInOrg,
    assertEmployeeInOrg,
    assertTaskInOrg,
    assertCustomFieldsBelongToType
};
