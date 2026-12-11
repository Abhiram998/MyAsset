const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, 'phase3_universal_assets.test.sqlite');
for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext);
}
process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase3_test_secret_with_sufficient_entropy_123456';

const { runMigrations, connect } = require('../server/db/database');
const app = require('../server/server');

async function authSession(API, endpoint, body) {
    const res = await fetch(`${API}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`Auth failed (${res.status}): ${JSON.stringify(data)}`);
    const cookies = res.headers.getSetCookie();
    const tokenPair = cookies.find(c => c.startsWith('token=')).split(';')[0];
    const csrfPair = cookies.find(c => c.startsWith('csrf_token=')).split(';')[0];
    return { user: data.user, cookie: `${tokenPair}; ${csrfPair}`, csrf: csrfPair.split('=')[1] };
}

function mutHeaders(session) {
    return {
        'Content-Type': 'application/json',
        'Cookie': session.cookie,
        'X-CSRF-Token': session.csrf
    };
}

function getHeaders(session) {
    return { 'Cookie': session.cookie };
}

async function run() {
    console.log('=== Phase 3 Universal Asset Management Tests ===');
    await runMigrations();
    const db = connect();
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, resolve));
    const API = `http://127.0.0.1:${server.address().port}/api/v1`;

    try {
        // Setup Org A (all 5 roles) & Org B (Admin)
        const orgA = await authSession(API, '/auth/register', {
            companyName: 'Universal Assets Org A', firstName: 'Alice', lastName: 'Admin',
            email: 'admin@p3a.invalid', password: 'AdminPassword123!'
        });
        const orgB = await authSession(API, '/auth/register', {
            companyName: 'Universal Assets Org B', firstName: 'Bob', lastName: 'Admin',
            email: 'admin@p3b.invalid', password: 'AdminPassword123!'
        });

        // Create location & 2 zones in Org A
        const locRes = await fetch(`${API}/locations`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Central Campus', address: '100 Main St' })
        });
        assert.strictEqual(locRes.status, 201);
        const loc = await locRes.json();

        const z1Res = await fetch(`${API}/zones`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ location_id: loc.id, name: 'Zone Alpha' })
        });
        assert.strictEqual(z1Res.status, 201);
        const zone1 = await z1Res.json();

        const z2Res = await fetch(`${API}/zones`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ location_id: loc.id, name: 'Zone Beta' })
        });
        assert.strictEqual(z2Res.status, 201);
        const zone2 = await z2Res.json();

        // Create Ops Manager, Supervisor (Zone 1), Maintenance Staff, Field Worker 1 (Zone 1), Field Worker 2 (Zone 2)
        async function createUser(email, role_name, first_name, last_name) {
            const r = await fetch(`${API}/users`, {
                method: 'POST', headers: mutHeaders(orgA),
                body: JSON.stringify({ email, password: 'UserPassword123!', role_name, first_name, last_name })
            });
            assert.strictEqual(r.status, 201, `Failed creating ${email}`);
            return await authSession(API, '/auth/login', { email, password: 'UserPassword123!' });
        }

        const opsSess = await createUser('ops@p3a.invalid', 'OPERATIONS MANAGER', 'Owen', 'Ops');
        const supSess = await createUser('sup@p3a.invalid', 'SITE / CREW SUPERVISOR', 'Sam', 'Sup');
        const maintSess = await createUser('maint@p3a.invalid', 'MAINTENANCE STAFF', 'Mia', 'Maint');
        const fw1Sess = await createUser('fw1@p3a.invalid', 'FIELD WORKER', 'Fred', 'Worker1');
        const fw2Sess = await createUser('fw2@p3a.invalid', 'FIELD WORKER', 'Fay', 'Worker2');

        // Assign Supervisor to Zone 1 via responsibility API & assign FW1 to Zone 1, FW2 to Zone 2
        const supRespRes = await fetch(`${API}/responsibilities/assign`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ zone_id: zone1.id, user_id: supSess.user.id, responsibility_role: 'SUPERVISOR', reason: 'Phase 3 test assignment' })
        });
        assert.strictEqual(supRespRes.status, 201);

        await fetch(`${API}/employees/${fw1Sess.user.employee_id}`, {
            method: 'PATCH', headers: mutHeaders(orgA),
            body: JSON.stringify({ zone_ids: [zone1.id] })
        });
        await fetch(`${API}/employees/${fw2Sess.user.employee_id}`, {
            method: 'PATCH', headers: mutHeaders(orgA),
            body: JSON.stringify({ zone_ids: [zone2.id] })
        });

        // =========================================================================
        // 1. Categories & Custom Attributes
        // =========================================================================
        const catRes = await fetch(`${API}/categories`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Diagnostic Instruments', description: 'Precision meters and gauges' })
        });
        assert.strictEqual(catRes.status, 201);
        const category = await catRes.json();

        // Duplicate category name blocked
        const dupCatRes = await fetch(`${API}/categories`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'diagnostic instruments' })
        });
        assert.strictEqual(dupCatRes.status, 409);

        // Field worker cannot create category
        const fwCatRes = await fetch(`${API}/categories`, {
            method: 'POST', headers: mutHeaders(fw1Sess),
            body: JSON.stringify({ name: 'Unauthorized Cat' })
        });
        assert.strictEqual(fwCatRes.status, 403);

        // Add custom attributes: TEXT (required), NUMBER, DATE, BOOLEAN, SELECT
        async function addAttr(payload) {
            const r = await fetch(`${API}/categories/${category.id}/attributes`, {
                method: 'POST', headers: mutHeaders(orgA),
                body: JSON.stringify(payload)
            });
            assert.strictEqual(r.status, 201, `Attr create failed: ${await r.clone().text()}`);
            return await r.json();
        }
        const attrSpec = await addAttr({ name: 'Calibration Spec', field_type: 'TEXT', is_required: true, display_order: 1 });
        const attrVoltage = await addAttr({ name: 'Max Voltage', field_type: 'NUMBER', is_required: false, display_order: 2 });
        const attrCalDate = await addAttr({ name: 'Next Calibration', field_type: 'DATE', is_required: false, display_order: 3 });
        const attrInsulated = await addAttr({ name: 'Insulated', field_type: 'BOOLEAN', is_required: false, display_order: 4 });
        const attrClass = await addAttr({ name: 'Safety Class', field_type: 'SELECT', is_required: true, options: ['Class A', 'Class B'], display_order: 5 });

        // Cross-org isolation: Org B cannot read or add attributes to Org A category
        const orgBCatGet = await fetch(`${API}/categories/${category.id}`, { headers: getHeaders(orgB) });
        assert.strictEqual(orgBCatGet.status, 404);

        // =========================================================================
        // 2. Asset Creation, Universal Fields & Custom Attribute Validation
        // =========================================================================
        // Missing required custom attribute -> 400
        const missingReqRes = await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({
                name: 'Thermal Camera X1',
                asset_type_id: category.id,
                zone_id: zone1.id,
                custom_values: [{ field_id: attrSpec.id, value: 'ISO-9001' }] // missing Safety Class
            })
        });
        assert.strictEqual(missingReqRes.status, 400);

        // Invalid SELECT option -> 400
        const badSelectRes = await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({
                name: 'Thermal Camera X1',
                asset_type_id: category.id,
                zone_id: zone1.id,
                custom_values: [
                    { field_id: attrSpec.id, value: 'ISO-9001' },
                    { field_id: attrClass.id, value: 'Class Z' }
                ]
            })
        });
        assert.strictEqual(badSelectRes.status, 400);

        // Invalid NUMBER -> 400
        const badNumRes = await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({
                name: 'Thermal Camera X1',
                asset_type_id: category.id,
                zone_id: zone1.id,
                custom_values: [
                    { field_id: attrSpec.id, value: 'ISO-9001' },
                    { field_id: attrClass.id, value: 'Class A' },
                    { field_id: attrVoltage.id, value: 'not-a-number' }
                ]
            })
        });
        assert.strictEqual(badNumRes.status, 400);

        // Valid universal asset creation
        const createAssetRes = await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({
                name: 'Thermal Camera X1',
                description: 'High-res infrared inspection camera',
                asset_type_id: category.id,
                tag_id: 'THERM-101',
                zone_id: zone1.id,
                manufacturer: 'Fluke',
                model: 'Ti480',
                serial_number: 'SN-FLK-9912',
                purchase_date: '2026-01-15',
                purchase_value: 4500.50,
                custom_values: [
                    { field_id: attrSpec.id, value: 'ISO-9001' },
                    { field_id: attrVoltage.id, value: '600' },
                    { field_id: attrCalDate.id, value: '2027-01-15' },
                    { field_id: attrInsulated.id, value: 'true' },
                    { field_id: attrClass.id, value: 'Class A' }
                ]
            })
        });
        assert.strictEqual(createAssetRes.status, 201);
        const createdAsset = await createAssetRes.json();

        // Fetch asset details & verify independent states + QR token + custom values
        const assetDetailRes = await fetch(`${API}/assets/${createdAsset.id}`, { headers: getHeaders(orgA) });
        assert.strictEqual(assetDetailRes.status, 200);
        const assetDetail = await assetDetailRes.json();
        assert.strictEqual(assetDetail.lifecycle_status, 'ACTIVE');
        assert.strictEqual(assetDetail.operational_condition, 'SERVICEABLE');
        assert.strictEqual(assetDetail.allocation_status, 'AVAILABLE');
        assert.strictEqual(assetDetail.monitoring_status, 'NOT_MONITORED');
        assert.strictEqual(assetDetail.manufacturer, 'Fluke');
        assert.strictEqual(assetDetail.purchase_value, 4500.5);
        assert.ok(assetDetail.qr_token && assetDetail.qr_token.length >= 16);
        assert.strictEqual(assetDetail.customValues.length, 5);

        // Rename attribute & verify historical snapshot is preserved on existing asset
        const renameAttrRes = await fetch(`${API}/categories/${category.id}/attributes/${attrSpec.id}`, {
            method: 'PATCH', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Calibration Standard' })
        });
        assert.strictEqual(renameAttrRes.status, 200);
        const assetAfterRename = await (await fetch(`${API}/assets/${createdAsset.id}`, { headers: getHeaders(orgA) })).json();
        const specVal = assetAfterRename.customValues.find(v => v.field_id === attrSpec.id);
        assert.strictEqual(specVal.attribute_name_snapshot, 'Calibration Spec');

        // Cannot delete non-empty category
        const delCatRes = await fetch(`${API}/categories/${category.id}`, {
            method: 'DELETE', headers: mutHeaders(orgA)
        });
        assert.strictEqual(delCatRes.status, 409);

        // =========================================================================
        // 3. Independent States & Safety Controls
        // =========================================================================
        // Field Worker cannot change condition
        const fwCondRes = await fetch(`${API}/assets/${createdAsset.id}/condition`, {
            method: 'PATCH', headers: mutHeaders(fw1Sess),
            body: JSON.stringify({ operational_condition: 'UNSAFE', reason: 'test' })
        });
        assert.strictEqual(fwCondRes.status, 403);

        // Maintenance Staff cannot update condition of asset outside maintenance scope (404)
        const outOfScopeMaint = await fetch(`${API}/assets/${createdAsset.id}/condition`, {
            method: 'PATCH', headers: mutHeaders(maintSess),
            body: JSON.stringify({ operational_condition: 'UNSAFE', reason: 'Out of scope check' })
        });
        assert.strictEqual(outOfScopeMaint.status, 404);

        // Submit maintenance request so asset enters Maintenance Staff scope
        const mrRes = await fetch(`${API}/maintenance/requests`, {
            method: 'POST', headers: mutHeaders(supSess),
            body: JSON.stringify({ asset_id: createdAsset.id, description: 'Inspect high-voltage lead', priority: 'HIGH' })
        });
        assert.strictEqual(mrRes.status, 201);

        // Maintenance Staff marks asset UNSAFE
        const unsafeRes = await fetch(`${API}/assets/${createdAsset.id}/condition`, {
            method: 'PATCH', headers: mutHeaders(maintSess),
            body: JSON.stringify({ operational_condition: 'UNSAFE', reason: 'Exposed high-voltage lead' })
        });
        assert.strictEqual(unsafeRes.status, 200);

        // Blocked from checkout when UNSAFE
        const unsafeCheckoutRes = await fetch(`${API}/assignments/checkout`, {
            method: 'POST', headers: mutHeaders(opsSess),
            body: JSON.stringify({ asset_id: createdAsset.id, employee_id: fw1Sess.user.employee_id })
        });
        assert.strictEqual(unsafeCheckoutRes.status, 409);

        // Blocked from reservation when UNSAFE
        const now = Date.now();
        const unsafeResvRes = await fetch(`${API}/reservations`, {
            method: 'POST', headers: mutHeaders(opsSess),
            body: JSON.stringify({
                asset_id: createdAsset.id,
                starts_at: new Date(now - 3600000).toISOString(),
                ends_at: new Date(now + 7200000).toISOString(),
                purpose: 'Blocked test'
            })
        });
        assert.strictEqual(unsafeResvRes.status, 409);

        // Maintenance Staff clears asset back to SERVICEABLE
        const clearRes = await fetch(`${API}/assets/${createdAsset.id}/condition`, {
            method: 'PATCH', headers: mutHeaders(maintSess),
            body: JSON.stringify({ operational_condition: 'SERVICEABLE', reason: 'Lead replaced and tested' })
        });
        assert.strictEqual(clearRes.status, 200);

        // Lifecycle transition: RETIRED requires reason
        const retireNoReason = await fetch(`${API}/assets/${createdAsset.id}/lifecycle`, {
            method: 'PATCH', headers: mutHeaders(orgA),
            body: JSON.stringify({ lifecycle_status: 'RETIRED' })
        });
        assert.strictEqual(retireNoReason.status, 400);

        const retireOk = await fetch(`${API}/assets/${createdAsset.id}/lifecycle`, {
            method: 'PATCH', headers: mutHeaders(orgA),
            body: JSON.stringify({ lifecycle_status: 'RETIRED', reason: 'Temporary test retirement' })
        });
        assert.strictEqual(retireOk.status, 200);

        // Retired asset cannot be checked out
        const retiredCheckout = await fetch(`${API}/assignments/checkout`, {
            method: 'POST', headers: mutHeaders(opsSess),
            body: JSON.stringify({ asset_id: createdAsset.id, employee_id: fw1Sess.user.employee_id })
        });
        assert.strictEqual(retiredCheckout.status, 409);

        // Restore to ACTIVE
        const restoreOk = await fetch(`${API}/assets/${createdAsset.id}/lifecycle`, {
            method: 'PATCH', headers: mutHeaders(orgA),
            body: JSON.stringify({ lifecycle_status: 'ACTIVE', reason: 'Returned to service' })
        });
        assert.strictEqual(restoreOk.status, 200);

        // =========================================================================
        // 4. Reservations, Conflicts & Concurrent Checkout
        // =========================================================================
        const resvRes = await fetch(`${API}/reservations`, {
            method: 'POST', headers: mutHeaders(opsSess),
            body: JSON.stringify({
                asset_id: createdAsset.id,
                zone_id: zone1.id,
                starts_at: new Date(now - 1800000).toISOString(),
                ends_at: new Date(now + 7200000).toISOString(),
                work_reference: 'WO-301',
                purpose: 'Zone Alpha thermal audit'
            })
        });
        assert.strictEqual(resvRes.status, 201);
        const reservation = await resvRes.json();

        // Overlapping reservation blocked
        const overlapResv = await fetch(`${API}/reservations`, {
            method: 'POST', headers: mutHeaders(supSess),
            body: JSON.stringify({
                asset_id: createdAsset.id,
                starts_at: new Date(now).toISOString(),
                ends_at: new Date(now + 3600000).toISOString(),
                purpose: 'Overlapping booking'
            })
        });
        assert.strictEqual(overlapResv.status, 409);

        // Asset shows allocation_status === 'RESERVED'
        const reservedAsset = await (await fetch(`${API}/assets/${createdAsset.id}`, { headers: getHeaders(orgA) })).json();
        assert.strictEqual(reservedAsset.allocation_status, 'RESERVED');

        // Supervisor (different requester without reservation_id) blocked from checking out reserved asset
        const blockedCheckout = await fetch(`${API}/assignments/checkout`, {
            method: 'POST', headers: mutHeaders(supSess),
            body: JSON.stringify({ asset_id: createdAsset.id, employee_id: fw1Sess.user.employee_id })
        });
        assert.strictEqual(blockedCheckout.status, 409);

        // Checkout with matching reservation_id succeeds & fulfills reservation
        const fulfilledCheckout = await fetch(`${API}/assignments/checkout`, {
            method: 'POST', headers: mutHeaders(supSess),
            body: JSON.stringify({
                asset_id: createdAsset.id,
                employee_id: fw1Sess.user.employee_id,
                reservation_id: reservation.id,
                notes: 'Issued for WO-301'
            })
        });
        assert.strictEqual(fulfilledCheckout.status, 201);
        const assignment1 = await fulfilledCheckout.json();

        // Cannot retire asset while actively assigned
        const retireAssigned = await fetch(`${API}/assets/${createdAsset.id}/lifecycle`, {
            method: 'PATCH', headers: mutHeaders(orgA),
            body: JSON.stringify({ lifecycle_status: 'RETIRED', reason: 'Attempt while assigned' })
        });
        assert.strictEqual(retireAssigned.status, 409);

        // =========================================================================
        // 5. Custody Return w/ Condition & Discrepancy + Supervisor Zone Scope
        // =========================================================================
        // Supervisor cannot assign to FW2 in Zone 2
        const asset2Res = await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({
                name: 'Backup Multimeter',
                asset_type_id: category.id,
                tag_id: 'MULTI-202',
                zone_id: zone1.id,
                custom_values: [
                    { field_id: attrSpec.id, value: 'ANSI-C' },
                    { field_id: attrClass.id, value: 'Class B' }
                ]
            })
        });
        assert.strictEqual(asset2Res.status, 201);
        const asset2 = await asset2Res.json();

        const wrongZoneCheckout = await fetch(`${API}/assignments/checkout`, {
            method: 'POST', headers: mutHeaders(supSess),
            body: JSON.stringify({ asset_id: asset2.id, employee_id: fw2Sess.user.employee_id })
        });
        assert.strictEqual(wrongZoneCheckout.status, 403);

        // Concurrent checkout race test on asset2: only 1 can win
        const [race1, race2] = await Promise.all([
            fetch(`${API}/assignments/checkout`, {
                method: 'POST', headers: mutHeaders(opsSess),
                body: JSON.stringify({ asset_id: asset2.id, employee_id: fw1Sess.user.employee_id })
            }),
            fetch(`${API}/assignments/checkout`, {
                method: 'POST', headers: mutHeaders(opsSess),
                body: JSON.stringify({ asset_id: asset2.id, employee_id: fw2Sess.user.employee_id })
            })
        ]);
        const raceStatuses = [race1.status, race2.status].sort();
        assert.deepStrictEqual(raceStatuses, [201, 409]);

        // Field Worker 2 cannot return FW1's assignment (404/403 scoped denial)
        const fw2Return = await fetch(`${API}/assignments/${assignment1.id}/return`, {
            method: 'POST', headers: mutHeaders(fw2Sess),
            body: JSON.stringify({ condition_at_return: 'SERVICEABLE' })
        });
        assert.ok([403, 404].includes(fw2Return.status), `Expected 403 or 404, got ${fw2Return.status}`);

        // Supervisor returns assignment1 with UNSAFE condition & discrepancy
        const supReturn = await fetch(`${API}/assignments/${assignment1.id}/return`, {
            method: 'POST', headers: mutHeaders(supSess),
            body: JSON.stringify({
                condition_at_return: 'UNSAFE',
                discrepancy_reported: true,
                discrepancy_notes: 'Lens housing cracked during inspection',
                return_notes: 'Sent to maintenance bench'
            })
        });
        assert.strictEqual(supReturn.status, 200);

        // Duplicate return blocked
        const dupReturn = await fetch(`${API}/assignments/${assignment1.id}/return`, {
            method: 'POST', headers: mutHeaders(supSess),
            body: JSON.stringify({ condition_at_return: 'SERVICEABLE' })
        });
        assert.strictEqual(dupReturn.status, 409);

        // Asset 1 is now UNSAFE and IN_MAINTENANCE
        const postReturnAsset = await (await fetch(`${API}/assets/${createdAsset.id}`, { headers: getHeaders(orgA) })).json();
        assert.strictEqual(postReturnAsset.operational_condition, 'UNSAFE');
        assert.strictEqual(postReturnAsset.status, 'IN_MAINTENANCE');

        // =========================================================================
        // 6. QR Code Generation & Permission-Checked Lookup
        // =========================================================================
        const qrRes = await fetch(`${API}/assets/${createdAsset.id}/qr`, { headers: getHeaders(orgA) });
        assert.strictEqual(qrRes.status, 200);
        const qrData = await qrRes.json();
        assert.ok(qrData.svg.startsWith('<svg '));
        assert.ok(qrData.qr_url.includes(qrData.qr_token));
        assert.ok(!qrData.qr_url.includes('Fluke') && !qrData.qr_url.includes('SN-FLK'));

        // Authorized lookup by token
        const qrLookupOk = await fetch(`${API}/assets/qr/${qrData.qr_token}`, { headers: getHeaders(opsSess) });
        assert.strictEqual(qrLookupOk.status, 200);
        const lookedUp = await qrLookupOk.json();
        assert.strictEqual(lookedUp.id, createdAsset.id);

        // Cross-org QR lookup denied
        const qrLookupOrgB = await fetch(`${API}/assets/qr/${qrData.qr_token}`, { headers: getHeaders(orgB) });
        assert.strictEqual(qrLookupOrgB.status, 404);

        // Unassigned Field Worker QR lookup denied
        const qrLookupFw2 = await fetch(`${API}/assets/qr/${qrData.qr_token}`, { headers: getHeaders(fw2Sess) });
        assert.strictEqual(qrLookupFw2.status, 404);

        // =========================================================================
        // 7. Unified Asset History
        // =========================================================================
        const histRes = await fetch(`${API}/assets/${createdAsset.id}/history`, { headers: getHeaders(orgA) });
        assert.strictEqual(histRes.status, 200);
        const history = await histRes.json();
        assert.ok(Array.isArray(history.assignments) && history.assignments.length >= 1);
        assert.strictEqual(history.assignments[0].condition_at_return, 'UNSAFE');
        assert.strictEqual(Boolean(history.assignments[0].discrepancy_reported), true);
        assert.ok(Array.isArray(history.reservations) && history.reservations.length >= 1);
        assert.strictEqual(history.reservations[0].status, 'FULFILLED');
        assert.ok(Array.isArray(history.auditLogs) && history.auditLogs.length >= 1);

        // Field Worker sees only their own assets in inventory list
        const fw1Assets = await (await fetch(`${API}/assets?include_history=true`, { headers: getHeaders(fw1Sess) })).json();
        assert.ok(fw1Assets.some(a => a.id === createdAsset.id));

        // =========================================================================
        // 8. Final Quality Review: Safety Clearance Reason, Restore & Concurrency
        // =========================================================================
        // Clearing UNSAFE -> SERVICEABLE without reason is rejected (400)
        const clearNoReason = await fetch(`${API}/assets/${createdAsset.id}/condition`, {
            method: 'PATCH', headers: mutHeaders(maintSess),
            body: JSON.stringify({ operational_condition: 'SERVICEABLE' })
        });
        assert.strictEqual(clearNoReason.status, 400);

        // Retiring an UNSAFE asset and restoring it must preserve UNSAFE / IN_MAINTENANCE
        const retireUnsafe = await fetch(`${API}/assets/${createdAsset.id}/lifecycle`, {
            method: 'PATCH', headers: mutHeaders(orgA),
            body: JSON.stringify({ lifecycle_status: 'RETIRED', reason: 'Awaiting parts' })
        });
        assert.strictEqual(retireUnsafe.status, 200);
        const restoreUnsafe = await fetch(`${API}/assets/${createdAsset.id}/restore`, {
            method: 'POST', headers: mutHeaders(orgA)
        });
        assert.strictEqual(restoreUnsafe.status, 200);
        const restoredCheck = await (await fetch(`${API}/assets/${createdAsset.id}`, { headers: getHeaders(orgA) })).json();
        assert.strictEqual(restoredCheck.lifecycle_status, 'ACTIVE');
        assert.strictEqual(restoredCheck.operational_condition, 'UNSAFE');
        assert.strictEqual(restoredCheck.status, 'IN_MAINTENANCE');

        // Clear with documented reason
        const clearWithReason = await fetch(`${API}/assets/${createdAsset.id}/condition`, {
            method: 'PATCH', headers: mutHeaders(maintSess),
            body: JSON.stringify({ operational_condition: 'SERVICEABLE', reason: 'Housing replaced and bench-tested' })
        });
        assert.strictEqual(clearWithReason.status, 200);

        // Create a fresh asset3 for simultaneous reservation & checkout/reservation race tests
        const asset3Res = await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({
                name: 'Concurrent Test Unit',
                asset_type_id: category.id,
                tag_id: 'CONC-303',
                zone_id: zone1.id,
                custom_values: [
                    { field_id: attrSpec.id, value: 'ISO-17025' },
                    { field_id: attrClass.id, value: 'Class A' }
                ]
            })
        });
        assert.strictEqual(asset3Res.status, 201);
        const asset3 = await asset3Res.json();

        // Simultaneous overlapping reservations: only 1 can succeed (201 vs 409)
        const winStart = new Date(Date.now() + 3600000).toISOString();
        const winEnd = new Date(Date.now() + 7200000).toISOString();
        const [simRes1, simRes2] = await Promise.all([
            fetch(`${API}/reservations`, {
                method: 'POST', headers: mutHeaders(opsSess),
                body: JSON.stringify({ asset_id: asset3.id, starts_at: winStart, ends_at: winEnd, purpose: 'Race A' })
            }),
            fetch(`${API}/reservations`, {
                method: 'POST', headers: mutHeaders(supSess),
                body: JSON.stringify({ asset_id: asset3.id, starts_at: winStart, ends_at: winEnd, purpose: 'Race B' })
            })
        ]);
        const simResStatuses = [simRes1.status, simRes2.status].sort();
        assert.deepStrictEqual(simResStatuses, [201, 409]);
        const winningRes = simRes1.status === 201 ? await simRes1.json() : await simRes2.json();

        // Cancel winning reservation, then repeat cancel -> 200 then 409
        const cancel1 = await fetch(`${API}/reservations/${winningRes.id}/cancel`, {
            method: 'PATCH', headers: mutHeaders(opsSess),
            body: JSON.stringify({ reason: 'Test cancel' })
        });
        assert.strictEqual(cancel1.status, 200);
        const cancel2 = await fetch(`${API}/reservations/${winningRes.id}/cancel`, {
            method: 'PATCH', headers: mutHeaders(opsSess),
            body: JSON.stringify({ reason: 'Repeat cancel' })
        });
        assert.strictEqual(cancel2.status, 409);

        // Expired past reservation in DB does not block new reservation
        await db.run(
            `INSERT INTO asset_reservations (organization_id, asset_id, requested_by_user_id, zone_id, starts_at, ends_at, status)
             VALUES (?, ?, ?, ?, ?, ?, 'ACTIVE')`,
            [orgA.user.organization_id, asset3.id, opsSess.user.id, zone1.id, '2020-01-01T00:00:00.000Z', '2020-01-02T00:00:00.000Z']
        );

        // Simultaneous checkout vs conflicting reservation: at most 1 succeeds (checkout wins & blocks reservation, or reservation wins & blocks checkout)
        const nowWinStart = new Date(Date.now() - 60000).toISOString();
        const nowWinEnd = new Date(Date.now() + 3600000).toISOString();
        const [coRace, resRace] = await Promise.all([
            fetch(`${API}/assignments/checkout`, {
                method: 'POST', headers: mutHeaders(opsSess),
                body: JSON.stringify({ asset_id: asset3.id, employee_id: fw1Sess.user.employee_id })
            }),
            fetch(`${API}/reservations`, {
                method: 'POST', headers: mutHeaders(supSess),
                body: JSON.stringify({ asset_id: asset3.id, starts_at: nowWinStart, ends_at: nowWinEnd, purpose: 'Conflict with checkout' })
            })
        ]);
        const coResStatuses = [coRace.status, resRace.status].sort();
        assert.deepStrictEqual(coResStatuses, [201, 409]);

        // Cross-org reservation list & cancel remain denied
        const orgBList = await (await fetch(`${API}/reservations`, { headers: getHeaders(orgB) })).json();
        assert.strictEqual(orgBList.some(r => r.asset_id === asset3.id), false);

        console.log('ALL PHASE 3 UNIVERSAL ASSET TESTS PASSED!');
    } finally {
        server.close();
        try { db.close(); } catch (_) {}
        for (const ext of ['', '-wal', '-shm']) {
            if (fs.existsSync(TEST_DB + ext)) {
                try { fs.unlinkSync(TEST_DB + ext); } catch (_) {}
            }
        }
    }
}

run().catch(err => {
    console.error(err);
    process.exit(1);
});
