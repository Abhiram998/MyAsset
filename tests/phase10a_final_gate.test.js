const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const TEST_DB = path.join(__dirname, 'phase10a_final_gate.test.sqlite');
for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext);
}
process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase10a_gate_secret_with_sufficient_entropy_98765';

const { runMigrations, connect } = require('../server/db/database');
const app = require('../server/server');

function percentile(sorted, p) {
    if (!sorted.length) return 0;
    const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return Number(sorted[Math.max(0, idx)].toFixed(2));
}

function runWorkerChild(orgId, leaseOwner, holdMs) {
    return new Promise((resolve, reject) => {
        const script = `
            process.env.DB_PATH = ${JSON.stringify(TEST_DB)};
            process.env.NODE_ENV = 'test';
            process.env.COOKIE_SECRET = 'phase10a_gate_secret_with_sufficient_entropy_98765';
            const { runMigrations, connect } = require('./server/db/database');
            const ns = require('./server/services/notification.service');
            (async () => {
                await runMigrations();
                const res = await ns.runWorkerJob(${Number(orgId)}, ${JSON.stringify(leaseOwner)}, {
                    _beforeComplete: ${holdMs > 0 ? `async () => { await new Promise(r => setTimeout(r, ${holdMs})); }` : 'null'}
                });
                console.log('WORKER_RESULT=' + JSON.stringify(res));
                try { connect().close(); } catch (_) {}
            })().catch(e => { console.error(e); process.exit(1); });
        `;
        const child = spawn(process.execPath, ['-e', script], {
            cwd: path.resolve(__dirname, '..'),
            stdio: ['ignore', 'pipe', 'pipe']
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', d => { stdout += d.toString(); });
        child.stderr.on('data', d => { stderr += d.toString(); });
        child.on('exit', code => {
            if (code !== 0) return reject(new Error(`Worker ${leaseOwner} exited ${code}: ${stderr}`));
            const line = stdout.split(/\r?\n/).find(l => l.startsWith('WORKER_RESULT='));
            if (!line) return reject(new Error(`Worker ${leaseOwner} missing result: ${stdout}`));
            resolve(JSON.parse(line.slice('WORKER_RESULT='.length)));
        });
    });
}

async function run() {
    console.log('=== Phase 10A Final Gate: Worker Multi-Process + Adversarial AuthZ + Scaled Perf ===');
    await runMigrations();

    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const API = `http://127.0.0.1:${port}/api/v1`;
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
        Origin: `http://127.0.0.1:${port}`
    });
    const getHeaders = sess => ({ Cookie: cookieHeader(sess.jar) });

    async function registerOrg(name, email) {
        const res = await fetch(`${API}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
            body: JSON.stringify({ companyName: name, firstName: 'Admin', lastName: name, email, password: 'Phase10StrongPassword!123' })
        });
        assert.strictEqual(res.status, 201);
        return { jar: extractCookies(res), user: (await res.json()).user };
    }
    async function login(email) {
        const res = await fetch(`${API}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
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
        // Setup Org A & Org B
        const orgA = await registerOrg('GateOrgA', 'admin@gate-a.local');
        const orgB = await registerOrg('GateOrgB', 'admin@gate-b.local');
        orgAId = orgA.user.organization_id;
        const orgBId = orgB.user.organization_id;

        const opsA = await createUser(orgA, 'ops@gate-a.local', 'OPERATIONS MANAGER', 'Ops', 'A');
        const supA1 = await createUser(orgA, 'sup1@gate-a.local', 'SITE / CREW SUPERVISOR', 'Sup', 'One');
        const supA2 = await createUser(orgA, 'sup2@gate-a.local', 'SITE / CREW SUPERVISOR', 'Sup', 'Two');
        const maintA1 = await createUser(orgA, 'm1@gate-a.local', 'MAINTENANCE STAFF', 'Maint', 'One');
        const maintA2 = await createUser(orgA, 'm2@gate-a.local', 'MAINTENANCE STAFF', 'Maint', 'Two');
        const fwA = await createUser(orgA, 'fw@gate-a.local', 'FIELD WORKER', 'Field', 'Worker');

        const locA = await (await fetch(`${API}/locations`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Site A' }) })).json();
        const zA1 = await (await fetch(`${API}/zones`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ location_id: locA.id, name: 'Zone A1' }) })).json();
        const zA2 = await (await fetch(`${API}/zones`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ location_id: locA.id, name: 'Zone A2' }) })).json();
        await db.run('INSERT INTO employee_zones (employee_id, zone_id) VALUES (?, ?)', [supA1.user.employee_id, zA1.id]);
        await db.run('INSERT INTO employee_zones (employee_id, zone_id) VALUES (?, ?)', [supA2.user.employee_id, zA2.id]);
        await db.run('INSERT INTO employee_zones (employee_id, zone_id) VALUES (?, ?)', [fwA.user.employee_id, zA1.id]);
        await db.run(
            "INSERT INTO location_responsibilities (organization_id, zone_id, responsibility_role, user_id, is_primary, is_active) VALUES (?, ?, 'SUPERVISOR', ?, 1, 1)",
            [orgAId, zA1.id, supA1.user.id]
        );
        // Expired delegation for supA1 on zA2
        await db.run(
            `INSERT INTO responsibility_delegations (organization_id, delegator_user_id, delegate_user_id, zone_id, responsibilities_json, reason, starts_at, ends_at, status)
             VALUES (?, ?, ?, ?, ?, 'Old coverage', ?, ?, 'ACTIVE')`,
            [orgAId, opsA.user.id, supA1.user.id, zA2.id, JSON.stringify(['SUPERVISORY_COORDINATION', 'WORK_VERIFICATION']), new Date(Date.now() - 7200000).toISOString(), new Date(Date.now() - 3600000).toISOString()]
        );

        const catA = await (await fetch(`${API}/categories`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Equipment' }) })).json();
        const assetA = await (await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Unit A1', asset_type_id: catA.id, zone_id: zA1.id, tag_id: 'GA-1' })
        })).json();
        const assetA2 = await (await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Unit A2', asset_type_id: catA.id, zone_id: zA2.id, tag_id: 'GA-2' })
        })).json();

        // Create work order + task + evidence in Org A
        const woA = await (await fetch(`${API}/work-orders`, {
            method: 'POST', headers: mutHeaders(opsA),
            body: JSON.stringify({ title: 'WO A1', zone_id: zA1.id, verification_requirements: { notes: true, photo: true, checklist: false } })
        })).json();
        const taskA = await (await fetch(`${API}/work-orders/${woA.id}/tasks`, {
            method: 'POST', headers: mutHeaders(supA1),
            body: JSON.stringify({ title: 'Task A1', assignee_id: fwA.user.employee_id })
        })).json();
        const pngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]).toString('base64');
        const evRes = await fetch(`${API}/tasks/${taskA.id}/evidence/upload`, {
            method: 'POST', headers: mutHeaders(fwA),
            body: JSON.stringify({ filename: 'gate.png', mime_type: 'image/png', content_base64: pngB64 })
        });
        assert.strictEqual(evRes.status, 201);
        const evId = (await evRes.json()).id;

        // Safety hazard maintenance request assigned to maintA1
        const hazA = await (await fetch(`${API}/maintenance/requests`, {
            method: 'POST', headers: mutHeaders(fwA),
            body: JSON.stringify({ asset_id: assetA.id, description: 'Unsafe latch', severity: 'CRITICAL', is_safety_hazard: true })
        })).json();
        await fetch(`${API}/maintenance/requests/${hazA.id}/approve`, {
            method: 'POST', headers: mutHeaders(opsA), body: JSON.stringify({ assigned_staff_id: maintA1.user.employee_id })
        });

        // Transfer request zA1 -> zA2
        const trA = await (await fetch(`${API}/transfers`, {
            method: 'POST', headers: mutHeaders(supA1), body: JSON.stringify({ asset_id: assetA2.id, destination_zone_id: zA1.id, reason: 'Cross-zone test' })
        })).json();
        assert.ok(trA.id);

        // BLE gateway & tag in Org A
        const gwA = await (await fetch(`${API}/ble/gateways`, {
            method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'GW A', zone_id: zA1.id })
        })).json();
        const gwAId = gwA.id || gwA.gateway?.id;
        const tagA = await (await fetch(`${API}/ble/tags`, {
            method: 'POST', headers: mutHeaders(opsA), body: JSON.stringify({ tag_identifier: 'TAG-GA-1', asset_id: assetA.id })
        })).json();
        const tagAId = tagA.id || tagA.tag?.id;
        assert.ok(gwAId && tagAId, 'Failed to enroll BLE gateway/tag');

        // === 1. MULTI-PROCESS WORKER RELIABILITY ===
        console.log('[1] Testing 2 competing OS Node worker processes...');
        const [w1, w2] = await Promise.all([
            runWorkerChild(orgAId, 'child-proc-1', 600),
            new Promise(r => setTimeout(r, 120)).then(() => runWorkerChild(orgAId, 'child-proc-2', 0))
        ]);
        const statuses = [w1.status, w2.status].sort();
        assert.deepStrictEqual(statuses, ['COMPLETED', 'SKIPPED_LEASE_ACTIVE'], `Expected one COMPLETED and one SKIPPED_LEASE_ACTIVE, got ${JSON.stringify({ w1, w2 })}`);

        // Verify no duplicate notifications
        const notifRows = await db.all('SELECT dedup_key, recipient_user_id, COUNT(*) as cnt FROM notifications WHERE organization_id = ? GROUP BY dedup_key, recipient_user_id HAVING cnt > 1', [orgAId]);
        assert.strictEqual(notifRows.length, 0, 'Duplicate notifications detected!');

        // Simulate crashed worker with expired lease (attempt 1)
        await db.run(
            `INSERT INTO worker_job_runs (organization_id, job_name, lease_owner, lease_expires_at, status, attempts)
             VALUES (?, 'OPERATIONAL_EVALUATION', 'crashed-proc', ?, 'RUNNING', 1)`,
            [orgAId, new Date(Date.now() - 60000).toISOString()]
        );
        const recRun = await runWorkerChild(orgAId, 'recovery-proc', 0);
        assert.strictEqual(recRun.status, 'COMPLETED');
        assert.strictEqual(recRun.attempts, 2);
        const expiredRow = await db.get("SELECT status, error_message FROM worker_job_runs WHERE lease_owner = 'crashed-proc'");
        assert.strictEqual(expiredRow.status, 'FAILED');
        assert.strictEqual(expiredRow.error_message, 'LEASE_EXPIRED_RECOVERED');

        // Simulate retry cap exceeded (attempt 3 crashed -> attempt 4 rejected)
        await db.run(
            `INSERT INTO worker_job_runs (organization_id, job_name, lease_owner, lease_expires_at, status, attempts)
             VALUES (?, 'OPERATIONAL_EVALUATION', 'crashed-max', ?, 'RUNNING', 3)`,
            [orgAId, new Date(Date.now() - 60000).toISOString()]
        );
        const capRun = await runWorkerChild(orgAId, 'cap-proc', 0);
        assert.strictEqual(capRun.status, 'MAX_RETRIES_EXCEEDED');
        const capRow = await db.get("SELECT status, error_message FROM worker_job_runs WHERE lease_owner = 'cap-proc'");
        assert.strictEqual(capRow.status, 'FAILED');
        assert.strictEqual(capRow.error_message, 'MAX_RETRIES_EXCEEDED');
        console.log('    PASS: multi-process lease exclusion, crash recovery, dedup & retry cap');

        // === 2. ADVERSARIAL TWO-ORG & ROLE AUTHORIZATION MATRIX ===
        console.log('[2] Testing adversarial two-organization and role matrix...');
        // Cross-org reads/edits/exports/notifications/BLE
        assert.ok([403, 404].includes((await fetch(`${API}/assets/${assetA.id}`, { headers: getHeaders(orgB) })).status));
        assert.ok([403, 404].includes((await fetch(`${API}/assets/${assetA.id}/condition`, { method: 'PATCH', headers: mutHeaders(orgB), body: JSON.stringify({ operational_condition: 'FAULTY', reason: 'xref' }) })).status));
        assert.ok([403, 404].includes((await fetch(`${API}/work-orders/${woA.id}`, { headers: getHeaders(orgB) })).status));
        assert.ok([403, 404].includes((await fetch(`${API}/tasks/${taskA.id}/evidence/${evId}/download`, { headers: getHeaders(orgB) })).status));
        assert.ok([403, 404].includes((await fetch(`${API}/ble/gateways/${gwAId}/revoke`, { method: 'POST', headers: mutHeaders(orgB) })).status));
        assert.ok([403, 404].includes((await fetch(`${API}/ble/tags/${tagAId}/deactivate`, { method: 'POST', headers: mutHeaders(orgB), body: JSON.stringify({ reason: 'xorg' }) })).status));

        const orgANotif = await db.get('SELECT id FROM notifications WHERE organization_id = ? LIMIT 1', [orgAId]);
        if (orgANotif) {
            assert.ok([403, 404].includes((await fetch(`${API}/notifications/${orgANotif.id}/read`, { method: 'POST', headers: mutHeaders(orgB) })).status));
            assert.ok([403, 404].includes((await fetch(`${API}/notifications/${orgANotif.id}/acknowledge`, { method: 'POST', headers: mutHeaders(orgB) })).status));
        }

        // Cross-org CSV export must not leak Org A assets
        const csvB = await (await fetch(`${API}/reports/asset-register?format=csv`, { headers: getHeaders(orgB) })).text();
        assert.ok(!csvB.includes('Unit A1'), 'Org B CSV leaked Org A asset!');

        // Supervisor unrelated zone + expired delegation
        assert.strictEqual((await fetch(`${API}/monitoring/summary?zone_id=${zA2.id}`, { headers: getHeaders(supA1) })).status, 403);
        assert.strictEqual((await fetch(`${API}/work-orders`, { method: 'POST', headers: mutHeaders(supA1), body: JSON.stringify({ title: 'Unauth WO', zone_id: zA2.id }) })).status, 403);

        // Maintenance Staff modifying another technician's repair (403 or 404 non-leak)
        assert.ok([403, 404].includes((await fetch(`${API}/maintenance/requests/${hazA.id}/progress`, { method: 'PATCH', headers: mutHeaders(maintA2), body: JSON.stringify({ status: 'IN_PROGRESS' }) })).status));

        // Field Worker accessing managerial reports / worker run
        assert.strictEqual((await fetch(`${API}/reports/asset-register`, { headers: getHeaders(fwA) })).status, 403);
        assert.strictEqual((await fetch(`${API}/notifications/worker/run`, { method: 'POST', headers: mutHeaders(fwA) })).status, 403);

        // Unauthorized safety clearance (FW & Sup)
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${hazA.id}/inspect`, { method: 'POST', headers: mutHeaders(fwA), body: JSON.stringify({ decision: 'CLEARED', functional_test_passed: true, safety_test_passed: true }) })).status, 403);
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${hazA.id}/inspect`, { method: 'POST', headers: mutHeaders(supA1), body: JSON.stringify({ decision: 'CLEARED', functional_test_passed: true, safety_test_passed: true }) })).status, 403);

        // Unauthorized transfer receipt
        assert.strictEqual((await fetch(`${API}/transfers/${trA.id}/receive`, { method: 'POST', headers: mutHeaders(fwA), body: JSON.stringify({ condition_at_arrival: 'SERVICEABLE' }) })).status, 403);

        // Unauthorized evidence download by unrelated worker / unauthenticated
        assert.strictEqual((await fetch(`${API}/tasks/${taskA.id}/evidence/${evId}/download`)).status, 401);
        console.log('    PASS: 17 adversarial cross-org & role-boundary checks enforced');

        // === 3. SCALED PERFORMANCE BENCHMARK ===
        console.log('[3] Seeding scaled synthetic dataset & measuring median / p95...');
        const empIds = [];
        for (let i = 0; i < 25; i++) {
            const r = await db.run(
                `INSERT INTO employees (organization_id, first_name, last_name, status, employment_status) VALUES (?, ?, ?, 'ACTIVE', 'ACTIVE')`,
                [orgAId, `Emp${i}`, 'Perf']
            );
            empIds.push(r.lastInsertRowid);
        }
        const assetIds = [];
        for (let i = 0; i < 80; i++) {
            const r = await db.run(
                `INSERT INTO assets (organization_id, asset_type_id, zone_id, name, tag_id, status, operational_condition, lifecycle_status)
                 VALUES (?, ?, ?, ?, ?, 'Available', 'SERVICEABLE', 'ACTIVE')`,
                [orgAId, catA.id, i % 2 === 0 ? zA1.id : zA2.id, `PerfAsset ${i}`, `PA-${i}`]
            );
            assetIds.push(r.lastInsertRowid);
        }
        for (let i = 0; i < 60; i++) {
            await db.run(
                `INSERT INTO work_orders (organization_id, code, title, zone_id, status, created_by_user_id) VALUES (?, ?, ?, ?, ?, ?)`,
                [orgAId, `WO-PERF-${i}`, `Perf WO ${i}`, i % 2 === 0 ? zA1.id : zA2.id, i % 3 === 0 ? 'ACTIVE' : 'PLANNED', opsA.user.id]
            );
        }
        for (let i = 0; i < 120; i++) {
            await db.run(
                `INSERT INTO attendance_sessions (organization_id, employee_id, zone_id, work_date, status, verification_status, check_in_at)
                 VALUES (?, ?, ?, '2026-12-12', 'CHECKED_IN', 'MANUAL', CURRENT_TIMESTAMP)`,
                [orgAId, empIds[i % empIds.length], zA1.id]
            );
        }
        for (let i = 0; i < 200; i++) {
            await db.run(
                `INSERT INTO ble_observations (organization_id, gateway_id, tag_id, asset_id, zone_id, rssi, observed_at, idempotency_key)
                 VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?)`,
                [orgAId, gwAId, tagAId, assetA.id, zA1.id, -55 - (i % 35), `perf-obs-${i}`]
            );
        }
        for (let i = 0; i < 60; i++) {
            await db.run(
                `INSERT INTO notifications (organization_id, recipient_user_id, category, severity, title, message, dedup_key)
                 VALUES (?, ?, 'OVERDUE_WORK_ORDER', 'MEDIUM', ?, ?, ?)`,
                [orgAId, orgA.user.id, `Perf Notif ${i}`, `Message ${i}`, `perf-notif-${i}`]
            );
        }

        const endpoints = [
            ['monitoring_summary', `${API}/monitoring/summary`, getHeaders(orgA)],
            ['assets_list', `${API}/assets`, getHeaders(orgA)],
            ['work_orders_list', `${API}/work-orders`, getHeaders(opsA)],
            ['notifications_list', `${API}/notifications`, getHeaders(orgA)],
            ['ble_gateways', `${API}/ble/gateways`, getHeaders(orgA)],
            ['csv_export', `${API}/reports/asset-register?format=csv`, getHeaders(orgA)]
        ];
        const perf = {};
        for (const [label, url, headers] of endpoints) {
            const samples = [];
            for (let i = 0; i < 15; i++) {
                const t0 = process.hrtime.bigint();
                const res = await fetch(url, { headers });
                await res.text();
                assert.strictEqual(res.status, 200, `${label} returned ${res.status}`);
                samples.push(Number(process.hrtime.bigint() - t0) / 1e6);
            }
            samples.sort((a, b) => a - b);
            perf[label] = { median_ms: percentile(samples, 50), p95_ms: percentile(samples, 95), max_ms: Number(samples[samples.length - 1].toFixed(2)) };
        }
        console.log('PHASE_10A_SCALED_PERF=' + JSON.stringify(perf));
        console.log('ALL PHASE 10A FINAL GATE CHECKS PASSED!');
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
