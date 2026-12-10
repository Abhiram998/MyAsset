const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');

const TEST_DB = path.join(__dirname, '../server/db/myasset.phase1_1.test.sqlite');
for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext);
}
process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase1_1_test_secret_with_sufficient_entropy_123456';

const { validateAuthConfig } = require('../server/config/auth.config');
const { hashPassword, verifyPassword, validateNewPassword } = require('../server/utils/password');
const { runMigrations, connect } = require('../server/db/database');
const app = require('../server/server');

async function runPhase11Tests() {
    console.log('=== Phase 1.1 Authentication & Account Security Tests ===');

    // 1. Missing and invalid auth config
    const savedSecret = process.env.COOKIE_SECRET;
    const savedEnv = process.env.NODE_ENV;

    delete process.env.COOKIE_SECRET;
    assert.throws(() => validateAuthConfig(), /COOKIE_SECRET/, 'Must throw when COOKIE_SECRET is missing');

    process.env.NODE_ENV = 'production';
    process.env.COOKIE_SECRET = 'fallback_secret';
    assert.throws(() => validateAuthConfig(), /insecure placeholder/, 'Must reject placeholder secret in production');

    process.env.COOKIE_SECRET = 'too_short';
    assert.throws(() => validateAuthConfig(), /at least 32 characters/, 'Must reject short secret in production');

    process.env.COOKIE_SECRET = savedSecret;
    process.env.NODE_ENV = savedEnv;
    assert.strictEqual(validateAuthConfig(), savedSecret);
    console.log('✅ Auth configuration fail-fast checks passed');

    // 2. Password policy & long passphrase (>72 bytes) & legacy bcrypt compatibility
    assert.strictEqual(validateNewPassword('short11char').valid, false);
    assert.strictEqual(validateNewPassword('valid12chars').valid, true);

    const longPass1 = 'A'.repeat(80) + '_SUFFIX_ONE';
    const longPass2 = 'A'.repeat(80) + '_SUFFIX_TWO';
    const longHash = await hashPassword(longPass1);
    assert.strictEqual(await verifyPassword(longPass1, longHash), true, 'Exact long passphrase must verify');
    assert.strictEqual(await verifyPassword(longPass2, longHash), false, 'Long passphrase must NOT truncate at 72 bytes');

    const legacyHash = await bcrypt.hash('password123', 10);
    assert.strictEqual(await verifyPassword('password123', legacyHash), true, 'Legacy bcrypt hashes must still verify');
    console.log('✅ Password length, >72-byte passphrase, and legacy bcrypt compatibility passed');

    // 3. Fresh unseeded DB registration (no manual seed.js!)
    await runMigrations();
    const db = connect();
    const roleCount = db.prepare('SELECT COUNT(*) as c FROM roles').get().c;
    assert.strictEqual(roleCount, 5, 'Migrations must idempotently seed all 5 system roles');

    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;
    const API = `http://127.0.0.1:${port}/api/v1`;

    try {
        // Reject 11-char password on register
        const badReg = await fetch(`${API}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                companyName: 'Fresh Org',
                firstName: 'Ada',
                lastName: 'Lovelace',
                email: 'ada@fresh.test',
                password: 'password123'
            })
        });
        assert.strictEqual(badReg.status, 400, 'Registration must reject <12 char password');

        // Fresh registration with 12+ char passphrase
        const regRes = await fetch(`${API}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                companyName: 'Fresh Org',
                firstName: 'Ada',
                lastName: 'Lovelace',
                email: 'ada@fresh.test',
                password: longPass1
            })
        });
        assert.strictEqual(regRes.status, 201, 'Fresh unseeded DB registration must succeed');
        const regCookies = regRes.headers.getSetCookie();
        const adminTokenCookie = regCookies.find(c => c.startsWith('token=')).split(';')[0];
        const adminCsrfCookie = regCookies.find(c => c.startsWith('csrf_token=')).split(';')[0];
        const adminCookie = `${adminTokenCookie}; ${adminCsrfCookie}`;
        const adminCsrf = adminCsrfCookie.split('=')[1];

        // Failed duplicate registration must not create partial org
        const orgsBefore = db.prepare('SELECT COUNT(*) as c FROM organizations').get().c;
        const dupReg = await fetch(`${API}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                companyName: 'Duplicate Org',
                firstName: 'Bob',
                lastName: 'Test',
                email: 'ada@fresh.test',
                password: longPass1
            })
        });
        assert.strictEqual(dupReg.status, 409);
        const orgsAfter = db.prepare('SELECT COUNT(*) as c FROM organizations').get().c;
        assert.strictEqual(orgsAfter, orgsBefore, 'Failed registration must not leave partial organization');

        // 4. Invalid and expired JWT checks
        const expiredToken = jwt.sign({ id: 1, organization_id: 1, token_version: 1 }, savedSecret, { expiresIn: '-10s' });
        const expRes = await fetch(`${API}/auth/session`, { headers: { Cookie: `token=${expiredToken}` } });
        assert.strictEqual(expRes.status, 401, 'Expired JWT must return 401');

        const badSigToken = jwt.sign({ id: 1, organization_id: 1, token_version: 1 }, 'wrong_secret', { expiresIn: '1h' });
        const badSigRes = await fetch(`${API}/auth/session`, { headers: { Cookie: `token=${badSigToken}` } });
        assert.strictEqual(badSigRes.status, 401, 'Tampered JWT must return 401');

        // 5. Last admin protection (cannot demote or deactivate self / last admin)
        const sessionData = await (await fetch(`${API}/auth/session`, { headers: { Cookie: adminCookie } })).json();
        const adminId = sessionData.user.id;

        const selfDemote = await fetch(`${API}/users/${adminId}/role`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Cookie: adminCookie, 'X-CSRF-Token': adminCsrf },
            body: JSON.stringify({ role_name: 'FIELD WORKER' })
        });
        assert.strictEqual(selfDemote.status, 400);

        const selfDeactivate = await fetch(`${API}/users/${adminId}/status`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Cookie: adminCookie, 'X-CSRF-Token': adminCsrf },
            body: JSON.stringify({ is_active: false })
        });
        assert.strictEqual(selfDeactivate.status, 400);

        // 6. Create worker, verify role-change session invalidation & deactivation
        const workerCreate = await fetch(`${API}/users`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: adminCookie, 'X-CSRF-Token': adminCsrf },
            body: JSON.stringify({
                email: 'worker@fresh.test',
                password: 'WorkerPass123!',
                role_name: 'FIELD WORKER',
                first_name: 'Wally',
                last_name: 'Worker'
            })
        });
        assert.strictEqual(workerCreate.status, 201);
        const workerId = (await workerCreate.json()).id;

        const workerLogin = await fetch(`${API}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'worker@fresh.test', password: 'WorkerPass123!' })
        });
        assert.strictEqual(workerLogin.status, 200);
        const workerCookie = workerLogin.headers.get('set-cookie').split(';')[0];

        // Role change invalidates worker's existing session immediately
        const roleChange = await fetch(`${API}/users/${workerId}/role`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Cookie: adminCookie, 'X-CSRF-Token': adminCsrf },
            body: JSON.stringify({ role_name: 'MAINTENANCE STAFF' })
        });
        assert.strictEqual(roleChange.status, 200);

        const staleSessionRes = await fetch(`${API}/auth/session`, { headers: { Cookie: workerCookie } });
        assert.strictEqual(staleSessionRes.status, 401, 'Existing session must be invalidated after role change');

        // Re-login works with new role
        const workerLogin2 = await fetch(`${API}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'worker@fresh.test', password: 'WorkerPass123!' })
        });
        assert.strictEqual(workerLogin2.status, 200);
        const workerCookie2 = workerLogin2.headers.get('set-cookie').split(';')[0];
        const newSessionData = await (await fetch(`${API}/auth/session`, { headers: { Cookie: workerCookie2 } })).json();
        assert.strictEqual(newSessionData.user.role_name, 'MAINTENANCE STAFF');

        // Deactivate worker -> existing session immediately rejected, login blocked
        const deactRes = await fetch(`${API}/users/${workerId}/status`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', Cookie: adminCookie, 'X-CSRF-Token': adminCsrf },
            body: JSON.stringify({ is_active: false })
        });
        assert.strictEqual(deactRes.status, 200);

        const deactSessionRes = await fetch(`${API}/auth/session`, { headers: { Cookie: workerCookie2 } });
        assert.strictEqual(deactSessionRes.status, 401, 'Deactivated account session must be rejected');

        const deactLoginRes = await fetch(`${API}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: 'worker@fresh.test', password: 'WorkerPass123!' })
        });
        assert.strictEqual(deactLoginRes.status, 403, 'Deactivated account login must be rejected');

        console.log('✅ Fresh registration, JWT validation, role-change revocation, deactivation, and last-admin protection passed');
    } finally {
        server.close();
        for (const ext of ['', '-wal', '-shm']) {
            if (fs.existsSync(TEST_DB + ext)) {
                try { fs.unlinkSync(TEST_DB + ext); } catch (_) {}
            }
        }
    }
}

runPhase11Tests().catch(err => {
    console.error('❌ Phase 1.1 test failed:', err);
    process.exit(1);
});
