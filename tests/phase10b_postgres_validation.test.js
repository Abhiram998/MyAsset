/**
 * MyAsset V2.0 — Phase 10B PostgreSQL 16 Runtime Validation Suite
 *
 * Loads credentials strictly from .env.test.local (or POSTGRES_URL) without logging secrets.
 * Verifies target is strictly 127.0.0.1:5433/myasset_v2_test as myasset_test.
 * Exercises: migrations 001-010, least-privilege flags, API workflows, two-org AuthZ,
 * concurrent checkout & verification, multi-process worker lease (pg_advisory_xact_lock),
 * and representative PostgreSQL query timings.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const dotenv = require('dotenv');

const ENV_TEST_LOCAL = path.resolve(__dirname, '../.env.test.local');
if (!process.env.POSTGRES_URL && fs.existsSync(ENV_TEST_LOCAL)) {
    const parsed = dotenv.parse(fs.readFileSync(ENV_TEST_LOCAL, 'utf8'));
    if (parsed.POSTGRES_URL) process.env.POSTGRES_URL = parsed.POSTGRES_URL;
}

const PG_URL = process.env.POSTGRES_URL;
if (!PG_URL) {
    console.log('SKIP: POSTGRES_URL not set and .env.test.local not found (Phase 10B PG test requires local PG 16).');
    process.exit(0);
}

// Fail-closed safety guard: refuse to run against anything except local isolated test DB
const parsedUrl = new URL(PG_URL);
if (
    parsedUrl.hostname !== '127.0.0.1' ||
    String(parsedUrl.port || '5432') !== '5433' ||
    parsedUrl.pathname !== '/myasset_v2_test' ||
    parsedUrl.username !== 'myasset_test'
) {
    console.error('ABORT: Refusing to run Phase 10B PG validation against unexpected target:', {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port,
        database: parsedUrl.pathname,
        user: parsedUrl.username
    });
    process.exit(2);
}

process.env.DB_CLIENT = 'postgres';
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase10b_pg_test_secret_with_sufficient_entropy_12345';

const { Pool } = require('pg');
const { runPgMigrations, buildPgSslConfig } = require('../server/db/postgres');
const { connect } = require('../server/db/database');
const app = require('../server/server');

function percentile(sorted, p) {
    if (!sorted.length) return 0;
    const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return Number(sorted[Math.max(0, idx)].toFixed(2));
}

function runWorkerChildPg(orgId, leaseOwner, holdMs) {
    return new Promise((resolve, reject) => {
        const script = `
            const fs = require('fs');
            const dotenv = require('dotenv');
            const parsed = dotenv.parse(fs.readFileSync('.env.test.local', 'utf8'));
            process.env.POSTGRES_URL = parsed.POSTGRES_URL;
            process.env.DB_CLIENT = 'postgres';
            process.env.NODE_ENV = 'test';
            process.env.COOKIE_SECRET = 'phase10b_pg_test_secret_with_sufficient_entropy_12345';
            const ns = require('./server/services/notification.service');
            (async () => {
                const res = await ns.runWorkerJob(${Number(orgId)}, ${JSON.stringify(leaseOwner)}, {
                    _beforeComplete: ${holdMs > 0 ? `async () => { await new Promise(r => setTimeout(r, ${holdMs})); }` : 'null'}
                });
                console.log('WORKER_RESULT=' + JSON.stringify(res));
                process.exit(0);
            })().catch(e => { console.error(e.message); process.exit(1); });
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
            if (code !== 0) return reject(new Error(`PG Worker ${leaseOwner} exited ${code}: ${stderr}`));
            const line = stdout.split(/\r?\n/).find(l => l.startsWith('WORKER_RESULT='));
            if (!line) return reject(new Error(`PG Worker ${leaseOwner} missing result: ${stdout}`));
            resolve(JSON.parse(line.slice('WORKER_RESULT='.length)));
        });
    });
}

async function run() {
    console.log('=== Phase 10B PostgreSQL 16 Runtime Validation ===');
    const pool = new Pool({ connectionString: PG_URL, ssl: buildPgSslConfig(PG_URL) });
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const API = `http://127.0.0.1:${port}/api/v1`;
    const db = connect();

    function extractCookies(res) {
        const list = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
        const jar = {};
        for (const c of list) {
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

    try {
        // 1. Identity, Role Privileges & Local-only verification
        const id = (await pool.query("SELECT current_database() AS db, current_user AS usr, inet_server_addr()::text AS addr, inet_server_port() AS port, version() AS ver")).rows[0];
        const flags = (await pool.query("SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls FROM pg_roles WHERE rolname = current_user")).rows[0];
        const settings = (await pool.query("SELECT current_setting('listen_addresses') AS listen, current_setting('port') AS port, current_setting('password_encryption') AS enc")).rows[0];
        console.log('PG_IDENTITY=' + JSON.stringify(id));
        console.log('PG_ROLE_FLAGS=' + JSON.stringify(flags));
        console.log('PG_SETTINGS=' + JSON.stringify(settings));
        assert.strictEqual(id.db, 'myasset_v2_test');
        assert.strictEqual(id.usr, 'myasset_test');
        assert.strictEqual(flags.rolsuper, false);
        assert.strictEqual(flags.rolcreatedb, false);
        assert.strictEqual(flags.rolcreaterole, false);
        assert.strictEqual(flags.rolreplication, false);
        assert.strictEqual(flags.rolbypassrls, false);
        assert.strictEqual(settings.listen, '127.0.0.1');
        assert.strictEqual(settings.port, '5433');
        assert.strictEqual(settings.enc, 'scram-sha-256');

        // 2. Run PostgreSQL Migrations 001-010
        const beforeCount = (await pool.query("SELECT COUNT(*)::int AS cnt FROM information_schema.tables WHERE table_schema = 'public'")).rows[0].cnt;
        console.log('PUBLIC_TABLES_BEFORE=' + beforeCount);
        await runPgMigrations();
        const afterTables = (await pool.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name")).rows.map(r => r.table_name);
        console.log(`PUBLIC_TABLES_AFTER=${afterTables.length}`);
        const migs = (await pool.query('SELECT name FROM migrations ORDER BY name')).rows.map(r => r.name);
        console.log(`APPLIED_PG_MIGRATIONS=${migs.length}: ${migs.join(', ')}`);
        assert.strictEqual(migs.length, 10, `Expected 10 PG migrations, got ${migs.length}`);

        const expectedTables = [
            'organizations', 'roles', 'users', 'employees', 'locations', 'zones',
            'asset_types', 'assets', 'asset_reservations', 'assignments',
            'teams', 'work_schedules', 'attendance_sessions', 'attendance_events',
            'work_orders', 'tasks', 'task_submissions', 'task_evidence',
            'maintenance_requests', 'maintenance_inspections', 'asset_transfers',
            'ble_gateways', 'ble_tags', 'ble_observations', 'ble_monitoring_exceptions',
            'notifications', 'notification_preferences', 'automation_rules',
            'worker_job_runs', 'scheduled_reports', 'audit_logs'
        ];
        for (const t of expectedTables) {
            assert.ok(afterTables.includes(t), `Missing PostgreSQL table: ${t}`);
        }
        const roleCount = (await pool.query('SELECT COUNT(*)::int AS cnt FROM roles')).rows[0].cnt;
        assert.strictEqual(roleCount, 5);
        console.log('PASS: Migrations 001-010, all core tables & 5 system roles verified');

        // Unique suffix so repeated runs on preserved DB don't collide
        const tag = Date.now().toString(36);
        async function registerOrg(name, email) {
            const res = await fetch(`${API}/auth/register`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
                body: JSON.stringify({ companyName: `${name}_${tag}`, firstName: 'Admin', lastName: name, email, password: 'Phase10BStrongPassword!123' })
            });
            assert.strictEqual(res.status, 201, `register ${email} failed: ${res.status} ${await res.clone().text()}`);
            return { jar: extractCookies(res), user: (await res.json()).user };
        }
        async function login(email) {
            const res = await fetch(`${API}/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
                body: JSON.stringify({ email, password: 'Phase10BStrongPassword!123' })
            });
            assert.strictEqual(res.status, 200);
            return { jar: extractCookies(res), user: (await res.json()).user };
        }
        async function createUser(adminSess, email, roleName, firstName, lastName) {
            const res = await fetch(`${API}/users`, {
                method: 'POST', headers: mutHeaders(adminSess),
                body: JSON.stringify({ first_name: firstName, last_name: lastName, email, role_name: roleName, password: 'Phase10BStrongPassword!123' })
            });
            assert.strictEqual(res.status, 201, `createUser ${email} failed: ${res.status} ${await res.clone().text()}`);
            return login(email);
        }

        // 3. Full API Integration on PostgreSQL
        const orgA = await registerOrg('PgOrgA', `pg_admin_a_${tag}@test.local`);
        const orgB = await registerOrg('PgOrgB', `pg_admin_b_${tag}@test.local`);
        const orgAId = orgA.user.organization_id;

        const ops = await createUser(orgA, `pg_ops_${tag}@test.local`, 'OPERATIONS MANAGER', 'Ops', 'Lead');
        const sup = await createUser(orgA, `pg_sup_${tag}@test.local`, 'SITE / CREW SUPERVISOR', 'Site', 'Sup');
        const m1 = await createUser(orgA, `pg_m1_${tag}@test.local`, 'MAINTENANCE STAFF', 'Tech', 'One');
        const m2 = await createUser(orgA, `pg_m2_${tag}@test.local`, 'MAINTENANCE STAFF', 'Tech', 'Two');
        const fw = await createUser(orgA, `pg_fw_${tag}@test.local`, 'FIELD WORKER', 'Field', 'Worker');

        const loc = await (await fetch(`${API}/locations`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: `PG Campus ${tag}` }) })).json();
        const z1 = await (await fetch(`${API}/zones`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ location_id: loc.id, name: `Alpha ${tag}` }) })).json();
        const z2 = await (await fetch(`${API}/zones`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ location_id: loc.id, name: `Beta ${tag}` }) })).json();
        await db.run('INSERT INTO employee_zones (employee_id, zone_id) VALUES (?, ?)', [sup.user.employee_id, z1.id]);
        await db.run('INSERT INTO employee_zones (employee_id, zone_id) VALUES (?, ?)', [fw.user.employee_id, z1.id]);
        await db.run(
            "INSERT INTO location_responsibilities (organization_id, zone_id, responsibility_role, user_id, is_primary, is_active) VALUES (?, ?, 'SUPERVISOR', ?, TRUE, TRUE)",
            [orgAId, z1.id, sup.user.id]
        );

        // Attendance check-in
        const ci = await fetch(`${API}/attendance/events`, {
            method: 'POST', headers: mutHeaders(fw),
            body: JSON.stringify({ event_type: 'CHECK_IN', zone_id: z1.id, notes: 'PG shift start' })
        });
        assert.ok([200, 201].includes(ci.status), `attendance check-in failed: ${ci.status} ${await ci.text()}`);

        // Asset + QR + concurrent checkout race
        const cat = await (await fetch(`${API}/categories`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: `PG Gear ${tag}` }) })).json();
        const asset = await (await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: `PG Lift ${tag}`, asset_type_id: cat.id, zone_id: z1.id, tag_id: `PG-${tag}` })
        })).json();
        assert.strictEqual((await fetch(`${API}/assets/${asset.id}/qr`, { headers: getHeaders(orgA) })).status, 200);

        const [co1, co2] = await Promise.all([
            fetch(`${API}/assignments/checkout`, { method: 'POST', headers: mutHeaders(sup), body: JSON.stringify({ asset_id: asset.id, employee_id: fw.user.employee_id }) }),
            fetch(`${API}/assignments/checkout`, { method: 'POST', headers: mutHeaders(ops), body: JSON.stringify({ asset_id: asset.id, employee_id: fw.user.employee_id }) })
        ]);
        const coStatuses = [co1.status, co2.status].sort((a, b) => a - b);
        assert.strictEqual(coStatuses[0], 201, `Expected one checkout 201, got ${coStatuses}`);
        assert.ok([400, 409].includes(coStatuses[1]), `Expected conflicting checkout rejected, got ${coStatuses}`);
        const coBody = co1.status === 201 ? await co1.json() : await co2.json();

        // Work order -> task -> evidence -> submit -> self-verify blocked -> verify
        const wo = await (await fetch(`${API}/work-orders`, {
            method: 'POST', headers: mutHeaders(ops),
            body: JSON.stringify({ title: `PG WO ${tag}`, zone_id: z1.id, verification_requirements: { notes: true, photo: true, checklist: false } })
        })).json();
        const task = await (await fetch(`${API}/work-orders/${wo.id}/tasks`, {
            method: 'POST', headers: mutHeaders(sup),
            body: JSON.stringify({ title: 'PG Task', assignee_id: fw.user.employee_id })
        })).json();
        const pngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]).toString('base64');
        assert.strictEqual((await fetch(`${API}/tasks/${task.id}/evidence/upload`, {
            method: 'POST', headers: mutHeaders(fw),
            body: JSON.stringify({ filename: 'pg.png', mime_type: 'image/png', content_base64: pngB64 })
        })).status, 201);
        await fetch(`${API}/tasks/${task.id}/status`, {
            method: 'PATCH', headers: mutHeaders(fw), body: JSON.stringify({ status: 'IN_PROGRESS' })
        });
        assert.strictEqual((await fetch(`${API}/tasks/${task.id}/submit`, {
            method: 'POST', headers: mutHeaders(fw), body: JSON.stringify({ completion_notes: 'PG submit' })
        })).status, 201);
        assert.strictEqual((await fetch(`${API}/tasks/${task.id}/verify`, {
            method: 'POST', headers: mutHeaders(fw), body: JSON.stringify({ decision: 'VERIFIED', notes: 'Self' })
        })).status, 403);
        const [v1, v2] = await Promise.all([
            fetch(`${API}/tasks/${task.id}/verify`, { method: 'POST', headers: mutHeaders(sup), body: JSON.stringify({ decision: 'VERIFIED', notes: 'V1' }) }),
            fetch(`${API}/tasks/${task.id}/verify`, { method: 'POST', headers: mutHeaders(ops), body: JSON.stringify({ decision: 'VERIFIED', notes: 'V2' }) })
        ]);
        assert.ok([v1.status, v2.status].includes(200), `Expected one verification 200, got ${v1.status}, ${v2.status}`);
        assert.ok([400, 409].includes(Math.max(v1.status, v2.status)), `Expected concurrent verification conflict, got ${v1.status}, ${v2.status}`);

        // Safety hazard -> lock -> bypass blocked -> return while locked -> repair -> self-clear blocked -> independent clear
        const hazRes = await fetch(`${API}/maintenance/requests`, {
            method: 'POST', headers: mutHeaders(fw),
            body: JSON.stringify({ asset_id: asset.id, description: 'PG Hydraulic tear', severity: 'CRITICAL', is_safety_hazard: true })
        });
        assert.strictEqual(hazRes.status, 201, `maintenance request failed: ${hazRes.status} ${await hazRes.clone().text()}`);
        const haz = await hazRes.json();
        assert.strictEqual((await fetch(`${API}/assets/${asset.id}/condition`, {
            method: 'PATCH', headers: mutHeaders(ops), body: JSON.stringify({ operational_condition: 'SERVICEABLE', reason: 'bypass' })
        })).status, 409);
        assert.strictEqual((await fetch(`${API}/assignments/${coBody.id}/return`, {
            method: 'POST', headers: mutHeaders(sup), body: JSON.stringify({ condition_at_return: 'SERVICEABLE' })
        })).status, 200);
        await fetch(`${API}/maintenance/requests/${haz.id}/approve`, {
            method: 'POST', headers: mutHeaders(ops), body: JSON.stringify({ assigned_staff_id: m1.user.employee_id })
        });
        await fetch(`${API}/maintenance/requests/${haz.id}/progress`, {
            method: 'PATCH', headers: mutHeaders(m1), body: JSON.stringify({ status: 'IN_PROGRESS', labor_cost: 100 })
        });
        await fetch(`${API}/maintenance/requests/${haz.id}/parts`, {
            method: 'POST', headers: mutHeaders(m1), body: JSON.stringify({ part_name: 'Seal', quantity: 1, unit_cost: 50, currency_code: 'USD' })
        });
        await fetch(`${API}/maintenance/requests/${haz.id}/progress`, {
            method: 'PATCH', headers: mutHeaders(m1), body: JSON.stringify({ status: 'REPAIR_COMPLETED', repair_summary: 'Replaced seal' })
        });
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${haz.id}/inspect`, {
            method: 'POST', headers: mutHeaders(m1), body: JSON.stringify({ decision: 'CLEARED', functional_test_passed: true, safety_test_passed: true, notes: 'Self' })
        })).status, 403);
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${haz.id}/inspect`, {
            method: 'POST', headers: mutHeaders(m2), body: JSON.stringify({ decision: 'CLEARED', functional_test_passed: true, safety_test_passed: true, notes: 'Independent OK' })
        })).status, 200);

        // Transfer request -> authz-before-state (403 for unrelated FW) -> approve -> dispatch -> receive
        const tr = await (await fetch(`${API}/transfers`, {
            method: 'POST', headers: mutHeaders(sup), body: JSON.stringify({ asset_id: asset.id, destination_zone_id: z2.id, reason: 'PG Move' })
        })).json();
        assert.strictEqual((await fetch(`${API}/transfers/${tr.id}/receive`, {
            method: 'POST', headers: mutHeaders(fw), body: JSON.stringify({ condition_at_arrival: 'SERVICEABLE' })
        })).status, 403);
        await fetch(`${API}/transfers/${tr.id}/approve`, { method: 'POST', headers: mutHeaders(ops), body: JSON.stringify({}) });
        await fetch(`${API}/transfers/${tr.id}/dispatch`, { method: 'POST', headers: mutHeaders(sup), body: JSON.stringify({ condition_at_departure: 'SERVICEABLE' }) });
        await fetch(`${API}/transfers/${tr.id}/receive`, { method: 'POST', headers: mutHeaders(ops), body: JSON.stringify({ condition_at_arrival: 'SERVICEABLE' }) });

        // BLE gateway & observation dup suppression
        const gw = await (await fetch(`${API}/ble/gateways`, {
            method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: `PG GW ${tag}`, zone_id: z2.id })
        })).json();
        await fetch(`${API}/ble/tags`, {
            method: 'POST', headers: mutHeaders(ops), body: JSON.stringify({ tag_identifier: `PG-TAG-${tag}`, asset_id: asset.id })
        });
        await fetch(`${API}/ble/ingest/observations`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gw.credential_token}` },
            body: JSON.stringify({ observations: [{ idempotency_key: `pg-obs-${tag}`, tag_identifier: `PG-TAG-${tag}`, rssi: -60 }] })
        });
        await fetch(`${API}/ble/ingest/observations`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${gw.credential_token}` },
            body: JSON.stringify({ observations: [{ idempotency_key: `pg-obs-${tag}`, tag_identifier: `PG-TAG-${tag}`, rssi: -60 }] })
        });
        const dupCnt = (await pool.query("SELECT COUNT(*)::int AS c FROM ble_observations WHERE idempotency_key = $1", [`pg-obs-${tag}`])).rows[0].c;
        assert.strictEqual(dupCnt, 1, 'PG BLE duplicate observation not suppressed!');

        // Cross-org isolation on PG
        assert.strictEqual((await (await fetch(`${API}/monitoring/summary`, { headers: getHeaders(orgB) })).json()).assets.total, 0);
        assert.strictEqual((await fetch(`${API}/assets/${asset.id}`, { headers: getHeaders(orgB) })).status, 404);
        assert.ok(!(await (await fetch(`${API}/reports/asset-register?format=csv`, { headers: getHeaders(orgB) })).text()).includes(`PG Lift ${tag}`));
        assert.strictEqual((await fetch(`${API}/monitoring/summary?zone_id=${z2.id}`, { headers: getHeaders(sup) })).status, 403);
        console.log('PASS: Full PostgreSQL API integration, AuthZ, safety clearance & concurrency');

        // 4. Multi-process worker lease (pg_advisory_xact_lock) on PostgreSQL
        const [w1, w2] = await Promise.all([
            runWorkerChildPg(orgAId, `pg-proc-1-${tag}`, 600),
            new Promise(r => setTimeout(r, 120)).then(() => runWorkerChildPg(orgAId, `pg-proc-2-${tag}`, 0))
        ]);
        const wStatuses = [w1.status, w2.status].sort();
        assert.deepStrictEqual(wStatuses, ['COMPLETED', 'SKIPPED_LEASE_ACTIVE'], `PG worker race failed: ${JSON.stringify({ w1, w2 })}`);
        const dupNotifs = (await pool.query(
            "SELECT dedup_key, recipient_user_id, COUNT(*)::int AS cnt FROM notifications WHERE organization_id = $1 GROUP BY dedup_key, recipient_user_id HAVING COUNT(*) > 1",
            [orgAId]
        )).rows;
        assert.strictEqual(dupNotifs.length, 0);
        console.log('PASS: Multi-process PostgreSQL worker lease (pg_advisory_xact_lock) & dedup');

        // 5. Representative PostgreSQL query timings (10 runs each)
        const endpoints = [
            ['monitoring_summary', `${API}/monitoring/summary`, getHeaders(orgA)],
            ['assets_list', `${API}/assets`, getHeaders(orgA)],
            ['work_orders_list', `${API}/work-orders`, getHeaders(ops)],
            ['maintenance_list', `${API}/maintenance/requests`, getHeaders(ops)],
            ['transfers_list', `${API}/transfers`, getHeaders(ops)],
            ['notifications_list', `${API}/notifications`, getHeaders(orgA)],
            ['csv_export', `${API}/reports/asset-register?format=csv`, getHeaders(orgA)]
        ];
        const perf = {};
        for (const [label, url, headers] of endpoints) {
            const samples = [];
            for (let i = 0; i < 10; i++) {
                const t0 = process.hrtime.bigint();
                const res = await fetch(url, { headers });
                await res.text();
                assert.strictEqual(res.status, 200);
                samples.push(Number(process.hrtime.bigint() - t0) / 1e6);
            }
            samples.sort((a, b) => a - b);
            perf[label] = { median_ms: percentile(samples, 50), p95_ms: percentile(samples, 95) };
        }
        console.log('PHASE_10B_PG_PERF=' + JSON.stringify(perf));
        console.log('ALL PHASE 10B POSTGRESQL 16 VALIDATION CHECKS PASSED!');
    } finally {
        server.close();
        await pool.end();
    }
}

run().catch(err => {
    console.error('PHASE_10B_PG_FAIL:', err);
    process.exit(1);
});
