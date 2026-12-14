/**
 * MyAsset V2.0 — Phase 11B Neon PostgreSQL 18.7 Integration, Concurrency & Worker Lease Validation
 * Loads NEON_POOLED_URL strictly from Git-ignored .env.staging.local without printing secrets.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');
const dotenv = require('dotenv');

const ENV_STAGING = path.resolve(__dirname, '../.env.staging.local');
if (!process.env.NEON_POOLED_URL && fs.existsSync(ENV_STAGING)) {
    const parsed = dotenv.parse(fs.readFileSync(ENV_STAGING, 'utf8'));
    if (parsed.NEON_POOLED_URL) process.env.NEON_POOLED_URL = parsed.NEON_POOLED_URL;
}

const PG_URL = process.env.NEON_POOLED_URL;
if (!PG_URL) {
    console.log('SKIP: NEON_POOLED_URL not set and .env.staging.local not found.');
    process.exit(0);
}

const parsedUrl = new URL(PG_URL);
if (!parsedUrl.hostname.includes('neon.tech') || !parsedUrl.hostname.includes('-pooler.')) {
    console.error('ABORT: Refusing to run Phase 11B Neon test against non-Neon/non-pooler target:', parsedUrl.hostname);
    process.exit(2);
}

process.env.POSTGRES_URL = PG_URL;
process.env.DB_CLIENT = 'postgres';
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase11b_neon_test_secret_with_sufficient_entropy_12345';

const { Pool } = require('pg');
const { buildPgSslConfig } = require('../server/db/postgres');
const { connect } = require('../server/db/database');
const app = require('../server/server');

function runWorkerChildNeon(orgId, leaseOwner, holdMs) {
    return new Promise((resolve, reject) => {
        const script = `
            const fs = require('fs');
            const dotenv = require('dotenv');
            const parsed = dotenv.parse(fs.readFileSync('.env.staging.local', 'utf8'));
            process.env.POSTGRES_URL = parsed.NEON_POOLED_URL;
            process.env.DB_CLIENT = 'postgres';
            process.env.NODE_ENV = 'test';
            process.env.COOKIE_SECRET = 'phase11b_neon_test_secret_with_sufficient_entropy_12345';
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
            if (code !== 0) return reject(new Error(`Neon Worker ${leaseOwner} exited ${code}: ${stderr}`));
            const line = stdout.split(/\r?\n/).find(l => l.startsWith('WORKER_RESULT='));
            if (!line) return reject(new Error(`Neon Worker ${leaseOwner} missing result: ${stdout}`));
            resolve(JSON.parse(line.slice('WORKER_RESULT='.length)));
        });
    });
}

async function run() {
    console.log('=== Phase 11B Neon PostgreSQL 18.7 Integration & Concurrency Validation ===');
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
        const id = (await pool.query('SELECT current_database() AS db, version() AS ver')).rows[0];
        assert.strictEqual(id.db, 'neondb');
        assert.ok(id.ver.includes('PostgreSQL 18.7'));

        const tag = Date.now().toString(36);
        async function registerOrg(name, email) {
            const res = await fetch(`${API}/auth/register`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
                body: JSON.stringify({ companyName: `${name}_${tag}`, firstName: 'Admin', lastName: name, email, password: 'NeonStagingStrong!12345' })
            });
            assert.strictEqual(res.status, 201);
            return { jar: extractCookies(res), user: (await res.json()).user };
        }
        async function login(email) {
            const res = await fetch(`${API}/auth/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
                body: JSON.stringify({ email, password: 'NeonStagingStrong!12345' })
            });
            assert.strictEqual(res.status, 200);
            return { jar: extractCookies(res), user: (await res.json()).user };
        }
        async function createUser(adminSess, email, roleName, firstName, lastName) {
            const res = await fetch(`${API}/users`, {
                method: 'POST', headers: mutHeaders(adminSess),
                body: JSON.stringify({ first_name: firstName, last_name: lastName, email, role_name: roleName, password: 'NeonStagingStrong!12345' })
            });
            assert.strictEqual(res.status, 201);
            return login(email);
        }

        // Seed two synthetic organizations & 5 roles
        const orgA = await registerOrg('MyAsset Demo Organization A', `neon_admin_a_${tag}@staging.invalid`);
        const orgB = await registerOrg('MyAsset Demo Organization B', `neon_admin_b_${tag}@staging.invalid`);
        const orgAId = orgA.user.organization_id;

        const ops = await createUser(orgA, `neon_ops_${tag}@staging.invalid`, 'OPERATIONS MANAGER', 'Ops', 'Lead');
        const sup = await createUser(orgA, `neon_sup_${tag}@staging.invalid`, 'SITE / CREW SUPERVISOR', 'Site', 'Sup');
        const m1 = await createUser(orgA, `neon_m1_${tag}@staging.invalid`, 'MAINTENANCE STAFF', 'Tech', 'One');
        const m2 = await createUser(orgA, `neon_m2_${tag}@staging.invalid`, 'MAINTENANCE STAFF', 'Tech', 'Two');
        const fw = await createUser(orgA, `neon_fw_${tag}@staging.invalid`, 'FIELD WORKER', 'Field', 'Worker');

        const loc = await (await fetch(`${API}/locations`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: `Neon Campus ${tag}` }) })).json();
        const z1 = await (await fetch(`${API}/zones`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ location_id: loc.id, name: `Alpha ${tag}` }) })).json();
        const z2 = await (await fetch(`${API}/zones`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ location_id: loc.id, name: `Beta ${tag}` }) })).json();
        await db.run('INSERT INTO employee_zones (employee_id, zone_id) VALUES (?, ?)', [sup.user.employee_id, z1.id]);
        await db.run('INSERT INTO employee_zones (employee_id, zone_id) VALUES (?, ?)', [fw.user.employee_id, z1.id]);
        await db.run(
            "INSERT INTO location_responsibilities (organization_id, zone_id, responsibility_role, user_id, is_primary, is_active) VALUES (?, ?, 'SUPERVISOR', ?, TRUE, TRUE)",
            [orgAId, z1.id, sup.user.id]
        );

        // Attendance check-in
        assert.ok([200, 201].includes((await fetch(`${API}/attendance/events`, {
            method: 'POST', headers: mutHeaders(fw), body: JSON.stringify({ event_type: 'CHECK_IN', zone_id: z1.id, notes: 'Neon shift start' })
        })).status));

        // Asset + QR + concurrent checkout race
        const cat = await (await fetch(`${API}/categories`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: `Neon Gear ${tag}` }) })).json();
        const asset = await (await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: `Neon Lift ${tag}`, asset_type_id: cat.id, zone_id: z1.id, tag_id: `NEON-${tag}` })
        })).json();
        assert.strictEqual((await fetch(`${API}/assets/${asset.id}/qr`, { headers: getHeaders(orgA) })).status, 200);

        const [co1, co2] = await Promise.all([
            fetch(`${API}/assignments/checkout`, { method: 'POST', headers: mutHeaders(sup), body: JSON.stringify({ asset_id: asset.id, employee_id: fw.user.employee_id }) }),
            fetch(`${API}/assignments/checkout`, { method: 'POST', headers: mutHeaders(ops), body: JSON.stringify({ asset_id: asset.id, employee_id: fw.user.employee_id }) })
        ]);
        const coStatuses = [co1.status, co2.status].sort((a, b) => a - b);
        assert.strictEqual(coStatuses[0], 201);
        assert.ok([400, 409].includes(coStatuses[1]));
        const coBody = co1.status === 201 ? await co1.json() : await co2.json();

        // Work order -> task -> submit -> concurrent verification race
        const wo = await (await fetch(`${API}/work-orders`, {
            method: 'POST', headers: mutHeaders(ops),
            body: JSON.stringify({ title: `Neon WO ${tag}`, zone_id: z1.id, verification_requirements: { notes: true, photo: false, checklist: false } })
        })).json();
        const task = await (await fetch(`${API}/work-orders/${wo.id}/tasks`, {
            method: 'POST', headers: mutHeaders(sup), body: JSON.stringify({ title: 'Neon Task', assignee_id: fw.user.employee_id })
        })).json();
        await fetch(`${API}/tasks/${task.id}/status`, { method: 'PATCH', headers: mutHeaders(fw), body: JSON.stringify({ status: 'IN_PROGRESS' }) });
        assert.strictEqual((await fetch(`${API}/tasks/${task.id}/submit`, {
            method: 'POST', headers: mutHeaders(fw), body: JSON.stringify({ completion_notes: 'Neon submit' })
        })).status, 201);
        assert.strictEqual((await fetch(`${API}/tasks/${task.id}/verify`, {
            method: 'POST', headers: mutHeaders(fw), body: JSON.stringify({ decision: 'VERIFIED', notes: 'Self' })
        })).status, 403);
        const [v1, v2] = await Promise.all([
            fetch(`${API}/tasks/${task.id}/verify`, { method: 'POST', headers: mutHeaders(sup), body: JSON.stringify({ decision: 'VERIFIED', notes: 'V1' }) }),
            fetch(`${API}/tasks/${task.id}/verify`, { method: 'POST', headers: mutHeaders(ops), body: JSON.stringify({ decision: 'VERIFIED', notes: 'V2' }) })
        ]);
        assert.ok([v1.status, v2.status].includes(200));
        assert.ok([400, 409].includes(Math.max(v1.status, v2.status)));

        // Safety hazard -> lock -> bypass blocked -> return while locked -> repair -> self-clear blocked -> independent clear
        const hazRes = await fetch(`${API}/maintenance/requests`, {
            method: 'POST', headers: mutHeaders(fw),
            body: JSON.stringify({ asset_id: asset.id, description: 'Neon hydraulic leak', severity: 'CRITICAL', is_safety_hazard: true })
        });
        assert.strictEqual(hazRes.status, 201);
        const haz = await hazRes.json();
        assert.strictEqual((await fetch(`${API}/assets/${asset.id}/condition`, {
            method: 'PATCH', headers: mutHeaders(ops), body: JSON.stringify({ operational_condition: 'SERVICEABLE', reason: 'bypass' })
        })).status, 409);
        assert.strictEqual((await fetch(`${API}/assignments/${coBody.id}/return`, {
            method: 'POST', headers: mutHeaders(sup), body: JSON.stringify({ condition_at_return: 'SERVICEABLE' })
        })).status, 200);
        await fetch(`${API}/maintenance/requests/${haz.id}/approve`, { method: 'POST', headers: mutHeaders(ops), body: JSON.stringify({ assigned_staff_id: m1.user.employee_id }) });
        await fetch(`${API}/maintenance/requests/${haz.id}/progress`, { method: 'PATCH', headers: mutHeaders(m1), body: JSON.stringify({ status: 'IN_PROGRESS', labor_cost: 75 }) });
        await fetch(`${API}/maintenance/requests/${haz.id}/parts`, { method: 'POST', headers: mutHeaders(m1), body: JSON.stringify({ part_name: 'Seal', quantity: 1, unit_cost: 25, currency_code: 'USD' }) });
        await fetch(`${API}/maintenance/requests/${haz.id}/progress`, { method: 'PATCH', headers: mutHeaders(m1), body: JSON.stringify({ status: 'REPAIR_COMPLETED', repair_summary: 'Fixed' }) });
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${haz.id}/inspect`, {
            method: 'POST', headers: mutHeaders(m1), body: JSON.stringify({ decision: 'CLEARED', functional_test_passed: true, safety_test_passed: true, notes: 'Self' })
        })).status, 403);
        assert.strictEqual((await fetch(`${API}/maintenance/requests/${haz.id}/inspect`, {
            method: 'POST', headers: mutHeaders(m2), body: JSON.stringify({ decision: 'CLEARED', functional_test_passed: true, safety_test_passed: true, notes: 'Independent OK' })
        })).status, 200);

        // Transfer request + authz-before-state + complete
        const tr = await (await fetch(`${API}/transfers`, {
            method: 'POST', headers: mutHeaders(sup), body: JSON.stringify({ asset_id: asset.id, destination_zone_id: z2.id, reason: 'Neon Move' })
        })).json();
        assert.strictEqual((await fetch(`${API}/transfers/${tr.id}/receive`, {
            method: 'POST', headers: mutHeaders(fw), body: JSON.stringify({ condition_at_arrival: 'SERVICEABLE' })
        })).status, 403);
        await fetch(`${API}/transfers/${tr.id}/approve`, { method: 'POST', headers: mutHeaders(ops), body: JSON.stringify({}) });
        await fetch(`${API}/transfers/${tr.id}/dispatch`, { method: 'POST', headers: mutHeaders(sup), body: JSON.stringify({ condition_at_departure: 'SERVICEABLE' }) });
        await fetch(`${API}/transfers/${tr.id}/receive`, { method: 'POST', headers: mutHeaders(ops), body: JSON.stringify({ condition_at_arrival: 'SERVICEABLE' }) });

        // Cross-org isolation + CSV export
        assert.strictEqual((await (await fetch(`${API}/monitoring/summary`, { headers: getHeaders(orgB) })).json()).assets.total, 0);
        assert.strictEqual((await fetch(`${API}/assets/${asset.id}`, { headers: getHeaders(orgB) })).status, 404);
        assert.ok(!(await (await fetch(`${API}/reports/asset-register?format=csv`, { headers: getHeaders(orgB) })).text()).includes(`Neon Lift ${tag}`));
        assert.strictEqual((await fetch(`${API}/monitoring/summary?zone_id=${z2.id}`, { headers: getHeaders(sup) })).status, 403);

        // Multi-process worker lease (pg_advisory_xact_lock) on Neon PG 18.7
        const [w1, w2] = await Promise.all([
            runWorkerChildNeon(orgAId, `neon-proc-1-${tag}`, 800),
            new Promise(r => setTimeout(r, 150)).then(() => runWorkerChildNeon(orgAId, `neon-proc-2-${tag}`, 0))
        ]);
        const wStatuses = [w1.status, w2.status].sort();
        assert.deepStrictEqual(wStatuses, ['COMPLETED', 'SKIPPED_LEASE_ACTIVE'], `Neon worker race failed: ${JSON.stringify({ w1, w2 })}`);

        // Manual evaluator worker --once against Neon
        console.log('ALL NEON POSTGRESQL 18.7 INTEGRATION, CONCURRENCY & WORKER LEASE CHECKS PASSED!');
    } finally {
        server.close();
        await pool.end();
    }
}

run().catch(err => {
    console.error('PHASE_11B_NEON_FAIL:', err);
    process.exit(1);
});
