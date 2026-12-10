const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, 'phase1_8_config.test.sqlite');
for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext);
}
process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase1_8_test_secret_with_sufficient_entropy_123456';

const { runMigrations } = require('../server/db/database');
const app = require('../server/server');
const { validateApprovalDecision } = require('../server/contracts/approval.contract');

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
    console.log('=== Phase 1.8 Universal Organization Configuration Tests ===');
    await runMigrations();
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, resolve));
    const API = `http://127.0.0.1:${server.address().port}/api/v1`;

    try {
        const orgA = await authSession(API, '/auth/register', {
            companyName: 'Config Org A', firstName: 'Alice', lastName: 'Admin',
            email: 'admin@cfga.invalid', password: 'ConfigPassword123!'
        });
        const orgB = await authSession(API, '/auth/register', {
            companyName: 'Config Org B', firstName: 'Bob', lastName: 'Admin',
            email: 'admin@cfgb.invalid', password: 'ConfigPassword123!'
        });

        // 1. Default configuration initialization
        const cfgResA = await fetch(`${API}/config`, { headers: { Cookie: orgA.cookie } });
        assert.strictEqual(cfgResA.status, 200);
        const cfgA = await cfgResA.json();
        assert.strictEqual(cfgA.industry_preset, 'general');
        assert.strictEqual(cfgA.modules.assets, true);

        // 2. Feature dependency validation: cannot disable foundational assets module
        const disableAssets = await fetch(`${API}/config`, {
            method: 'PUT',
            headers: mutHeaders(orgA),
            body: JSON.stringify({ modules: { assets: false } })
        });
        assert.strictEqual(disableAssets.status, 400, 'Disabling foundational assets module must be rejected');

        // 3. Invalid configuration rejection: unknown preset & invalid attendance mode & self-approval
        const badPreset = await fetch(`${API}/config`, {
            method: 'PUT',
            headers: mutHeaders(orgA),
            body: JSON.stringify({ industry_preset: 'nonexistent_industry' })
        });
        assert.strictEqual(badPreset.status, 400);

        const badPolicy = await fetch(`${API}/config`, {
            method: 'PUT',
            headers: mutHeaders(orgA),
            body: JSON.stringify({ policies: { attendance: { mode: 'telepathic' } } })
        });
        assert.strictEqual(badPolicy.status, 400);

        const selfApprovePolicy = await fetch(`${API}/config`, {
            method: 'PUT',
            headers: mutHeaders(orgA),
            body: JSON.stringify({ policies: { work_verification: { allow_self_approval: true } } })
        });
        assert.strictEqual(selfApprovePolicy.status, 400);

        // 4. Apply industry preset defaults without locking customization
        const applyRes = await fetch(`${API}/config/apply-preset`, {
            method: 'POST',
            headers: mutHeaders(orgA),
            body: JSON.stringify({ preset_id: 'construction' })
        });
        assert.strictEqual(applyRes.status, 200);
        const applied = await applyRes.json();
        assert.strictEqual(applied.industry_preset, 'construction');
        assert.strictEqual(applied.terminology.asset, 'Equipment');
        assert(applied.location_types.some(lt => lt.name === 'Job Site'));

        // Custom location type in Org A does not leak to Org B
        const locTypeRes = await fetch(`${API}/config/location-types`, {
            method: 'POST',
            headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Custom Tunnel Shaft' })
        });
        assert.strictEqual(locTypeRes.status, 201);

        const cfgResB = await fetch(`${API}/config`, { headers: { Cookie: orgB.cookie } });
        const cfgB = await cfgResB.json();
        assert.strictEqual(cfgB.industry_preset, 'general', 'Org B preset must remain isolated from Org A');
        assert(!cfgB.location_types.some(lt => lt.name === 'Custom Tunnel Shaft'), 'Org B must not see Org A location types');

        // 5. Unauthorized configuration changes (Field Worker -> 403)
        const fwCreate = await fetch(`${API}/users`, {
            method: 'POST',
            headers: mutHeaders(orgA),
            body: JSON.stringify({
                email: 'fw@cfga.invalid', password: 'WorkerPassword123!', role_name: 'FIELD WORKER'
            })
        });
        assert.strictEqual(fwCreate.status, 201);
        const fwSession = await authSession(API, '/auth/login', {
            email: 'fw@cfga.invalid', password: 'WorkerPassword123!'
        });
        const fwPut = await fetch(`${API}/config`, {
            method: 'PUT',
            headers: mutHeaders(fwSession),
            body: JSON.stringify({ terminology: { asset: 'Hacked' } })
        });
        assert.strictEqual(fwPut.status, 403, 'Field Worker must receive 403 on PUT /config');

        // 6. Shared Approval Contract validation
        const selfCheck = validateApprovalDecision({
            requestType: 'ASSET_TRANSFER',
            currentStatus: 'PENDING',
            nextStatus: 'APPROVED',
            requesterUserId: 10,
            actorUserId: 10,
            actorRole: 'ADMIN'
        });
        assert.strictEqual(selfCheck.valid, false, 'Self-approval must be rejected by approval contract');

        const validCheck = validateApprovalDecision({
            requestType: 'ASSET_TRANSFER',
            currentStatus: 'PENDING',
            nextStatus: 'APPROVED',
            requesterUserId: 10,
            actorUserId: 11,
            actorRole: 'OPERATIONS MANAGER'
        });
        assert.strictEqual(validCheck.valid, true);

        console.log('✅ All Phase 1.8 organization configuration & approval contract tests passed');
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
    console.error('❌ Phase 1.8 test failed:', err);
    process.exit(1);
});
