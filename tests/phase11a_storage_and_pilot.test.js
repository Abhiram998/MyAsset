const assert = require('assert');
const fs = require('fs');
const path = require('path');

const {
    S3CompatibleStorageProvider,
    validateS3Endpoint,
    getStorageProvider
} = require('../server/services/storage.service');

async function run() {
    console.log('=== Phase 11A S3/R2 Private Storage Contract & Vercel Entry Tests ===');

    // 1. SSRF & TLS endpoint validation
    assert.throws(() => validateS3Endpoint('http://acct.r2.cloudflarestorage.com', true), /https/);
    assert.throws(() => validateS3Endpoint('https://169.254.169.254/latest/meta-data', true), /Disallowed/);
    assert.throws(() => validateS3Endpoint('https://10.0.0.5', true), /Disallowed/);
    assert.throws(() => validateS3Endpoint('https://192.168.1.1', true), /Disallowed/);
    assert.throws(() => validateS3Endpoint('https://127.0.0.1:9000', true), /Disallowed/);
    assert.throws(() => validateS3Endpoint('https://metadata.google.internal', true), /Disallowed/);
    assert.throws(() => validateS3Endpoint('https://user:pass@acct.r2.cloudflarestorage.com', true), /userinfo/);
    assert.throws(() => validateS3Endpoint('https://acct.r2.cloudflarestorage.com?x=1', true), /query/);
    assert.throws(() => validateS3Endpoint('https://[fd00::1]', true), /Disallowed/);
    assert.throws(() => validateS3Endpoint('https://[fe80::1]', true), /Disallowed/);
    assert.throws(() => validateS3Endpoint('https://[::ffff:127.0.0.1]', true), /Disallowed/);
    assert.throws(() => validateS3Endpoint('https://100.64.0.1', true), /Disallowed/);
    assert.strictEqual(validateS3Endpoint('https://acct123.r2.cloudflarestorage.com', true).hostname, 'acct123.r2.cloudflarestorage.com');

    // 2. Mock S3/R2 bucket with SigV4 header verification
    const objects = new Map();
    const seenAuth = [];
    const mockFetch = async (url, opts) => {
        assert.strictEqual(opts.redirect, 'error', 'S3 fetch must disable redirects to prevent SSRF!');
        seenAuth.push(opts.headers.Authorization);
        const key = url.replace(/^https:\/\/acct123\.r2\.cloudflarestorage\.com\/myasset-private\//, '');
        if (opts.method === 'PUT') {
            if (key.includes('fail-remote')) return { ok: false, status: 500 };
            objects.set(key, Buffer.from(opts.body));
            return { ok: true, status: 200 };
        }
        if (opts.method === 'GET') {
            if (!objects.has(key)) return { ok: false, status: 404 };
            const buf = objects.get(key);
            return { ok: true, status: 200, arrayBuffer: async () => buf };
        }
        if (opts.method === 'DELETE') {
            const existed = objects.delete(key);
            return { ok: existed, status: existed ? 204 : 404 };
        }
        return { ok: false, status: 405 };
    };

    const provider = new S3CompatibleStorageProvider({
        endpoint: 'https://acct123.r2.cloudflarestorage.com',
        bucket: 'myasset-private',
        accessKeyId: 'TESTKEYID123',
        secretAccessKey: 'TESTSECRETACCESSKEY456',
        region: 'auto',
        fetchImpl: mockFetch,
        providerName: 'R2'
    });

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const meta = await provider.putObject({ organizationId: 7, filename: 'proof.png', mimeType: 'image/png', buffer: png });
    assert.strictEqual(meta.provider, 'R2');
    assert.ok(meta.storage_key.startsWith('org_7/') && meta.storage_key.endsWith('.png'));
    assert.ok(!JSON.stringify(meta).includes('TESTSECRETACCESSKEY456'), 'Secret leaked in metadata!');
    assert.ok(!JSON.stringify(meta).includes('https://'), 'Public URL leaked in metadata!');
    assert.ok(seenAuth[0].startsWith('AWS4-HMAC-SHA256 Credential=TESTKEYID123/'));

    // Authorized read succeeds
    const got = await provider.getObject({ organizationId: 7, storageKey: meta.storage_key });
    assert.deepStrictEqual(got, png);

    // Cross-org read & traversal rejected BEFORE remote call
    const callsBefore = seenAuth.length;
    await assert.rejects(() => provider.getObject({ organizationId: 8, storageKey: meta.storage_key }), e => e.status === 403);
    await assert.rejects(() => provider.getObject({ organizationId: 7, storageKey: 'org_7/../org_8/secret.png' }), e => e.status === 403);
    await assert.rejects(() => provider.getObject({ organizationId: 7, storageKey: 'org_7\\evil.png' }), e => e.status === 403);
    assert.strictEqual(seenAuth.length, callsBefore, 'Unauthorized key must not trigger remote fetch!');

    // Missing object returns 404
    await assert.rejects(() => provider.getObject({ organizationId: 7, storageKey: 'org_7/does-not-exist.png' }), e => e.status === 404);

    // Cross-org delete denied; authorized delete removes object
    assert.strictEqual(await provider.deleteObject({ organizationId: 8, storageKey: meta.storage_key }), false);
    assert.strictEqual(await provider.deleteObject({ organizationId: 7, storageKey: meta.storage_key }), true);
    assert.strictEqual(await provider.deleteObject({ organizationId: 7, storageKey: meta.storage_key }), false);

    // Upload validation & network error handling
    await assert.rejects(() => provider.putObject({ organizationId: 7, filename: 'bad.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') }), e => e.status === 400);
    await assert.rejects(() => provider.putObject({ organizationId: 7, filename: 'empty.png', mimeType: 'image/png', buffer: Buffer.alloc(0) }), e => e.status === 400);
    await assert.rejects(() => provider.putObject({ organizationId: 7, filename: 'spoof.png', mimeType: 'image/png', buffer: Buffer.from('not-a-png') }), e => e.status === 400);

    const failingProvider = new S3CompatibleStorageProvider({
        endpoint: 'https://acct123.r2.cloudflarestorage.com',
        bucket: 'myasset-private',
        accessKeyId: 'K', secretAccessKey: 'S', region: 'auto',
        fetchImpl: async () => { throw new Error('network down'); }
    });
    await assert.rejects(() => failingProvider.putObject({ organizationId: 7, filename: 'p.png', mimeType: 'image/png', buffer: png }), e => e.status === 502);

    // 3. Factory selection checks
    const orig = { ...process.env };
    try {
        process.env.STORAGE_PROVIDER = 'r2';
        delete process.env.S3_ENDPOINT;
        delete process.env.R2_ENDPOINT;
        assert.strictEqual(getStorageProvider().name, 'UNCONFIGURED');

        process.env.S3_ENDPOINT = 'https://acct123.r2.cloudflarestorage.com';
        process.env.S3_BUCKET = 'myasset-private';
        process.env.S3_ACCESS_KEY_ID = 'K';
        process.env.S3_SECRET_ACCESS_KEY = 'S';
        assert.strictEqual(getStorageProvider().name, 'R2');

        process.env.STORAGE_PROVIDER = 'local';
        process.env.VERCEL = '1';
        assert.strictEqual(getStorageProvider().name, 'UNCONFIGURED');
    } finally {
        for (const k of ['STORAGE_PROVIDER', 'S3_ENDPOINT', 'R2_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'VERCEL']) {
            if (orig[k] === undefined) delete process.env[k];
            else process.env[k] = orig[k];
        }
    }

    // 4. Vercel routing sanity check
    const vercelCfg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../vercel.json'), 'utf8'));
    assert.ok(vercelCfg.rewrites.some(r => r.source === '/api/(.*)' && r.destination === '/api/index.js'));
    assert.ok(fs.existsSync(path.resolve(__dirname, '../api/index.js')));

    console.log('ALL PHASE 11A S3/R2 STORAGE & VERCEL COMPATIBILITY TESTS PASSED!');
}

run().catch(err => {
    console.error(err);
    process.exit(1);
});
