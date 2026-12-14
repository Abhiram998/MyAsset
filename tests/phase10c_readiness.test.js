const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, 'phase10c_readiness.test.sqlite');
for (const ext of ['', '-wal', '-shm']) if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext);
process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase10c_test_secret_with_sufficient_entropy_123456';

const { runMigrations } = require('../server/db/database');
const { buildPgSslConfig } = require('../server/db/postgres');
const { LocalEvidenceStorageProvider, getStorageProvider } = require('../server/services/storage.service');
const app = require('../server/server');

async function run() {
    console.log('=== Phase 10C Production Readiness & Storage Contract Tests ===');
    await runMigrations();

    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'myasset-p10c-'));

    try {
        // 1. Liveness & Readiness + Correlation ID
        assert.notStrictEqual(app.get('trust proxy'), true, 'trust proxy must never be boolean true (ERR_ERL_PERMISSIVE_TRUST_PROXY)');
        const h = await fetch(`${baseUrl}/api/health`, { headers: { 'X-Request-Id': 'req-phase10c-001' } });
        assert.strictEqual(h.status, 200);
        assert.strictEqual(h.headers.get('x-request-id'), 'req-phase10c-001');
        const hBody = await h.json();
        assert.strictEqual(hBody.status, 'ok');

        const hBad = await fetch(`${baseUrl}/api/health`, { headers: { 'X-Request-Id': '<script>bad</script>' } });
        assert.notStrictEqual(hBad.headers.get('x-request-id'), '<script>bad</script>');
        assert.ok(hBad.headers.get('x-request-id').length >= 16);

        const r = await fetch(`${baseUrl}/api/ready`);
        assert.strictEqual(r.status, 200);
        const rBody = await r.json();
        assert.strictEqual(rBody.status, 'ready');
        assert.strictEqual(rBody.db, 'connected');
        assert.ok(!JSON.stringify(rBody).includes('password'), 'Readiness must never leak credentials');
        assert.ok(!JSON.stringify(rBody).includes('sqlite'), 'Readiness must not expose internal DB path');

        // 2. Malformed JSON returns sanitized 400
        const badJson = await fetch(`${baseUrl}/api/v1/auth/login`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', Origin: baseUrl }, body: '{invalid-json'
        });
        assert.strictEqual(badJson.status, 400);
        const badBody = await badJson.json();
        assert.strictEqual(badBody.error, 'Invalid JSON request body');

        // 3. Storage provider contract & cross-org isolation
        const local = new LocalEvidenceStorageProvider(tmpDir);
        const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
        const stored = await local.putObject({ organizationId: 1, filename: 'check.png', mimeType: 'image/png', buffer: png });
        assert.ok(stored.storage_key.startsWith('org_1/'));
        const fetched = await local.getObject({ organizationId: 1, storageKey: stored.storage_key });
        assert.deepStrictEqual(fetched, png);

        await assert.rejects(
            () => local.getObject({ organizationId: 2, storageKey: stored.storage_key }),
            err => err.status === 403
        );
        await assert.rejects(
            () => local.getObject({ organizationId: 1, storageKey: 'org_1/../org_2/secret.png' }),
            err => err.status === 403
        );
        assert.strictEqual(await local.deleteObject({ organizationId: 2, storageKey: stored.storage_key }), false);
        assert.strictEqual(await local.deleteObject({ organizationId: 1, storageKey: stored.storage_key }), true);

        // 4. Production fail-closed storage & TLS guards
        const origEnv = process.env.NODE_ENV;
        const origStor = process.env.STORAGE_PROVIDER;
        try {
            process.env.NODE_ENV = 'production';
            delete process.env.STORAGE_PROVIDER;
            delete process.env.EVIDENCE_STORAGE_PROVIDER;
            const prodProv = getStorageProvider();
            assert.strictEqual(prodProv.name, 'UNCONFIGURED');
            await assert.rejects(
                () => prodProv.putObject({ organizationId: 1, filename: 'x.png', mimeType: 'image/png', buffer: png }),
                err => err.status === 503 && err.code === 'LIVE_STORAGE_NOT_CONFIGURED'
            );
            assert.deepStrictEqual(buildPgSslConfig('postgresql://u:p@db.example.com:5432/prod?sslmode=disable'), { rejectUnauthorized: true });

            // Vercel must reject accidental STORAGE_PROVIDER=local
            process.env.VERCEL = '1';
            process.env.STORAGE_PROVIDER = 'local';
            const vercelProv = getStorageProvider();
            assert.strictEqual(vercelProv.name, 'UNCONFIGURED');
            await assert.rejects(
                () => vercelProv.putObject({ organizationId: 1, filename: 'v.png', mimeType: 'image/png', buffer: png }),
                err => err.status === 503 && err.code === 'LOCAL_STORAGE_UNSUPPORTED_ON_VERCEL'
            );

            // Reject .env.example placeholder COOKIE_SECRET in production
            const { validateAuthConfig } = require('../server/config/auth.config');
            const origSecret = process.env.COOKIE_SECRET;
            process.env.COOKIE_SECRET = 'CHANGE_ME_TO_HIGH_ENTROPY_RANDOM_SECRET';
            assert.throws(() => validateAuthConfig(), /placeholder/i);
            process.env.COOKIE_SECRET = origSecret;
        } finally {
            delete process.env.VERCEL;
            process.env.NODE_ENV = origEnv;
            if (origStor !== undefined) process.env.STORAGE_PROVIDER = origStor;
        }

        // 5. Proxy trust & spoofed X-Forwarded-For rate-limit test (express 5 + express-rate-limit v8)
        const express = require('express');
        const rateLimit = require('express-rate-limit');
        const proxyApp = express();
        proxyApp.set('trust proxy', 1);
        proxyApp.use(rateLimit({ windowMs: 60000, max: 2, standardHeaders: true, legacyHeaders: false }));
        proxyApp.get('/ip', (req, res) => res.json({ ip: req.ip }));
        const proxySrv = http.createServer(proxyApp);
        await new Promise(res => proxySrv.listen(0, '127.0.0.1', res));
        const proxyBase = `http://127.0.0.1:${proxySrv.address().port}`;
        try {
            // Spoofing leftmost IP must NOT bypass rate limit for rightmost IP 198.51.100.42
            const r1 = await fetch(`${proxyBase}/ip`, { headers: { 'X-Forwarded-For': '203.0.113.10, 198.51.100.42' } });
            assert.strictEqual(r1.status, 200);
            assert.strictEqual((await r1.json()).ip, '198.51.100.42');

            const r2 = await fetch(`${proxyBase}/ip`, { headers: { 'X-Forwarded-For': '203.0.113.99, 198.51.100.42' } });
            assert.strictEqual(r2.status, 200);

            const r3 = await fetch(`${proxyBase}/ip`, { headers: { 'X-Forwarded-For': '203.0.113.200, 198.51.100.42' } });
            assert.strictEqual(r3.status, 429, 'Spoofed leftmost XFF must not bypass 1-hop rate limit!');

            // Different real client IP gets its own independent bucket
            const rOther = await fetch(`${proxyBase}/ip`, { headers: { 'X-Forwarded-For': '198.51.100.77' } });
            assert.strictEqual(rOther.status, 200);
        } finally {
            proxySrv.close();
        }

        console.log('ALL PHASE 10C READINESS & STORAGE CONTRACT TESTS PASSED!');
    } finally {
        server.close();
        fs.rmSync(tmpDir, { recursive: true, force: true });
        for (const ext of ['', '-wal', '-shm']) if (fs.existsSync(TEST_DB + ext)) try { fs.unlinkSync(TEST_DB + ext); } catch (_) {}
    }
}

run().catch(err => {
    console.error(err);
    process.exit(1);
});
