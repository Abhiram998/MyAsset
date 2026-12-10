const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const express = require('express');
const cookieParser = require('cookie-parser');

const testDbPath = path.join(__dirname, 'phase1_6_test.sqlite');
if (fs.existsSync(testDbPath)) fs.unlinkSync(testDbPath);
process.env.DB_PATH = testDbPath;
process.env.COOKIE_SECRET = 'test-secret-key-at-least-32-chars-long-1234';
process.env.NODE_ENV = 'test';

const { connect, runMigrations } = require('../server/db/database');
const app = require('../server/server');

function parseCookies(setCookieHeaders = []) {
    const jar = {};
    for (const raw of setCookieHeaders) {
        const [pair] = raw.split(';');
        const eq = pair.indexOf('=');
        if (eq > 0) jar[pair.slice(0, eq).trim()] = decodeURIComponent(pair.slice(eq + 1).trim());
    }
    return jar;
}

async function reqJson(baseUrl, method, urlPath, body, cookies = {}) {
    const headers = { 'Content-Type': 'application/json' };
    const cookieStr = Object.entries(cookies).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; ');
    if (cookieStr) headers['Cookie'] = cookieStr;
    if (cookies.csrf_token && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
        headers['X-CSRF-Token'] = cookies.csrf_token;
    }
    const res = await fetch(`${baseUrl}${urlPath}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch (_) {}
    return { status: res.status, json, cookies: parseCookies(res.headers.getSetCookie ? res.headers.getSetCookie() : []) };
}

async function run() {
    console.log('=== Phase 1.6 Database Reliability & Migration Tests ===');

    // 1. V1-to-V2 migration preserving existing data (run on a separate temp DB first)
    const v1DbPath = path.join(__dirname, 'phase1_6_v1_upgrade.sqlite');
    if (fs.existsSync(v1DbPath)) fs.unlinkSync(v1DbPath);
    const v1Db = new Database(v1DbPath);
    v1Db.exec(`
        CREATE TABLE migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, applied_at DATETIME DEFAULT CURRENT_TIMESTAMP);
    `);
    const m001 = fs.readFileSync(path.join(__dirname, '../server/db/migrations/001_initial_schema.sql'), 'utf8');
    const m002 = fs.readFileSync(path.join(__dirname, '../server/db/migrations/002_schema_enhancements.sql'), 'utf8');
    v1Db.exec(m001);
    v1Db.exec(m002);
    v1Db.prepare("INSERT INTO migrations (name) VALUES ('001_initial_schema.sql'), ('002_schema_enhancements.sql')").run();
    v1Db.prepare("INSERT INTO roles (name) VALUES ('ADMIN')").run();
    v1Db.prepare("INSERT INTO organizations (name) VALUES ('Legacy V1 Org')").run();
    v1Db.prepare("INSERT INTO users (organization_id, email, password_hash, role_id) VALUES (1, 'v1@legacy.test', 'hash', 1)").run();
    const m003 = fs.readFileSync(path.join(__dirname, '../server/db/migrations/003_phase1_auth_and_roles.sql'), 'utf8');
    v1Db.exec(m003);
    v1Db.prepare("INSERT INTO migrations (name) VALUES ('003_phase1_auth_and_roles.sql')").run();

    const preservedOrg = v1Db.prepare("SELECT * FROM organizations WHERE name = 'Legacy V1 Org'").get();
    const preservedUser = v1Db.prepare("SELECT * FROM users WHERE email = 'v1@legacy.test'").get();
    const roleCount = v1Db.prepare('SELECT COUNT(*) as cnt FROM roles').get().cnt;
    assert(preservedOrg && preservedOrg.name === 'Legacy V1 Org', 'V1 org preserved across migration');
    assert(preservedUser && preservedUser.is_active === 1 && preservedUser.token_version === 1, 'V1 user preserved with new defaults');
    assert(roleCount === 5, 'All 5 roles present after V1->V2 migration');
    v1Db.close();
    fs.unlinkSync(v1DbPath);
    console.log('✅ V1-to-V2 migration preserved existing data and applied new schema cleanly');

    // 2. Clean migration on fresh SQLite DB
    await runMigrations();
    const db = connect();
    const roles = await db.all('SELECT name FROM roles');
    assert(roles.length === 5, 'Fresh DB should have 5 roles');

    // 3. Failed async transaction rollback
    await db.run("INSERT INTO organizations (name) VALUES ('Tx Org')");
    const txOrg = await db.get("SELECT id FROM organizations WHERE name = 'Tx Org'");
    await db.run("INSERT INTO asset_types (organization_id, name) VALUES (?, 'Tools')", [txOrg.id]);
    const txType = await db.get('SELECT id FROM asset_types WHERE organization_id = ?', [txOrg.id]);

    const failingTx = db.transaction(async () => {
        await db.run(
            "INSERT INTO assets (organization_id, asset_type_id, name, tag_id, status) VALUES (?, ?, 'Rollback Drill', 'RB-001', 'AVAILABLE')",
            [txOrg.id, txType.id]
        );
        throw new Error('Simulated failure mid-transaction');
    });
    await assert.rejects(() => failingTx(), /Simulated failure/);
    const rolledBack = await db.get("SELECT * FROM assets WHERE tag_id = 'RB-001'");
    assert(!rolledBack, 'Failed async transaction must roll back inserted asset');

    // 4. Serialized concurrent async transactions do not throw SQLite nested-BEGIN error
    const txA = db.transaction(async () => {
        await new Promise((r) => setTimeout(r, 15));
        await db.run(
            "INSERT INTO assets (organization_id, asset_type_id, name, tag_id, status) VALUES (?, ?, 'Concurrent A', 'CC-A', 'AVAILABLE')",
            [txOrg.id, txType.id]
        );
        return 'A';
    });
    const txB = db.transaction(async () => {
        await new Promise((r) => setTimeout(r, 5));
        await db.run(
            "INSERT INTO assets (organization_id, asset_type_id, name, tag_id, status) VALUES (?, ?, 'Concurrent B', 'CC-B', 'AVAILABLE')",
            [txOrg.id, txType.id]
        );
        return 'B';
    });
    const [resA, resB] = await Promise.all([txA(), txB()]);
    assert.strictEqual(resA, 'A');
    assert.strictEqual(resB, 'B');
    console.log('✅ Async SQLite transaction rollback & serialization passed');

    // 5. Concurrent checkout race condition test via Express API
    const server = await new Promise((resolve) => {
        const s = app.listen(0, () => resolve(s));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    try {
        const reg = await reqJson(baseUrl, 'POST', '/api/v1/auth/register', {
            companyName: 'Race Test Org',
            firstName: 'Race',
            lastName: 'Admin',
            email: 'admin@race.test',
            password: 'RacePassword123!'
        });
        assert.strictEqual(reg.status, 201);
        const jar = reg.cookies;

        const zoneRes = await reqJson(baseUrl, 'POST', '/api/v1/zones', {
            name: 'Race Zone',
            location_name: 'Race HQ'
        }, jar);
        assert.strictEqual(zoneRes.status, 201);

        const emp1 = await reqJson(baseUrl, 'POST', '/api/v1/employees', {
            first_name: 'Worker', last_name: 'One', role_name: 'FIELD WORKER', zone_ids: [zoneRes.json.id]
        }, jar);
        const emp2 = await reqJson(baseUrl, 'POST', '/api/v1/employees', {
            first_name: 'Worker', last_name: 'Two', role_name: 'FIELD WORKER', zone_ids: [zoneRes.json.id]
        }, jar);
        assert.strictEqual(emp1.status, 201);
        assert.strictEqual(emp2.status, 201);

        const typesRes = await reqJson(baseUrl, 'GET', '/api/v1/assets/types', null, jar);
        const assetRes = await reqJson(baseUrl, 'POST', '/api/v1/assets', {
            name: 'Shared Laser',
            tag_id: 'RACE-001',
            asset_type_id: typesRes.json[0].id,
            zone_id: zoneRes.json.id
        }, jar);
        assert.strictEqual(assetRes.status, 201);

        // Concurrent checkout attempts for the SAME asset
        const [co1, co2] = await Promise.all([
            reqJson(baseUrl, 'POST', '/api/v1/assignments/checkout', {
                asset_id: assetRes.json.id, employee_id: emp1.json.id
            }, jar),
            reqJson(baseUrl, 'POST', '/api/v1/assignments/checkout', {
                asset_id: assetRes.json.id, employee_id: emp2.json.id
            }, jar)
        ]);
        const statuses = [co1.status, co2.status].sort();
        assert.deepStrictEqual(statuses, [201, 409], `Expected one 201 and one 409, got ${statuses}`);

        const activeAssignments = await db.all('SELECT * FROM assignments WHERE asset_id = ? AND returned_at IS NULL', [assetRes.json.id]);
        assert.strictEqual(activeAssignments.length, 1, 'Exactly 1 active assignment must exist');

        // 6. Role-scoped zone-utilization report query
        const utilRes = await reqJson(baseUrl, 'GET', '/api/v1/reports/zone-utilization', null, jar);
        assert.strictEqual(utilRes.status, 200, 'zone-utilization report should return 200');
        assert(Array.isArray(utilRes.json), 'zone-utilization should return array');

        console.log('✅ Concurrent checkout race protection & zone-utilization query passed');

        // 7. SQLite / PostgreSQL schema parity static check
        const sqliteSql = fs.readdirSync(path.join(__dirname, '../server/db/migrations'))
            .filter((f) => f.endsWith('.sql'))
            .map((f) => fs.readFileSync(path.join(__dirname, '../server/db/migrations', f), 'utf8'))
            .join('\n');
        const pgSql = fs.readdirSync(path.join(__dirname, '../server/db/migrations_pg'))
            .filter((f) => f.endsWith('.sql'))
            .map((f) => fs.readFileSync(path.join(__dirname, '../server/db/migrations_pg', f), 'utf8'))
            .join('\n');
        for (const tbl of ['organizations', 'roles', 'users', 'employees', 'assets', 'assignments', 'tasks', 'maintenance_schedules', 'alerts', 'activity']) {
            assert(new RegExp(`CREATE TABLE\\s+(?:IF NOT EXISTS\\s+)?${tbl}\\b`, 'i').test(sqliteSql), `SQLite missing table ${tbl}`);
            assert(new RegExp(`CREATE TABLE\\s+(?:IF NOT EXISTS\\s+)?${tbl}\\b`, 'i').test(pgSql), `PostgreSQL missing table ${tbl}`);
        }
        console.log('✅ SQLite and PostgreSQL schema parity check passed');
    } finally {
        server.close();
    }
}

run().then(() => {
    try { fs.unlinkSync(testDbPath); } catch (_) {}
    process.exit(0);
}).catch((err) => {
    console.error('❌ Phase 1.6 test failed:', err);
    process.exit(1);
});
