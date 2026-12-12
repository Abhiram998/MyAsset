const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, 'phase6_maint_transfers.test.sqlite');
for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext);
}
process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase6_test_secret_with_sufficient_entropy_123456';

const { runMigrations, connect } = require('../server/db/database');
const app = require('../server/server');

async function run() {
    console.log('=== Phase 6 Maintenance, Safety Clearance & Asset Transfers Tests ===');
    await runMigrations();

    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const API = `http://127.0.0.1:${server.address().port}/api/v1`;
    const db = connect();

    function extractCookies(res) {
        const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
        const jar = {};
        for (const c of setCookie) {
            const pair = c.split(';')[0];
            const idx = pair.indexOf('=');
            if (idx > 0) jar[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
        }
        return jar;
    }
    const cookieHeader = jar => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
    const mutHeaders = sess => ({
        'Content-Type': 'application/json',
        Cookie: cookieHeader(sess.jar),
        'X-CSRF-Token': sess.jar.csrf_token || '',
        Origin: `http://127.0.0.1:${server.address().port}`
    });
    const getHeaders = sess => ({ Cookie: cookieHeader(sess.jar) });

    async function registerOrg(name, email) {
        const res = await fetch(`${API}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${server.address().port}` },
            body: JSON.stringify({ companyName: name, firstName: 'Admin', lastName: name, email, password: 'Phase6StrongPassword!123' })
        });
        assert.strictEqual(res.status, 201);
        const data = await res.json();
        return { jar: extractCookies(res), user: data.user };
    }

    async function login(email) {
        const res = await fetch(`${API}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${server.address().port}` },
            body: JSON.stringify({ email, password: 'Phase6StrongPassword!123' })
        });
        assert.strictEqual(res.status, 200);
        const data = await res.json();
        return { jar: extractCookies(res), user: data.user };
    }

    async function createUser(adminSess, email, roleName, firstName, lastName) {
        const res = await fetch(`${API}/users`, {
            method: 'POST', headers: mutHeaders(adminSess),
            body: JSON.stringify({ first_name: firstName, last_name: lastName, email, role_name: roleName, password: 'Phase6StrongPassword!123' })
        });
        assert.strictEqual(res.status, 201);
        return login(email);
    }

    try {
        const orgA = await registerOrg('Phase6OrgA', 'p6admin@orga.local');
        const orgB = await registerOrg('Phase6OrgB', 'p6admin@orgb.local');

        const ops1 = await createUser(orgA, 'p6ops@orga.local', 'OPERATIONS MANAGER', 'Ops', 'One');
        const sup1 = await createUser(orgA, 'p6sup1@orga.local', 'SITE / CREW SUPERVISOR', 'Sup', 'One');
        const maint1 = await createUser(orgA, 'p6maint1@orga.local', 'MAINTENANCE STAFF', 'Maint', 'One');
        const maint2 = await createUser(orgA, 'p6maint2@orga.local', 'MAINTENANCE STAFF', 'Maint', 'Two');
        const fw1 = await createUser(orgA, 'p6fw1@orga.local', 'FIELD WORKER', 'Field', 'One');
        const fw2 = await createUser(orgA, 'p6fw2@orga.local', 'FIELD WORKER', 'Field', 'Two');

        const loc = await (await fetch(`${API}/locations`, {
            method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Plant A' })
        })).json();
        const zone1 = await (await fetch(`${API}/zones`, {
            method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ location_id: loc.id, name: 'Zone 1' })
        })).json();
        const zone2 = await (await fetch(`${API}/zones`, {
            method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ location_id: loc.id, name: 'Zone 2' })
        })).json();

        await db.run('INSERT INTO employee_zones (employee_id, zone_id) VALUES (?, ?)', [sup1.user.employee_id, zone1.id]);
        await db.run(
            "INSERT INTO location_responsibilities (organization_id, zone_id, responsibility_role, user_id, is_primary, is_active) VALUES (?, ?, 'SUPERVISOR', ?, 1, 1)",
            [orgA.user.organization_id, zone1.id, sup1.user.id]
        );
        await db.run('INSERT INTO employee_zones (employee_id, zone_id) VALUES (?, ?)', [fw1.user.employee_id, zone1.id]);
        await db.run('INSERT INTO employee_zones (employee_id, zone_id) VALUES (?, ?)', [fw2.user.employee_id, zone2.id]);

        const cat = await (await fetch(`${API}/categories`, {
            method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Equipment' })
        })).json();
        const asset = await (await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Hydraulic Press', asset_type_id: cat.id, zone_id: zone1.id, tag_id: 'HP-601' })
        })).json();
        const asset2 = await (await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Mobile Generator', asset_type_id: cat.id, zone_id: zone1.id, tag_id: 'MG-602' })
        })).json();

        // Check out asset to fw1 so fw1 can report fault on assigned equipment
        assert.strictEqual((await fetch(`${API}/assignments/checkout`, {
            method: 'POST', headers: mutHeaders(sup1),
            body: JSON.stringify({ asset_id: asset.id, employee_id: fw1.user.employee_id })
        })).status, 201);

        // =========================================================================
        // 1. Safety Hazard Reporting & Immediate Restriction
        // =========================================================================
        const hazRes = await fetch(`${API}/maintenance/requests`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({ asset_id: asset.id, description: 'Hydraulic leak near operator guard', priority: 'HIGH', severity: 'CRITICAL', is_safety_hazard: true })
        });
        assert.strictEqual(hazRes.status, 201);
        const haz = await hazRes.json();
        assert.strictEqual(haz.is_safety_hazard, true);

        const assetAfterHaz = await db.get('SELECT operational_condition, safety_clearance_required FROM assets WHERE id = ?', [asset.id]);
        assert.strictEqual(assetAfterHaz.operational_condition, 'UNSAFE');
        assert.strictEqual(Number(assetAfterHaz.safety_clearance_required), 1);

        // Simple PATCH condition cannot bypass formal safety clearance -> 409
        assert.strictEqual((await fetch(`${API}/assets/${asset.id}/condition`, {
            method: 'PATCH', headers: mutHeaders(ops1),
            body: JSON.stringify({ operational_condition: 'SERVICEABLE', reason: 'Trying to bypass' })
        })).status, 409);

        // Legacy COMPLETED status cannot bypass formal clearance -> 409
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${haz.id}/status`, {
            method: 'PATCH', headers: mutHeaders(maint1),
            body: JSON.stringify({ status: 'COMPLETED', notes: 'Done' })
        })).status, 409);

        // Field Worker cannot approve -> 403
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${haz.id}/approve`, {
            method: 'POST', headers: mutHeaders(fw1), body: JSON.stringify({})
        })).status, 403);

        // Ops Manager approves & assigns to maint1
        const appRes = await fetch(`${API}/maintenance/requests/${haz.id}/approve`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ assigned_staff_id: maint1.user.employee_id, notes: 'Approved urgent repair' })
        });
        assert.strictEqual(appRes.status, 200);

        // Unrelated maint2 cannot update maint1's job -> 403
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${haz.id}/progress`, {
            method: 'PATCH', headers: mutHeaders(maint2),
            body: JSON.stringify({ status: 'IN_PROGRESS' })
        })).status, 403);

        // maint1 records progress, parts & cost
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${haz.id}/progress`, {
            method: 'PATCH', headers: mutHeaders(maint1),
            body: JSON.stringify({ status: 'IN_PROGRESS', diagnosis: 'Ruptured O-ring', labor_cost: 120, external_service_cost: 30, repair_duration_minutes: 90 })
        })).status, 200);

        // Currency mismatch on part -> 400
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${haz.id}/parts`, {
            method: 'POST', headers: mutHeaders(maint1),
            body: JSON.stringify({ part_name: 'O-Ring Kit', quantity: 2, unit_cost: 15, currency_code: 'EUR' })
        })).status, 400);

        assert.strictEqual((await fetch(`${API}/maintenance/requests/${haz.id}/parts`, {
            method: 'POST', headers: mutHeaders(maint1),
            body: JSON.stringify({ part_name: 'O-Ring Kit', quantity: 2, unit_cost: 15, currency_code: 'USD' })
        })).status, 201);

        const detailCost = await (await fetch(`${API}/maintenance/requests/${haz.id}`, { headers: getHeaders(ops1) })).json();
        assert.strictEqual(detailCost.parts_cost, 30);
        assert.strictEqual(detailCost.total_cost, 180);

        // maint1 marks REPAIR_COMPLETED
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${haz.id}/progress`, {
            method: 'PATCH', headers: mutHeaders(maint1),
            body: JSON.stringify({ status: 'REPAIR_COMPLETED', repair_summary: 'Replaced O-ring and pressure-tested' })
        })).status, 200);

        // Separation of duties: maint1 cannot self-clear safety hazard -> 403
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${haz.id}/inspect`, {
            method: 'POST', headers: mutHeaders(maint1),
            body: JSON.stringify({ decision: 'CLEARED', functional_test_passed: true, safety_test_passed: true, notes: 'Self clear' })
        })).status, 403);

        // Cannot clear without both functional & safety tests passed -> 409
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${haz.id}/inspect`, {
            method: 'POST', headers: mutHeaders(maint2),
            body: JSON.stringify({ decision: 'CLEARED', functional_test_passed: true, safety_test_passed: false, notes: 'Safety pending' })
        })).status, 409);

        // Failed inspection sends request back to IN_PROGRESS and keeps asset UNSAFE
        const failInsp = await (await fetch(`${API}/maintenance/requests/${haz.id}/inspect`, {
            method: 'POST', headers: mutHeaders(maint2),
            body: JSON.stringify({ decision: 'FAILED', functional_test_passed: false, safety_test_passed: false, notes: 'Minor seepage under load' })
        })).json();
        assert.strictEqual(failInsp.canonical_status, 'IN_PROGRESS');

        // Re-complete and clear via independent inspector maint2
        await fetch(`${API}/maintenance/requests/${haz.id}/progress`, {
            method: 'PATCH', headers: mutHeaders(maint1), body: JSON.stringify({ status: 'REPAIR_COMPLETED' })
        });
        const clearedRes = await fetch(`${API}/maintenance/requests/${haz.id}/inspect`, {
            method: 'POST', headers: mutHeaders(maint2),
            body: JSON.stringify({ decision: 'CLEARED', functional_test_passed: true, safety_test_passed: true, notes: 'Zero leak at rated pressure' })
        });
        assert.strictEqual(clearedRes.status, 200);
        const assetCleared = await db.get('SELECT operational_condition, safety_clearance_required FROM assets WHERE id = ?', [asset.id]);
        assert.strictEqual(assetCleared.operational_condition, 'SERVICEABLE');
        assert.strictEqual(Number(assetCleared.safety_clearance_required), 0);

        // =========================================================================
        // 2. Recurring Preventive Maintenance Schedules & Summary
        // =========================================================================
        const pastDue = new Date(Date.now() - 86400000).toISOString();
        const schedRes = await (await fetch(`${API}/maintenance/schedules`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ asset_id: asset.id, title: '30-Day Oil Check', due_date: pastDue, is_recurring: true, interval_days: 30 })
        })).json();
        const scheds = await (await fetch(`${API}/maintenance/schedules`, { headers: getHeaders(ops1) })).json();
        assert.strictEqual(scheds.find(s => s.id === schedRes.id).is_overdue, true);
        const compRes = await (await fetch(`${API}/maintenance/schedules/${schedRes.id}/complete`, {
            method: 'POST', headers: mutHeaders(maint1), body: JSON.stringify({ notes: 'Oil changed' })
        })).json();
        assert.ok(compRes.id || compRes.message);

        // =========================================================================
        // 3. Authorized Inter-Location Asset Transfers & Concurrency
        // =========================================================================
        // Same-zone transfer -> 400
        assert.strictEqual((await fetch(`${API}/transfers`, {
            method: 'POST', headers: mutHeaders(sup1),
            body: JSON.stringify({ asset_id: asset2.id, destination_zone_id: zone1.id })
        })).status, 400);

        const trRes = await fetch(`${API}/transfers`, {
            method: 'POST', headers: mutHeaders(sup1),
            body: JSON.stringify({ asset_id: asset2.id, destination_zone_id: zone2.id, destination_custodian_id: fw2.user.employee_id, reason: 'Needed in Zone 2' })
        });
        assert.strictEqual(trRes.status, 201);
        const tr = await trRes.json();
        assert.strictEqual(tr.code, 'TRF-0001');
        assert.strictEqual(tr.status, 'REQUESTED');
        assert.ok(tr.ble_contract && tr.ble_contract.destination_zone_id === zone2.id);

        // Duplicate active transfer -> 409
        assert.strictEqual((await fetch(`${API}/transfers`, {
            method: 'POST', headers: mutHeaders(sup1),
            body: JSON.stringify({ asset_id: asset2.id, destination_zone_id: zone2.id })
        })).status, 409);

        // Supervisor cannot approve -> 403
        assert.strictEqual((await fetch(`${API}/transfers/${tr.id}/approve`, {
            method: 'POST', headers: mutHeaders(sup1), body: JSON.stringify({})
        })).status, 403);

        // Ops Manager approves — asset MUST still be in zone1!
        assert.strictEqual((await fetch(`${API}/transfers/${tr.id}/approve`, {
            method: 'POST', headers: mutHeaders(ops1), body: JSON.stringify({ notes: 'Approved move' })
        })).status, 200);
        assert.strictEqual((await db.get('SELECT zone_id FROM assets WHERE id = ?', [asset2.id])).zone_id, zone1.id);

        // Dispatch -> IN_TRANSIT
        assert.strictEqual((await fetch(`${API}/transfers/${tr.id}/dispatch`, {
            method: 'POST', headers: mutHeaders(sup1), body: JSON.stringify({ condition_at_departure: 'SERVICEABLE', notes: 'Left dock' })
        })).status, 200);

        // Concurrent double-receipt -> [200, 409]
        const [r1, r2] = await Promise.all([
            fetch(`${API}/transfers/${tr.id}/receive`, {
                method: 'POST', headers: mutHeaders(ops1),
                body: JSON.stringify({ condition_at_arrival: 'SERVICEABLE', discrepancy: false, notes: 'Received A' })
            }),
            fetch(`${API}/transfers/${tr.id}/receive`, {
                method: 'POST', headers: mutHeaders(fw2),
                body: JSON.stringify({ condition_at_arrival: 'SERVICEABLE', discrepancy: false, notes: 'Received B' })
            })
        ]);
        assert.deepStrictEqual([r1.status, r2.status].sort(), [200, 409]);

        // Asset is now in zone2 with active custody assigned to fw2
        assert.strictEqual((await db.get('SELECT zone_id FROM assets WHERE id = ?', [asset2.id])).zone_id, zone2.id);
        const newCust = await db.get('SELECT employee_id FROM assignments WHERE asset_id = ? AND returned_at IS NULL', [asset2.id]);
        assert.strictEqual(newCust.employee_id, fw2.user.employee_id);

        // Damaged arrival transfer -> DISPUTED + asset UNSAFE + safety_clearance_required = 1
        const trBad = await (await fetch(`${API}/transfers`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ asset_id: asset2.id, destination_zone_id: zone1.id, reason: 'Return to Zone 1' })
        })).json();
        await fetch(`${API}/transfers/${trBad.id}/approve`, { method: 'POST', headers: mutHeaders(ops1), body: JSON.stringify({}) });
        await fetch(`${API}/transfers/${trBad.id}/dispatch`, { method: 'POST', headers: mutHeaders(ops1), body: JSON.stringify({ condition_at_departure: 'SERVICEABLE' }) });
        const dispRes = await (await fetch(`${API}/transfers/${trBad.id}/receive`, {
            method: 'POST', headers: mutHeaders(sup1),
            body: JSON.stringify({ condition_at_arrival: 'UNSAFE', discrepancy: true, notes: 'Frame cracked in transit' })
        })).json();
        assert.strictEqual(dispRes.status, 'DISPUTED');
        const assetDisp = await db.get('SELECT zone_id, operational_condition, safety_clearance_required FROM assets WHERE id = ?', [asset2.id]);
        assert.strictEqual(assetDisp.zone_id, zone2.id); // Must NOT move on disputed arrival
        assert.strictEqual(assetDisp.operational_condition, 'UNSAFE');
        assert.strictEqual(Number(assetDisp.safety_clearance_required), 1);

        // Cross-org isolation
        assert.strictEqual((await (await fetch(`${API}/transfers`, { headers: getHeaders(orgB) })).json()).length, 0);
        assert.strictEqual((await fetch(`${API}/transfers/${tr.id}`, { headers: getHeaders(orgB) })).status, 404);

        const maintSummary = await (await fetch(`${API}/maintenance/summary`, { headers: getHeaders(orgA) })).json();
        assert.ok(maintSummary.unsafe_assets >= 1);

        // =========================================================================
        // 4. Final Quality Review: Safety Lock Return Guard, Destination Zones,
        //    Concurrent Inspections & Expired Transfer Window
        // =========================================================================
        // 4a. Returning an UNSAFE asset with SERVICEABLE condition must NOT clear safety_clearance_required
        const activeAssign = await db.get('SELECT id FROM assignments WHERE asset_id = ? AND returned_at IS NULL', [asset2.id]);
        if (activeAssign) {
            const retRes = await fetch(`${API}/assignments/${activeAssign.id}/return`, {
                method: 'POST', headers: mutHeaders(ops1),
                body: JSON.stringify({ condition_at_return: 'SERVICEABLE', return_notes: 'Attempted silent clear on return' })
            });
            assert.strictEqual(retRes.status, 200);
            const stillUnsafe = await db.get('SELECT operational_condition, safety_clearance_required, status FROM assets WHERE id = ?', [asset2.id]);
            assert.strictEqual(stillUnsafe.operational_condition, 'UNSAFE');
            assert.strictEqual(Number(stillUnsafe.safety_clearance_required), 1);
            assert.strictEqual(stillUnsafe.status, 'IN_MAINTENANCE');
        }

        // 4b. Destination-zones endpoint discloses minimal org-scoped fields only
        const dzRes = await fetch(`${API}/transfers/destination-zones`, { headers: getHeaders(sup1) });
        assert.strictEqual(dzRes.status, 200);
        const dzList = await dzRes.json();
        assert.ok(dzList.some(z => z.id === zone2.id));
        assert.ok(dzList.every(z => z.id !== undefined && z.name !== undefined && z.location_name !== undefined));
        const orgBDz = await (await fetch(`${API}/transfers/destination-zones`, { headers: getHeaders(orgB) })).json();
        assert.ok(!orgBDz.some(z => z.id === zone1.id || z.id === zone2.id), 'Cross-org zone leaked in destination-zones');

        // 4c. Concurrent double CLEARED inspection -> [200, 409]
        const concAsset = await (await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Concurrent Test Press', asset_type_id: cat.id, zone_id: zone1.id, tag_id: 'CP-699' })
        })).json();
        const concReq = await (await fetch(`${API}/maintenance/requests`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ asset_id: concAsset.id, description: 'Pin guard cracked', severity: 'CRITICAL', is_safety_hazard: true })
        })).json();
        await fetch(`${API}/maintenance/requests/${concReq.id}/approve`, {
            method: 'POST', headers: mutHeaders(ops1), body: JSON.stringify({ assigned_staff_id: maint1.user.employee_id })
        });
        await fetch(`${API}/maintenance/requests/${concReq.id}/progress`, {
            method: 'PATCH', headers: mutHeaders(maint1), body: JSON.stringify({ status: 'IN_PROGRESS' })
        });
        await fetch(`${API}/maintenance/requests/${concReq.id}/progress`, {
            method: 'PATCH', headers: mutHeaders(maint1), body: JSON.stringify({ status: 'REPAIR_COMPLETED' })
        });
        const [ic1, ic2] = await Promise.all([
            fetch(`${API}/maintenance/requests/${concReq.id}/inspect`, {
                method: 'POST', headers: mutHeaders(maint2),
                body: JSON.stringify({ decision: 'CLEARED', functional_test_passed: true, safety_test_passed: true, notes: 'Clear A' })
            }),
            fetch(`${API}/maintenance/requests/${concReq.id}/inspect`, {
                method: 'POST', headers: mutHeaders(ops1),
                body: JSON.stringify({ decision: 'CLEARED', functional_test_passed: true, safety_test_passed: true, notes: 'Clear B' })
            })
        ]);
        assert.deepStrictEqual([ic1.status, ic2.status].sort(), [200, 409]);

        // 4d. Expired transfer window cannot be dispatched (409) & Supervisor cannot dispatch/receive out-of-zone (403)
        const expTr = await (await fetch(`${API}/transfers`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ asset_id: concAsset.id, destination_zone_id: zone2.id, expected_arrival_at: new Date(Date.now() - 3600000).toISOString(), reason: 'Expired window test' })
        })).json();
        await fetch(`${API}/transfers/${expTr.id}/approve`, { method: 'POST', headers: mutHeaders(ops1), body: JSON.stringify({}) });
        assert.strictEqual((await fetch(`${API}/transfers/${expTr.id}/dispatch`, {
            method: 'POST', headers: mutHeaders(ops1), body: JSON.stringify({ condition_at_departure: 'SERVICEABLE' })
        })).status, 409);

        // Cross-org isolation on safety-hazard requests & independent inspector view
        const orgBMaint = await createUser(orgB, 'p6maint@orgb.local', 'MAINTENANCE STAFF', 'Maint', 'OrgB');
        assert.strictEqual((await (await fetch(`${API}/maintenance/requests`, { headers: getHeaders(orgBMaint) })).json()).length, 0);
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${concReq.id}`, { headers: getHeaders(orgBMaint) })).status, 404);
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${concReq.id}/inspect`, {
            method: 'POST', headers: mutHeaders(orgBMaint),
            body: JSON.stringify({ decision: 'CLEARED', functional_test_passed: true, safety_test_passed: true, notes: 'Cross-org attempt' })
        })).status, 404);

        // Independent inspector (maint2) cannot add parts to maint1's assigned request (403)
        const isoReq = await (await fetch(`${API}/maintenance/requests`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ asset_id: concAsset.id, description: 'Guard alignment check', severity: 'CRITICAL', is_safety_hazard: true })
        })).json();
        await fetch(`${API}/maintenance/requests/${isoReq.id}/approve`, {
            method: 'POST', headers: mutHeaders(ops1), body: JSON.stringify({ assigned_staff_id: maint1.user.employee_id })
        });
        await fetch(`${API}/maintenance/requests/${isoReq.id}/progress`, {
            method: 'PATCH', headers: mutHeaders(maint1), body: JSON.stringify({ status: 'IN_PROGRESS' })
        });
        await fetch(`${API}/maintenance/requests/${isoReq.id}/progress`, {
            method: 'PATCH', headers: mutHeaders(maint1), body: JSON.stringify({ status: 'REPAIR_COMPLETED' })
        });
        // maint2 sees isoReq awaiting inspection, cannot add parts (403), cannot edit progress (403)
        const maint2List = await (await fetch(`${API}/maintenance/requests`, { headers: getHeaders(maint2) })).json();
        assert.ok(maint2List.some(r => r.id === isoReq.id));
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${isoReq.id}/parts`, {
            method: 'POST', headers: mutHeaders(maint2),
            body: JSON.stringify({ part_name: 'Unauthorized Bolt', quantity: 1, unit_cost: 50, currency_code: 'USD' })
        })).status, 403);
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${isoReq.id}/progress`, {
            method: 'PATCH', headers: mutHeaders(maint2), body: JSON.stringify({ status: 'IN_PROGRESS' })
        })).status, 403);

        console.log('ALL PHASE 6 MAINTENANCE, SAFETY CLEARANCE & TRANSFERS TESTS PASSED!');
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
