const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, 'phase10a_e2e.test.sqlite');
for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext);
}
process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase10a_test_secret_with_sufficient_entropy_123456';

const { runMigrations, connect } = require('../server/db/database');
const app = require('../server/server');

async function timed(label, fn, timings) {
    const start = process.hrtime.bigint();
    const res = await fn();
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    timings[label] = Number(ms.toFixed(2));
    return res;
}

async function run() {
    console.log('=== Phase 10A Full Cross-Module E2E Integration (Phases 1-9) ===');
    await runMigrations();

    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const API = `http://127.0.0.1:${server.address().port}/api/v1`;
    const db = connect();
    const timings = {};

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
            body: JSON.stringify({ companyName: name, firstName: 'Admin', lastName: name, email, password: 'Phase10StrongPassword!123' })
        });
        assert.strictEqual(res.status, 201);
        return { jar: extractCookies(res), user: (await res.json()).user };
    }
    async function login(email) {
        const res = await fetch(`${API}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${server.address().port}` },
            body: JSON.stringify({ email, password: 'Phase10StrongPassword!123' })
        });
        assert.strictEqual(res.status, 200);
        return { jar: extractCookies(res), user: (await res.json()).user };
    }
    async function createUser(adminSess, email, roleName, firstName, lastName) {
        const res = await fetch(`${API}/users`, {
            method: 'POST', headers: mutHeaders(adminSess),
            body: JSON.stringify({ first_name: firstName, last_name: lastName, email, role_name: roleName, password: 'Phase10StrongPassword!123' })
        });
        assert.strictEqual(res.status, 201);
        return login(email);
    }

    let orgAId = null;
    try {
        // 1-2. Registration, roles & locations
        const orgA = await registerOrg('E2EOrgA', 'e2e_admin@orga.local');
        const orgB = await registerOrg('E2EOrgB', 'e2e_admin@orgb.local');
        orgAId = orgA.user.organization_id;

        const ops = await createUser(orgA, 'e2e_ops@orga.local', 'OPERATIONS MANAGER', 'Ops', 'Lead');
        const sup = await createUser(orgA, 'e2e_sup@orga.local', 'SITE / CREW SUPERVISOR', 'Site', 'Sup');
        const maint1 = await createUser(orgA, 'e2e_m1@orga.local', 'MAINTENANCE STAFF', 'Tech', 'One');
        const maint2 = await createUser(orgA, 'e2e_m2@orga.local', 'MAINTENANCE STAFF', 'Tech', 'Two');
        const fw = await createUser(orgA, 'e2e_fw@orga.local', 'FIELD WORKER', 'Field', 'Worker');

        const loc = await (await fetch(`${API}/locations`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Central Campus' }) })).json();
        const z1 = await (await fetch(`${API}/zones`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ location_id: loc.id, name: 'Zone Alpha' }) })).json();
        const z2 = await (await fetch(`${API}/zones`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ location_id: loc.id, name: 'Zone Beta' }) })).json();
        await db.run('INSERT INTO employee_zones (employee_id, zone_id) VALUES (?, ?)', [sup.user.employee_id, z1.id]);
        await db.run('INSERT INTO employee_zones (employee_id, zone_id) VALUES (?, ?)', [fw.user.employee_id, z1.id]);
        await db.run(
            "INSERT INTO location_responsibilities (organization_id, zone_id, responsibility_role, user_id, is_primary, is_active) VALUES (?, ?, 'SUPERVISOR', ?, 1, 1)",
            [orgAId, z1.id, sup.user.id]
        );

        // 3-4. Attendance check-in
        const ciRes = await fetch(`${API}/attendance/events`, {
            method: 'POST', headers: mutHeaders(fw),
            body: JSON.stringify({ event_type: 'CHECK_IN', zone_id: z1.id, notes: 'E2E shift start' })
        });
        assert.ok([200, 201].includes(ciRes.status));

        // 5. Asset registration & QR
        const cat = await (await fetch(`${API}/categories`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Heavy Gear' }) })).json();
        const asset = await (await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Lift Unit E2E', asset_type_id: cat.id, zone_id: z1.id, tag_id: 'E2E-101' })
        })).json();
        assert.strictEqual((await fetch(`${API}/assets/${asset.id}/qr`, { headers: getHeaders(orgA) })).status, 200);

        // 6-7. Reservation & Checkout
        const resv = await fetch(`${API}/reservations`, {
            method: 'POST', headers: mutHeaders(ops),
            body: JSON.stringify({
                asset_id: asset.id, zone_id: z1.id,
                starts_at: new Date(Date.now() + 3600000).toISOString(),
                ends_at: new Date(Date.now() + 7200000).toISOString()
            })
        });
        assert.strictEqual(resv.status, 201);
        const coRes = await fetch(`${API}/assignments/checkout`, {
            method: 'POST', headers: mutHeaders(sup),
            body: JSON.stringify({ asset_id: asset.id, employee_id: fw.user.employee_id })
        });
        assert.strictEqual(coRes.status, 201);
        const checkoutId = (await coRes.json()).id;

        // 8-12. Work order -> Task -> Photo Evidence -> Submit -> Correction -> Resubmit -> Verify
        const wo = await (await fetch(`${API}/work-orders`, {
            method: 'POST', headers: mutHeaders(ops),
            body: JSON.stringify({ title: 'E2E Inspection', zone_id: z1.id, verification_requirements: { notes: true, photo: true, checklist: true } })
        })).json();
        const task = await (await fetch(`${API}/work-orders/${wo.id}/tasks`, {
            method: 'POST', headers: mutHeaders(sup),
            body: JSON.stringify({ title: 'Inspect Mast', assignee_id: fw.user.employee_id, checklists: ['Bolts tight'] })
        })).json();

        await fetch(`${API}/tasks/${task.id}/status`, { method: 'PATCH', headers: mutHeaders(fw), body: JSON.stringify({ status: 'IN_PROGRESS' }) });
        await fetch(`${API}/tasks/checklists/${task.checklists[0].id}`, { method: 'PATCH', headers: mutHeaders(fw), body: JSON.stringify({ is_completed: true }) });
        const pngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]).toString('base64');
        assert.strictEqual((await fetch(`${API}/tasks/${task.id}/evidence/upload`, {
            method: 'POST', headers: mutHeaders(fw),
            body: JSON.stringify({ filename: 'e2e.png', mime_type: 'image/png', content_base64: pngB64 })
        })).status, 201);
        assert.strictEqual((await fetch(`${API}/tasks/${task.id}/submit`, {
            method: 'POST', headers: mutHeaders(fw), body: JSON.stringify({ completion_notes: 'Attempt 1' })
        })).status, 201);
        assert.strictEqual((await fetch(`${API}/tasks/${task.id}/verify`, {
            method: 'POST', headers: mutHeaders(fw), body: JSON.stringify({ decision: 'VERIFIED', notes: 'Self' })
        })).status, 403);
        assert.strictEqual((await fetch(`${API}/tasks/${task.id}/verify`, {
            method: 'POST', headers: mutHeaders(sup), body: JSON.stringify({ decision: 'CORRECTION_REQUESTED', notes: 'Add serial note' })
        })).status, 200);
        assert.strictEqual((await fetch(`${API}/tasks/${task.id}/submit`, {
            method: 'POST', headers: mutHeaders(fw), body: JSON.stringify({ completion_notes: 'Serial E2E-101 confirmed' })
        })).status, 201);
        assert.strictEqual((await fetch(`${API}/tasks/${task.id}/verify`, {
            method: 'POST', headers: mutHeaders(sup), body: JSON.stringify({ decision: 'VERIFIED', notes: 'Looks good' })
        })).status, 200);

        const woDone = await (await fetch(`${API}/work-orders/${wo.id}`, { headers: getHeaders(ops) })).json();
        assert.strictEqual(woDone.status, 'COMPLETED');

        // 13-17. Safety hazard -> lock -> blocked PATCH -> repair -> self-clear blocked -> independent clear
        const haz = await (await fetch(`${API}/maintenance/requests`, {
            method: 'POST', headers: mutHeaders(fw),
            body: JSON.stringify({ asset_id: asset.id, description: 'Hydraulic hose tear', severity: 'CRITICAL', is_safety_hazard: true })
        })).json();
        assert.strictEqual((await fetch(`${API}/assets/${asset.id}/condition`, {
            method: 'PATCH', headers: mutHeaders(ops), body: JSON.stringify({ operational_condition: 'SERVICEABLE', reason: 'bypass' })
        })).status, 409);

        // Return asset while locked -> safety_clearance_required must persist
        assert.strictEqual((await fetch(`${API}/assignments/${checkoutId}/return`, {
            method: 'POST', headers: mutHeaders(sup), body: JSON.stringify({ condition_at_return: 'SERVICEABLE' })
        })).status, 200);
        assert.strictEqual(Number((await db.get('SELECT safety_clearance_required FROM assets WHERE id = ?', [asset.id])).safety_clearance_required), 1);

        await fetch(`${API}/maintenance/requests/${haz.id}/approve`, {
            method: 'POST', headers: mutHeaders(ops), body: JSON.stringify({ assigned_staff_id: maint1.user.employee_id })
        });
        await fetch(`${API}/maintenance/requests/${haz.id}/progress`, {
            method: 'PATCH', headers: mutHeaders(maint1), body: JSON.stringify({ status: 'IN_PROGRESS', labor_cost: 80 })
        });
        await fetch(`${API}/maintenance/requests/${haz.id}/parts`, {
            method: 'POST', headers: mutHeaders(maint1), body: JSON.stringify({ part_name: 'Hose', quantity: 1, unit_cost: 40, currency_code: 'USD' })
        });
        await fetch(`${API}/maintenance/requests/${haz.id}/progress`, {
            method: 'PATCH', headers: mutHeaders(maint1), body: JSON.stringify({ status: 'REPAIR_COMPLETED', repair_summary: 'Replaced hose' })
        });
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${haz.id}/inspect`, {
            method: 'POST', headers: mutHeaders(maint1), body: JSON.stringify({ decision: 'CLEARED', functional_test_passed: true, safety_test_passed: true, notes: 'Self' })
        })).status, 403);
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${haz.id}/inspect`, {
            method: 'POST', headers: mutHeaders(maint2), body: JSON.stringify({ decision: 'CLEARED', functional_test_passed: true, safety_test_passed: true, notes: 'Passed pressure test' })
        })).status, 200);

        // 18-19. Inter-location transfer Alpha -> Beta
        const tr = await (await fetch(`${API}/transfers`, {
            method: 'POST', headers: mutHeaders(sup), body: JSON.stringify({ asset_id: asset.id, destination_zone_id: z2.id, reason: 'Deploy to Beta' })
        })).json();
        await fetch(`${API}/transfers/${tr.id}/approve`, { method: 'POST', headers: mutHeaders(ops), body: JSON.stringify({}) });
        await fetch(`${API}/transfers/${tr.id}/dispatch`, { method: 'POST', headers: mutHeaders(sup), body: JSON.stringify({ condition_at_departure: 'SERVICEABLE' }) });
        await fetch(`${API}/transfers/${tr.id}/receive`, { method: 'POST', headers: mutHeaders(ops), body: JSON.stringify({ condition_at_arrival: 'SERVICEABLE' }) });
        assert.strictEqual((await db.get('SELECT zone_id FROM assets WHERE id = ?', [asset.id])).zone_id, z2.id);

        // 20-24. BLE observation, Monitoring summary, Worker notification, CSV export & measured timings
        const gw = await (await fetch(`${API}/ble/gateways`, {
            method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Beta GW', zone_id: z2.id })
        })).json();
        await fetch(`${API}/ble/tags`, {
            method: 'POST', headers: mutHeaders(ops), body: JSON.stringify({ tag_identifier: 'E2E-TAG-1', asset_id: asset.id })
        });
        await timed('ble_ingest', () => fetch(`${API}/ble/ingest/observations`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gw.credential_token}` },
            body: JSON.stringify({ observations: [{ idempotency_key: 'e2e-obs-1', tag_identifier: 'E2E-TAG-1', rssi: -62 }] })
        }), timings);

        await timed('monitoring_summary', () => fetch(`${API}/monitoring/summary`, { headers: getHeaders(orgA) }), timings);
        await timed('work_orders_list', () => fetch(`${API}/work-orders`, { headers: getHeaders(ops) }), timings);
        await timed('assets_list', () => fetch(`${API}/assets`, { headers: getHeaders(orgA) }), timings);
        await timed('maintenance_list', () => fetch(`${API}/maintenance/requests`, { headers: getHeaders(ops) }), timings);
        await timed('transfers_list', () => fetch(`${API}/transfers`, { headers: getHeaders(ops) }), timings);
        await timed('worker_run', () => fetch(`${API}/notifications/worker/run`, { method: 'POST', headers: mutHeaders(ops) }), timings);
        await timed('notifications_list', () => fetch(`${API}/notifications`, { headers: getHeaders(orgA) }), timings);
        const csvRes = await timed('csv_export', () => fetch(`${API}/reports/asset-register?format=csv`, { headers: getHeaders(orgA) }), timings);
        assert.strictEqual(csvRes.status, 200);

        // Cross-org final isolation check
        assert.strictEqual((await (await fetch(`${API}/monitoring/summary`, { headers: getHeaders(orgB) })).json()).assets.total, 0);
        assert.strictEqual((await (await fetch(`${API}/ble/gateways`, { headers: getHeaders(orgB) })).json()).length, 0);
        assert.strictEqual((await (await fetch(`${API}/transfers`, { headers: getHeaders(orgB) })).json()).length, 0);

        console.log('PHASE_10A_TIMINGS_MS=' + JSON.stringify(timings));
        console.log('ALL PHASE 10A 24-STEP E2E INTEGRATION CHECKS PASSED!');
    } finally {
        server.close();
        try { db.close(); } catch (_) {}
        for (const ext of ['', '-wal', '-shm']) {
            if (fs.existsSync(TEST_DB + ext)) try { fs.unlinkSync(TEST_DB + ext); } catch (_) {}
        }
        if (orgAId) {
            const evDir = path.resolve(__dirname, `../server/storage/evidence/org_${orgAId}`);
            if (fs.existsSync(evDir)) try { fs.rmSync(evDir, { recursive: true, force: true }); } catch (_) {}
        }
    }
}

run().catch(err => {
    console.error(err);
    process.exit(1);
});
