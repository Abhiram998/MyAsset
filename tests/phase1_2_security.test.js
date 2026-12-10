const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, '../server/db/myasset.phase1_2.test.sqlite');
for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext);
}
process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase1_2_test_secret_with_sufficient_entropy_123456';

const { sanitizeCsvCell, toSafeCsv } = require('../server/utils/csv');
const { isOriginAllowed } = require('../server/config/cors.config');
const { runMigrations } = require('../server/db/database');
const app = require('../server/server');

async function runPhase12Tests() {
    console.log('=== Phase 1.2 Application Security Hardening Tests ===');

    // 1. CSV Formula Injection Neutralization
    assert.strictEqual(sanitizeCsvCell('=CMD("calc")'), `"'=CMD(""calc"")"`);
    assert.strictEqual(sanitizeCsvCell('+1+1'), `"'+1+1"`);
    assert.strictEqual(sanitizeCsvCell('-1+1'), `"'-1+1"`);
    assert.strictEqual(sanitizeCsvCell('@SUM(A1:A2)'), `"'@SUM(A1:A2)"`);
    assert.strictEqual(sanitizeCsvCell('\t=1'), `"'\t=1"`);
    assert.strictEqual(sanitizeCsvCell('Excavator 320'), `"Excavator 320"`);
    const csv = toSafeCsv([{ name: '=HYPERLINK("http://evil")', qty: 2 }]);
    assert.ok(csv.includes(`"'=HYPERLINK(""http://evil"")"`), 'CSV export must neutralize formula prefixes');
    console.log('✅ CSV formula injection neutralization passed');

    // 2. CORS Origin Validation (Production vs Development)
    const savedEnv = process.env.NODE_ENV;
    const savedOrigins = process.env.ALLOWED_ORIGIN;
    process.env.NODE_ENV = 'production';
    process.env.ALLOWED_ORIGIN = 'https://app.myasset.example';

    assert.strictEqual(isOriginAllowed('https://app.myasset.example', { headers: { host: 'api.myasset.example' } }), true);
    assert.strictEqual(isOriginAllowed('https://evil.attacker.com', { headers: { host: 'api.myasset.example' } }), false);

    delete process.env.ALLOWED_ORIGIN;
    assert.strictEqual(isOriginAllowed('https://evil.attacker.com', { headers: { host: 'app.myasset.example' } }), false, 'Must NOT reflect arbitrary origin in production when ALLOWED_ORIGIN is unset');
    assert.strictEqual(isOriginAllowed('https://app.myasset.example', { headers: { host: 'app.myasset.example' } }), true, 'Same-host origin must be allowed');

    process.env.NODE_ENV = savedEnv;
    process.env.ALLOWED_ORIGIN = savedOrigins;
    console.log('✅ Production CORS origin enforcement passed');

    // 3. HTTP Server Tests: CORS rejection, CSRF enforcement, malformed JSON, error sanitization
    await runMigrations();
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, resolve));
    const port = server.address().port;
    const BASE = `http://127.0.0.1:${port}`;
    const API = `${BASE}/api/v1`;

    try {
        // Unauthorized Origin rejected with 403
        const corsRes = await fetch(`${API}/auth/login`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Origin': 'https://evil.attacker.com'
            },
            body: JSON.stringify({ email: 'x@y.com', password: 'z' })
        });
        assert.strictEqual(corsRes.status, 403, 'Unauthorized Origin must be rejected with 403');

        // Malformed JSON body returns clean 400 without stack trace
        const badJsonRes = await fetch(`${API}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{bad json'
        });
        assert.strictEqual(badJsonRes.status, 400);
        const badJsonBody = await badJsonRes.json();
        assert.strictEqual(badJsonBody.error, 'Invalid JSON request body');
        assert.strictEqual(badJsonBody.stack, undefined);

        // Register org & capture cookies
        const regRes = await fetch(`${API}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                companyName: 'SecTest Org',
                firstName: 'Sec',
                lastName: 'Admin',
                email: 'sec@sectest.invalid',
                password: 'SecurePassword123!'
            })
        });
        assert.strictEqual(regRes.status, 201);
        const setCookies = regRes.headers.getSetCookie();
        const tokenCookie = setCookies.find(c => c.startsWith('token=')).split(';')[0];
        const csrfCookie = setCookies.find(c => c.startsWith('csrf_token=')).split(';')[0];
        const csrfValue = csrfCookie.split('=')[1];
        assert.ok(csrfValue && csrfValue.length === 64, 'CSRF cookie must be issued on registration');

        // Mutation WITHOUT X-CSRF-Token must fail with 403
        const noCsrfRes = await fetch(`${API}/locations`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Cookie': `${tokenCookie}; ${csrfCookie}`
            },
            body: JSON.stringify({ name: 'Blocked Site' })
        });
        assert.strictEqual(noCsrfRes.status, 403, 'Cookie-authenticated POST without X-CSRF-Token must return 403');

        // Mutation WITH mismatched X-CSRF-Token must fail with 403
        const badCsrfRes = await fetch(`${API}/locations`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Cookie': `${tokenCookie}; ${csrfCookie}`,
                'X-CSRF-Token': '0'.repeat(64)
            },
            body: JSON.stringify({ name: 'Blocked Site' })
        });
        assert.strictEqual(badCsrfRes.status, 403, 'Mismatched X-CSRF-Token must return 403');

        // Mutation WITH valid X-CSRF-Token must succeed
        const okCsrfRes = await fetch(`${API}/locations`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Cookie': `${tokenCookie}; ${csrfCookie}`,
                'X-CSRF-Token': csrfValue
            },
            body: JSON.stringify({ name: 'Verified Site' })
        });
        assert.strictEqual(okCsrfRes.status, 201, 'Valid X-CSRF-Token must allow mutation');

        console.log('✅ CSRF double-submit protection, Origin rejection, and malformed JSON handling passed');
    } finally {
        server.close();
        for (const ext of ['', '-wal', '-shm']) {
            if (fs.existsSync(TEST_DB + ext)) {
                try { fs.unlinkSync(TEST_DB + ext); } catch (_) {}
            }
        }
    }
}

runPhase12Tests().catch(err => {
    console.error('❌ Phase 1.2 test failed:', err);
    process.exit(1);
});
