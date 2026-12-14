const assert = require('assert');
const { isV2IsolatedStaging, resolvePgConnectionString, resolveCookieSecretRaw } = require('../server/config/envIsolation');
const { getJwtSecret } = require('../server/config/auth.config');
const { getDatabaseMode } = require('../server/db/database');

function withEnv(vars, fn) {
    const keys = [
        'MYASSET_V2_STAGING', 'MYASSET_V2_POSTGRES_URL', 'MYASSET_V2_COOKIE_SECRET',
        'VERCEL_ENV', 'VERCEL_GIT_COMMIT_REF', 'NODE_ENV', 'DB_CLIENT', 'USE_POSTGRES',
        'POSTGRES_URL', 'DATABASE_URL', 'COOKIE_SECRET'
    ];
    const backup = {};
    for (const k of keys) backup[k] = process.env[k];
    try {
        for (const k of keys) delete process.env[k];
        for (const [k, v] of Object.entries(vars)) {
            if (v !== undefined) process.env[k] = v;
        }
        return fn();
    } finally {
        for (const k of keys) {
            if (backup[k] === undefined) delete process.env[k];
            else process.env[k] = backup[k];
        }
    }
}

console.log('=== Phase 11B V2 Environment Isolation Security Tests ===');

const V1_PG = 'postgresql://v1user:v1pass@v1host.example.com:5432/v1db?sslmode=require';
const V1_COOKIE = 'legacy_v1_cookie_secret_value_should_never_be_used_in_v2_staging_12345';
const V2_PG = 'postgresql://v2user:v2pass@v2host.example.com:5432/v2db?sslmode=require';
const V2_COOKIE = 'isolated_v2_staging_cookie_secret_minimum_32_characters_random_12345';

// 1-2 & 5. Explicit MYASSET_V2_STAGING=true selects V2 vars even when V1 vars are present
withEnv({
    MYASSET_V2_STAGING: 'true',
    MYASSET_V2_POSTGRES_URL: V2_PG,
    MYASSET_V2_COOKIE_SECRET: V2_COOKIE,
    POSTGRES_URL: V1_PG,
    DATABASE_URL: V1_PG,
    COOKIE_SECRET: V1_COOKIE
}, () => {
    assert.strictEqual(isV2IsolatedStaging(), true);
    assert.strictEqual(getDatabaseMode(), 'postgres');
    assert.strictEqual(resolvePgConnectionString(), V2_PG);
    assert.strictEqual(resolveCookieSecretRaw(), V2_COOKIE);
    assert.strictEqual(getJwtSecret(), V2_COOKIE);
});

// 3. Missing MYASSET_V2_POSTGRES_URL fails closed even when V1 POSTGRES_URL/DATABASE_URL exist
withEnv({
    MYASSET_V2_STAGING: 'true',
    MYASSET_V2_COOKIE_SECRET: V2_COOKIE,
    POSTGRES_URL: V1_PG,
    DATABASE_URL: V1_PG
}, () => {
    assert.throws(() => resolvePgConnectionString(), /MYASSET_V2_POSTGRES_URL.*forbidden/i);
    assert.throws(() => getDatabaseMode(), /MYASSET_V2_POSTGRES_URL.*forbidden/i);
});

// 4. Missing MYASSET_V2_COOKIE_SECRET fails closed even when V1 COOKIE_SECRET exists
withEnv({
    MYASSET_V2_STAGING: 'true',
    MYASSET_V2_POSTGRES_URL: V2_PG,
    COOKIE_SECRET: V1_COOKIE
}, () => {
    assert.throws(() => resolveCookieSecretRaw(), /MYASSET_V2_COOKIE_SECRET.*forbidden/i);
    assert.throws(() => getJwtSecret(), /MYASSET_V2_COOKIE_SECRET.*forbidden/i);
});

// 6. Invalid MYASSET_V2_STAGING fails safely; short/placeholder V2 secret fails in staging
withEnv({
    MYASSET_V2_STAGING: 'invalid-bool',
    POSTGRES_URL: V1_PG,
    COOKIE_SECRET: V1_COOKIE
}, () => {
    assert.throws(() => isV2IsolatedStaging(), /Invalid MYASSET_V2_STAGING/i);
});
withEnv({
    MYASSET_V2_STAGING: 'true',
    MYASSET_V2_POSTGRES_URL: V2_PG,
    MYASSET_V2_COOKIE_SECRET: 'too_short'
}, () => {
    assert.throws(() => getJwtSecret(), /at least 32 characters/i);
});

// 7. VERCEL_ENV=preview WITHOUT MYASSET_V2_STAGING still blocks V1 fallback
withEnv({
    VERCEL_ENV: 'preview',
    POSTGRES_URL: V1_PG,
    COOKIE_SECRET: V1_COOKIE
}, () => {
    assert.strictEqual(isV2IsolatedStaging(), true);
    assert.throws(() => resolvePgConnectionString(), /MYASSET_V2_POSTGRES_URL/i);
    assert.throws(() => getJwtSecret(), /MYASSET_V2_COOKIE_SECRET/i);
});

// 8. VERCEL_GIT_COMMIT_REF=v2-dev WITHOUT VERCEL_ENV=preview still blocks V1 fallback
withEnv({
    VERCEL_GIT_COMMIT_REF: 'v2-dev',
    POSTGRES_URL: V1_PG,
    COOKIE_SECRET: V1_COOKIE
}, () => {
    assert.strictEqual(isV2IsolatedStaging(), true);
    assert.throws(() => resolvePgConnectionString(), /MYASSET_V2_POSTGRES_URL/i);
    assert.throws(() => getJwtSecret(), /MYASSET_V2_COOKIE_SECRET/i);
});

// 9. Production behavior (non-staging) preserves POSTGRES_URL & COOKIE_SECRET
withEnv({
    NODE_ENV: 'production',
    VERCEL_ENV: 'production',
    VERCEL_GIT_COMMIT_REF: 'main',
    POSTGRES_URL: V1_PG,
    COOKIE_SECRET: V1_COOKIE
}, () => {
    assert.strictEqual(isV2IsolatedStaging(), false);
    assert.strictEqual(getDatabaseMode(), 'postgres');
    assert.strictEqual(resolvePgConnectionString(), V1_PG);
    assert.strictEqual(getJwtSecret(), V1_COOKIE);
});

// 10. Local SQLite & local PG test behavior unchanged
withEnv({
    NODE_ENV: 'test',
    COOKIE_SECRET: 'local_dev_secret'
}, () => {
    assert.strictEqual(isV2IsolatedStaging(), false);
    assert.strictEqual(getDatabaseMode(), 'sqlite');
    assert.strictEqual(getJwtSecret(), 'local_dev_secret');
});

console.log('ALL 10 PHASE 11B V2 ENVIRONMENT ISOLATION SECURITY TESTS PASSED!');
