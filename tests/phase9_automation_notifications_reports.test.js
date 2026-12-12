const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, 'phase9_notifications.test.sqlite');
for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext);
}
process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase9_test_secret_with_sufficient_entropy_123456';

const { runMigrations, connect } = require('../server/db/database');
const app = require('../server/server');

async function run() {
    console.log('=== Phase 9 Notifications, Automation Rules, Worker & Scheduled Reports Tests ===');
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
            body: JSON.stringify({ companyName: name, firstName: 'Admin', lastName: name, email, password: 'Phase9StrongPassword!123' })
        });
        assert.strictEqual(res.status, 201);
        const data = await res.json();
        return { jar: extractCookies(res), user: data.user };
    }

    async function login(email) {
        const res = await fetch(`${API}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${server.address().port}` },
            body: JSON.stringify({ email, password: 'Phase9StrongPassword!123' })
        });
        assert.strictEqual(res.status, 200);
        const data = await res.json();
        return { jar: extractCookies(res), user: data.user };
    }

    async function createUser(adminSess, email, roleName, firstName, lastName) {
        const res = await fetch(`${API}/users`, {
            method: 'POST', headers: mutHeaders(adminSess),
            body: JSON.stringify({ first_name: firstName, last_name: lastName, email, role_name: roleName, password: 'Phase9StrongPassword!123' })
        });
        assert.strictEqual(res.status, 201);
        return login(email);
    }

    try {
        const orgA = await registerOrg('Phase9OrgA', 'p9admin@orga.local');
        const orgB = await registerOrg('Phase9OrgB', 'p9admin@orgb.local');
        const ops1 = await createUser(orgA, 'p9ops@orga.local', 'OPERATIONS MANAGER', 'Ops', 'One');
        const fw1 = await createUser(orgA, 'p9fw@orga.local', 'FIELD WORKER', 'Field', 'One');

        const loc = await (await fetch(`${API}/locations`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Hub A' }) })).json();
        const zone1 = await (await fetch(`${API}/zones`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ location_id: loc.id, name: 'Zone 1' }) })).json();
        const cat = await (await fetch(`${API}/categories`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Equipment' }) })).json();
        const unsafeAsset = await (await fetch(`${API}/assets`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Boiler 9', asset_type_id: cat.id, zone_id: zone1.id, tag_id: 'B-901' }) })).json();

        await fetch(`${API}/maintenance/requests`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ asset_id: unsafeAsset.id, description: 'Pressure valve fault', severity: 'CRITICAL', is_safety_hazard: true })
        });

        // 1. Run worker job -> creates durable run & deduplicated notifications
        const run1 = await (await fetch(`${API}/notifications/worker/run`, { method: 'POST', headers: mutHeaders(ops1) })).json();
        assert.strictEqual(run1.status, 'COMPLETED');
        assert.ok(run1.summary.notifications_created >= 2);

        // Repeat + concurrent worker runs create 0 duplicate notifications
        const [r2, r3] = await Promise.all([
            fetch(`${API}/notifications/worker/run`, { method: 'POST', headers: mutHeaders(ops1) }).then(r => r.json()),
            fetch(`${API}/notifications/worker/run`, { method: 'POST', headers: mutHeaders(orgA) }).then(r => r.json())
        ]);
        assert.strictEqual(r2.summary.notifications_created + r3.summary.notifications_created, 0);

        const adminInbox = await (await fetch(`${API}/notifications`, { headers: getHeaders(orgA) })).json();
        assert.ok(adminInbox.length >= 1);
        const safetyNotif = adminInbox.find(n => n.category === 'SAFETY_RESTRICTION');
        assert.ok(safetyNotif);

        // 2. Acknowledge marks acknowledged WITHOUT clearing asset safety_clearance_required
        const ackRes = await fetch(`${API}/notifications/${safetyNotif.id}/acknowledge`, { method: 'POST', headers: mutHeaders(orgA) });
        assert.strictEqual(ackRes.status, 200);
        const ackData = await ackRes.json();
        assert.ok(ackData.acknowledged_at);
        const assetCheck = await db.get('SELECT safety_clearance_required FROM assets WHERE id = ?', [unsafeAsset.id]);
        assert.strictEqual(Number(assetCheck.safety_clearance_required), 1);

        // 3. Cross-org & cross-user isolation (404)
        assert.strictEqual((await fetch(`${API}/notifications/${safetyNotif.id}/acknowledge`, { method: 'POST', headers: mutHeaders(orgB) })).status, 404);
        assert.strictEqual((await fetch(`${API}/notifications/${safetyNotif.id}/read`, { method: 'POST', headers: mutHeaders(fw1) })).status, 404);

        // 4. Preferences (Field Worker cannot run worker or configure rules -> 403)
        assert.strictEqual((await fetch(`${API}/notifications/worker/run`, { method: 'POST', headers: mutHeaders(fw1) })).status, 403);
        assert.strictEqual((await fetch(`${API}/notifications/rules`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ event_type: 'SAFETY_RESTRICTION', target_role: 'ADMIN' })
        })).status, 403);

        // Allowlisted automation rule validation (invalid event -> 400; valid Admin rule -> 200)
        assert.strictEqual((await fetch(`${API}/notifications/rules`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ event_type: 'EVAL_ARBITRARY_CODE', target_role: 'ADMIN' })
        })).status, 400);
        assert.strictEqual((await fetch(`${API}/notifications/rules`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ event_type: 'SAFETY_RESTRICTION', target_role: 'ADMIN', severity: 'HIGH' })
        })).status, 200);

        // 5. Scheduled reports: EMAIL truthfully NOT_CONFIGURED; IN_APP NOT_SCHEDULED
        const srEmail = await (await fetch(`${API}/notifications/scheduled-reports`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ name: 'Daily Assets', report_type: 'ASSETS', cadence: 'DAILY', delivery_channel: 'EMAIL' })
        })).json();
        assert.strictEqual(srEmail.delivery_status, 'NOT_CONFIGURED');
        const srInApp = await (await fetch(`${API}/notifications/scheduled-reports`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ name: 'Weekly Audit', report_type: 'AUDIT', cadence: 'WEEKLY', delivery_channel: 'IN_APP' })
        })).json();
        assert.strictEqual(srInApp.delivery_status, 'NOT_SCHEDULED');
        assert.strictEqual((await fetch(`${API}/notifications/scheduled-reports`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({ name: 'Nope', report_type: 'ASSETS', cadence: 'DAILY' })
        })).status, 403);

        // 6. Final Quality Review: Notification preference enforcement (mandatory bypasses min_severity)
        const notificationService = require('../server/services/notification.service');
        assert.strictEqual((await fetch(`${API}/notifications/preferences`, {
            method: 'PUT', headers: mutHeaders(fw1),
            body: JSON.stringify({ min_severity: 'HIGH', timezone: 'UTC' })
        })).status, 200);
        const lowSuppressed = await notificationService.createNotification({
            organization_id: orgA.user.organization_id, recipient_user_id: fw1.user.id,
            category: 'INFO', severity: 'LOW', title: 'Low', message: 'Low note', dedup_key: 'fw-low-1', is_mandatory: false
        });
        assert.strictEqual(lowSuppressed.created, false);
        assert.strictEqual(lowSuppressed.reason, 'BELOW_MIN_SEVERITY');
        const mandDelivered = await notificationService.createNotification({
            organization_id: orgA.user.organization_id, recipient_user_id: fw1.user.id,
            category: 'SAFETY_RESTRICTION', severity: 'LOW', title: 'Mandatory', message: 'Must deliver', dedup_key: 'fw-mand-1', is_mandatory: true
        });
        assert.strictEqual(mandDelivered.created, true);

        // 7. Real CSV export formula-injection neutralization via /api/v1/reports/asset-register?format=csv
        await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: "=CMD|' /C calc'!A0", asset_type_id: cat.id, zone_id: zone1.id, tag_id: 'CSV-901' })
        });
        const csvRes = await fetch(`${API}/reports/asset-register?format=csv`, { headers: getHeaders(orgA) });
        assert.strictEqual(csvRes.status, 200);
        const csvBody = await csvRes.text();
        assert.ok(csvBody.includes("'=CMD"), `Expected neutralized formula in CSV, got: ${csvBody}`);
        assert.strictEqual((await fetch(`${API}/reports/asset-register?format=csv`, { headers: getHeaders(fw1) })).status, 403);

        console.log('ALL PHASE 9 NOTIFICATIONS, AUTOMATION & SCHEDULED REPORTS TESTS PASSED!');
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
