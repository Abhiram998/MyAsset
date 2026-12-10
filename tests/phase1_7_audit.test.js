const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, 'phase1_7_audit.test.sqlite');
for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext);
}
process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase1_7_test_secret_with_sufficient_entropy_123456';

const { runMigrations, connect } = require('../server/db/database');
const app = require('../server/server');
const auditService = require('../server/services/audit.service');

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

async function run() {
    console.log('=== Phase 1.7 Trusted Audit Architecture Tests ===');
    await runMigrations();
    const db = connect();
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, resolve));
    const API = `http://127.0.0.1:${server.address().port}/api/v1`;

    try {
        const orgA = await authSession(API, '/auth/register', {
            companyName: 'Audit Org A', firstName: 'Alice', lastName: 'Admin',
            email: 'admin@audita.invalid', password: 'AuditPassword123!'
        });
        const orgB = await authSession(API, '/auth/register', {
            companyName: 'Audit Org B', firstName: 'Bob', lastName: 'Admin',
            email: 'admin@auditb.invalid', password: 'AuditPassword123!'
        });

        // Create Field Worker in Org A
        const fwRes = await fetch(`${API}/users`, {
            method: 'POST',
            headers: mutHeaders(orgA),
            body: JSON.stringify({
                email: 'fw@audita.invalid',
                password: 'WorkerPassword123!',
                role_name: 'FIELD WORKER',
                first_name: 'Frank',
                last_name: 'Worker'
            })
        });
        assert.strictEqual(fwRes.status, 201);
        const fw = await fwRes.json();

        // Update settings in Org A
        const setRes = await fetch(`${API}/settings`, {
            method: 'PUT',
            headers: mutHeaders(orgA),
            body: JSON.stringify({ company_name: 'Audit Org A Renamed' })
        });
        assert.strictEqual(setRes.status, 200);

        // Verify audit logs generated in Org A and actor identity is server-derived
        const auditResA = await fetch(`${API}/audit`, { headers: { Cookie: orgA.cookie } });
        assert.strictEqual(auditResA.status, 200);
        const logsA = await auditResA.json();
        assert(logsA.some(l => l.action === 'CREATED_USER' && l.actor_user_id === orgA.user.id), 'CREATED_USER audit log present with server actor');
        assert(logsA.some(l => l.action === 'UPDATED_SETTINGS' && l.organization_id === orgA.user.organization_id), 'UPDATED_SETTINGS audit log present');

        // Verify password / sensitive keys are stripped from audit snapshots
        const userLog = logsA.find(l => l.action === 'CREATED_USER');
        assert(!userLog.new_state.includes('password'), 'Audit snapshot must not contain password fields');

        // Verify Org B cannot see Org A's audit logs
        const auditResB = await fetch(`${API}/audit`, { headers: { Cookie: orgB.cookie } });
        assert.strictEqual(auditResB.status, 200);
        const logsB = await auditResB.json();
        assert.strictEqual(logsB.length, 0, 'Org B must not see Org A audit logs');

        // Verify Field Worker cannot read /audit or post /activity
        const fwSession = await authSession(API, '/auth/login', {
            email: 'fw@audita.invalid', password: 'WorkerPassword123!'
        });
        const fwAudit = await fetch(`${API}/audit`, { headers: { Cookie: fwSession.cookie } });
        assert.strictEqual(fwAudit.status, 403, 'Field Worker must receive 403 on /audit');
        const fwPostAct = await fetch(`${API}/activity`, {
            method: 'POST',
            headers: mutHeaders(fwSession),
            body: JSON.stringify({ action: 'FORGED_AUDIT' })
        });
        assert.strictEqual(fwPostAct.status, 403, 'Field Worker must receive 403 on POST /activity');

        // Verify no client write endpoint exists for /audit
        const postAudit = await fetch(`${API}/audit`, {
            method: 'POST',
            headers: mutHeaders(orgA),
            body: JSON.stringify({ action: 'SPOOFED' })
        });
        assert.strictEqual(postAudit.status, 404, 'POST /audit must not exist');

        // Verify SQLite append-only triggers reject UPDATE and DELETE on audit_logs
        await assert.rejects(
            () => db.run("UPDATE audit_logs SET action = 'TAMPERED' WHERE id = ?", [userLog.id]),
            /audit_logs is append-only/
        );
        await assert.rejects(
            () => db.run('DELETE FROM audit_logs WHERE id = ?', [userLog.id]),
            /audit_logs is append-only/
        );

        // Verify AuditService strips sensitive keys directly
        const sanitizedId = await auditService.record({
            actor: orgA.user,
            action: 'TEST_SANITIZE',
            entityType: 'test',
            newState: { ok: true, password: 'secret', token_version: 9, nested: { password_hash: 'abc' } }
        });
        const row = await db.get('SELECT new_state FROM audit_logs WHERE id = ?', [sanitizedId]);
        const parsed = JSON.parse(row.new_state);
        assert.strictEqual(parsed.ok, true);
        assert.strictEqual(parsed.password, undefined);
        assert.strictEqual(parsed.token_version, undefined);
        assert.strictEqual(parsed.nested.password_hash, undefined);

        console.log('✅ All Phase 1.7 trusted audit tests passed');
    } finally {
        server.close();
    }
}

run().then(() => {
    for (const ext of ['', '-wal', '-shm']) {
        try { if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext); } catch (_) {}
    }
    process.exit(0);
}).catch(err => {
    console.error('❌ Phase 1.7 test failed:', err);
    process.exit(1);
});
