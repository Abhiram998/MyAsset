const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, 'phase7_monitoring.test.sqlite');
for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext);
}
process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase7_test_secret_with_sufficient_entropy_123456';

const { runMigrations, connect } = require('../server/db/database');
const app = require('../server/server');

async function run() {
    console.log('=== Phase 7 Remote Operational Monitoring & Evaluator Tests ===');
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
            body: JSON.stringify({ companyName: name, firstName: 'Admin', lastName: name, email, password: 'Phase7StrongPassword!123' })
        });
        assert.strictEqual(res.status, 201);
        const data = await res.json();
        return { jar: extractCookies(res), user: data.user };
    }

    async function login(email) {
        const res = await fetch(`${API}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${server.address().port}` },
            body: JSON.stringify({ email, password: 'Phase7StrongPassword!123' })
        });
        assert.strictEqual(res.status, 200);
        const data = await res.json();
        return { jar: extractCookies(res), user: data.user };
    }

    async function createUser(adminSess, email, roleName, firstName, lastName) {
        const res = await fetch(`${API}/users`, {
            method: 'POST', headers: mutHeaders(adminSess),
            body: JSON.stringify({ first_name: firstName, last_name: lastName, email, role_name: roleName, password: 'Phase7StrongPassword!123' })
        });
        assert.strictEqual(res.status, 201);
        return login(email);
    }

    try {
        const orgA = await registerOrg('Phase7OrgA', 'p7admin@orga.local');
        const orgB = await registerOrg('Phase7OrgB', 'p7admin@orgb.local');

        // 1. Empty org dashboard & freshness contract
        const emptySum = await (await fetch(`${API}/monitoring/summary`, { headers: getHeaders(orgA) })).json();
        assert.strictEqual(emptySum.assets.total, 0);
        assert.strictEqual(emptySum.work_orders.total, 0);
        assert.strictEqual(emptySum.ble_monitoring.status, 'NOT_MONITORED');
        assert.ok(emptySum.generated_at);

        const fresh = await (await fetch(`${API}/monitoring/freshness`, { headers: getHeaders(orgA) })).json();
        assert.strictEqual(fresh.background_evaluator_scheduled, false);
        assert.strictEqual(fresh.ble_monitoring_status, 'NOT_MONITORED');

        const ops1 = await createUser(orgA, 'p7ops@orga.local', 'OPERATIONS MANAGER', 'Ops', 'One');
        const sup1 = await createUser(orgA, 'p7sup1@orga.local', 'SITE / CREW SUPERVISOR', 'Sup', 'One');
        const maint1 = await createUser(orgA, 'p7maint@orga.local', 'MAINTENANCE STAFF', 'Maint', 'One');
        const fw1 = await createUser(orgA, 'p7fw1@orga.local', 'FIELD WORKER', 'Field', 'One');

        const loc = await (await fetch(`${API}/locations`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Hub A' }) })).json();
        const zone1 = await (await fetch(`${API}/zones`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ location_id: loc.id, name: 'Zone 1' }) })).json();
        const zone2 = await (await fetch(`${API}/zones`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ location_id: loc.id, name: 'Zone 2' }) })).json();

        await db.run('INSERT INTO employee_zones (employee_id, zone_id) VALUES (?, ?)', [sup1.user.employee_id, zone1.id]);
        await db.run('INSERT INTO employee_zones (employee_id, zone_id) VALUES (?, ?)', [fw1.user.employee_id, zone1.id]);

        const cat = await (await fetch(`${API}/categories`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Equipment' }) })).json();
        const goodAsset = await (await fetch(`${API}/assets`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Lift 1', asset_type_id: cat.id, zone_id: zone1.id, tag_id: 'L-701' }) })).json();
        const unsafeAsset = await (await fetch(`${API}/assets`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Saw 2', asset_type_id: cat.id, zone_id: zone2.id, tag_id: 'S-702' }) })).json();

        // Trigger safety hazard lock on unsafeAsset
        await fetch(`${API}/maintenance/requests`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ asset_id: unsafeAsset.id, description: 'Blade guard loose', severity: 'CRITICAL', is_safety_hazard: true })
        });

        // Past-due maintenance schedule in Zone 1
        const pastIso = new Date(Date.now() - 86400000).toISOString();
        await fetch(`${API}/maintenance/schedules`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ asset_id: goodAsset.id, title: 'Overdue Lube', due_date: pastIso })
        });

        // Past-due work order + submitted task + cancelled task in Zone 1
        const wo = await (await fetch(`${API}/work-orders`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ title: 'Overdue WO', zone_id: zone1.id, due_date: pastIso })
        })).json();
        await db.run(`INSERT INTO tasks (organization_id, work_order_id, title, status, zone_id, assignee_id, created_by_id) VALUES (?, ?, 'Submitted T', 'SUBMITTED', ?, ?, ?)`, [orgA.user.organization_id, wo.id, zone1.id, fw1.user.employee_id, ops1.user.id]);
        await db.run(`INSERT INTO tasks (organization_id, work_order_id, title, status, zone_id, assignee_id, created_by_id) VALUES (?, ?, 'Cancelled T', 'CANCELLED', ?, ?, ?)`, [orgA.user.organization_id, wo.id, zone1.id, fw1.user.employee_id, ops1.user.id]);

        // Past-end active reservation to test evaluator expiry
        await db.run(
            `INSERT INTO asset_reservations (organization_id, asset_id, requested_by_user_id, starts_at, ends_at, status) VALUES (?, ?, ?, ?, ?, 'ACTIVE')`,
            [orgA.user.organization_id, goodAsset.id, ops1.user.id, new Date(Date.now() - 7200000).toISOString(), new Date(Date.now() - 3600000).toISOString()]
        );

        // 2. Admin org-wide summary accuracy (no double counting; submitted & cancelled NOT verified)
        const adminSum = await (await fetch(`${API}/monitoring/summary`, { headers: getHeaders(orgA) })).json();
        assert.strictEqual(adminSum.assets.total, 2);
        assert.strictEqual(adminSum.assets.unsafe, 1);
        assert.strictEqual(adminSum.assets.safety_clearance_required, 1);
        assert.strictEqual(adminSum.work_orders.overdue, 1);
        assert.strictEqual(adminSum.tasks.submitted, 1);
        assert.strictEqual(adminSum.tasks.cancelled, 1);
        assert.strictEqual(adminSum.tasks.verified_completed, 0);
        assert.strictEqual(adminSum.maintenance.overdue_schedules, 1);

        // 3. Supervisor zone scoping (Zone 1 only; Zone 2 rejected with 403)
        const supSum = await (await fetch(`${API}/monitoring/summary`, { headers: getHeaders(sup1) })).json();
        assert.strictEqual(supSum.assets.total, 1);
        assert.strictEqual(supSum.assets.unsafe, 0); // unsafeAsset is in Zone 2!
        assert.strictEqual((await fetch(`${API}/monitoring/summary?zone_id=${zone2.id}`, { headers: getHeaders(sup1) })).status, 403);

        // 4. Cross-org isolation (orgB sees zero orgA data)
        const orgBSum = await (await fetch(`${API}/monitoring/summary`, { headers: getHeaders(orgB) })).json();
        assert.strictEqual(orgBSum.assets.total, 0);
        assert.strictEqual(orgBSum.work_orders.total, 0);
        assert.strictEqual(orgBSum.maintenance.overdue_schedules, 0);

        // 5. Role guards: Field Worker & Maintenance Staff cannot run evaluator (403)
        assert.strictEqual((await fetch(`${API}/monitoring/evaluate`, { method: 'POST', headers: mutHeaders(fw1) })).status, 403);
        assert.strictEqual((await fetch(`${API}/monitoring/evaluate`, { method: 'POST', headers: mutHeaders(maint1) })).status, 403);

        // 6. Idempotent evaluator: first run creates alerts & expires reservation; repeat run creates 0 duplicate alerts
        const ev1 = await (await fetch(`${API}/monitoring/evaluate`, { method: 'POST', headers: mutHeaders(ops1) })).json();
        assert.strictEqual(ev1.expired_reservations, 1);
        assert.strictEqual(ev1.overdue_schedules, 1);
        assert.strictEqual(ev1.delayed_work_orders, 1);
        assert.ok(ev1.alerts_created >= 2);

        const ev2 = await (await fetch(`${API}/monitoring/evaluate`, { method: 'POST', headers: mutHeaders(ops1) })).json();
        assert.strictEqual(ev2.expired_reservations, 0);
        assert.strictEqual(ev2.alerts_created, 0);

        // 7. Concurrent double evaluation must NOT create duplicate alerts
        await db.run(
            `INSERT INTO maintenance_schedules (organization_id, asset_id, title, due_date, status) VALUES (?, ?, 'Concurrent Overdue Service', ?, 'UPCOMING')`,
            [orgA.user.organization_id, goodAsset.id, new Date(Date.now() - 86400000).toISOString()]
        );
        const [ce1, ce2] = await Promise.all([
            fetch(`${API}/monitoring/evaluate`, { method: 'POST', headers: mutHeaders(ops1) }).then(r => r.json()),
            fetch(`${API}/monitoring/evaluate`, { method: 'POST', headers: mutHeaders(orgA) }).then(r => r.json())
        ]);
        assert.strictEqual(ce1.alerts_created + ce2.alerts_created, 1);

        // 8. Supervisor does NOT see pending attendance corrections outside their zone
        const z2Emp = await createUser(orgA, 'p7fw2@orga.local', 'FIELD WORKER', 'Field', 'Two');
        await db.run('INSERT INTO employee_zones (employee_id, zone_id) VALUES (?, ?)', [z2Emp.user.employee_id, zone2.id]);
        const z2Sess = await db.run(
            `INSERT INTO attendance_sessions (organization_id, employee_id, zone_id, work_date, status, check_in_at) VALUES (?, ?, ?, ?, 'CHECKED_IN', ?)`,
            [orgA.user.organization_id, z2Emp.user.employee_id, zone2.id, new Date().toISOString().slice(0, 10), new Date().toISOString()]
        );
        await db.run(
            `INSERT INTO attendance_corrections (organization_id, session_id, employee_id, requested_by_user_id, reason, status) VALUES (?, ?, ?, ?, 'Zone 2 miss', 'PENDING')`,
            [orgA.user.organization_id, z2Sess.lastInsertRowid, z2Emp.user.employee_id, z2Emp.user.id]
        );
        const supExc = await (await fetch(`${API}/monitoring/exceptions`, { headers: getHeaders(sup1) })).json();
        assert.ok(!supExc.exceptions.some(e => e.category === 'PENDING_ATTENDANCE_CORRECTION'), 'Supervisor saw Zone 2 attendance correction!');
        const adminExc = await (await fetch(`${API}/monitoring/exceptions`, { headers: getHeaders(orgA) })).json();
        assert.ok(adminExc.exceptions.some(e => e.category === 'PENDING_ATTENDANCE_CORRECTION'));

        console.log('ALL PHASE 7 MONITORING, SCOPING & EVALUATOR TESTS PASSED!');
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
