const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, 'phase11b_ble_simulator.test.sqlite');
for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext);
}
process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase11b_simulator_test_secret_with_entropy_123456';
delete process.env.VERCEL_ENV;
delete process.env.VERCEL_GIT_COMMIT_REF;
delete process.env.MYASSET_V2_STAGING;
process.env.MYASSET_ALLOW_STAGING_SIMULATOR = 'true';

const { runMigrations, connect } = require('../server/db/database');
const app = require('../server/server');

async function run() {
    console.log('=== Phase 11B Staging BLE Simulator Security & E2E Tests ===');
    await runMigrations();

    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const API = `http://127.0.0.1:${port}/api/v1`;
    const db = connect();

    function extractCookies(res) {
        const setCookie = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
        const jar = {};
        for (const c of setCookie) {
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

    async function registerOrg(name, email) {
        const res = await fetch(`${API}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
            body: JSON.stringify({ companyName: name, firstName: 'Admin', lastName: 'User', email, password: 'Password123!' })
        });
        assert.strictEqual(res.status, 201);
        return { jar: extractCookies(res), user: (await res.json()).user };
    }

    try {
        const orgA = await registerOrg('SimOrgA', 'admin_sim_a@example.com');
        const orgB = await registerOrg('SimOrgB', 'admin_sim_b@example.com');

        // Create a non-admin Field Worker in Org A
        const fwRole = await db.get("SELECT id FROM roles WHERE name = 'FIELD WORKER'");
        assert(fwRole && fwRole.id, 'FIELD WORKER role must exist');
        const fwCreate = await fetch(`${API}/users`, {
            method: 'POST',
            headers: mutHeaders(orgA),
            body: JSON.stringify({ first_name: 'Field', last_name: 'Worker', email: 'fw_sim_a@example.com', password: 'Password123!', role_id: fwRole.id })
        });
        assert.strictEqual(fwCreate.status, 201);
        const fwLogin = await fetch(`${API}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
            body: JSON.stringify({ email: 'fw_sim_a@example.com', password: 'Password123!' })
        });
        assert.strictEqual(fwLogin.status, 200);
        const fwSess = { jar: extractCookies(fwLogin) };

        // Setup Location, Zones A & B, Asset, Gateways A & B, Tag in Org A
        const locA = await (await fetch(`${API}/locations`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Sim Campus' }) })).json();
        const zA = await (await fetch(`${API}/zones`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ location_id: locA.id, name: 'Zone A' }) })).json();
        const zB = await (await fetch(`${API}/zones`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ location_id: locA.id, name: 'Zone B' }) })).json();
        const catA = await (await fetch(`${API}/categories`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'IT Equipment' }) })).json();
        const assetA = await (await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Demo Laptop 001', asset_type_id: catA.id, zone_id: zA.id, tag_id: 'LAPTOP-001' })
        })).json();
        const gwA = await (await fetch(`${API}/ble/gateways`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Sim-GW-ZoneA', zone_id: zA.id })
        })).json();
        const gwB = await (await fetch(`${API}/ble/gateways`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Sim-GW-ZoneB', zone_id: zB.id })
        })).json();
        const tagReg = await fetch(`${API}/ble/tags`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ tag_identifier: 'MFG:FFFF:010203040506', asset_id: assetA.id })
        });
        assert.strictEqual(tagReg.status, 201);

        // 1. Unauthenticated access rejected
        const unauthStatus = await fetch(`${API}/ble/simulator/status`);
        assert.strictEqual(unauthStatus.status, 401);
        const unauthPost = await fetch(`${API}/ble/simulator/observe`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
            body: JSON.stringify({ gateway_id: gwA.gateway.id, tag_identifier: 'MFG:FFFF:010203040506' })
        });
        assert.strictEqual(unauthPost.status, 401);

        // 2. Non-Admin role rejected
        const fwStatus = await fetch(`${API}/ble/simulator/status`, { headers: getHeaders(fwSess) });
        assert.strictEqual(fwStatus.status, 403);
        const fwPost = await fetch(`${API}/ble/simulator/observe`, {
            method: 'POST',
            headers: mutHeaders(fwSess),
            body: JSON.stringify({ gateway_id: gwA.gateway.id, tag_identifier: 'MFG:FFFF:010203040506' })
        });
        assert.strictEqual(fwPost.status, 403);

        // 3. Cross-tenant isolation: Org B Admin cannot use Org A gateway or tag
        const crossGw = await fetch(`${API}/ble/simulator/observe`, {
            method: 'POST',
            headers: mutHeaders(orgB),
            body: JSON.stringify({ gateway_id: gwA.gateway.id, tag_identifier: 'MFG:FFFF:010203040506' })
        });
        assert.strictEqual(crossGw.status, 404);

        // 4. Production disablement: VERCEL_ENV=production disables simulator even if MYASSET_ALLOW_STAGING_SIMULATOR=true
        process.env.VERCEL_ENV = 'production';
        const prodStatus = await (await fetch(`${API}/ble/simulator/status`, { headers: getHeaders(orgA) })).json();
        assert.strictEqual(prodStatus.enabled, false);
        const prodPost = await fetch(`${API}/ble/simulator/observe`, {
            method: 'POST',
            headers: mutHeaders(orgA),
            body: JSON.stringify({ gateway_id: gwA.gateway.id, tag_identifier: 'MFG:FFFF:010203040506' })
        });
        assert.strictEqual(prodPost.status, 403);
        delete process.env.VERCEL_ENV;

        // Also disabled when MYASSET_ALLOW_STAGING_SIMULATOR is unset and not in V2 staging
        delete process.env.MYASSET_ALLOW_STAGING_SIMULATOR;
        const offStatus = await (await fetch(`${API}/ble/simulator/status`, { headers: getHeaders(orgA) })).json();
        assert.strictEqual(offStatus.enabled, false);
        const offPost = await fetch(`${API}/ble/simulator/observe`, {
            method: 'POST',
            headers: mutHeaders(orgA),
            body: JSON.stringify({ gateway_id: gwA.gateway.id, tag_identifier: 'MFG:FFFF:010203040506' })
        });
        assert.strictEqual(offPost.status, 403);

        // 4b. MYASSET_V2_DEMO_MODE=true alone in production MUST NOT enable simulator
        const { isStagingDemoSimulatorEnabled } = require('../server/config/envIsolation');
        process.env.VERCEL_ENV = 'production';
        process.env.MYASSET_V2_DEMO_MODE = 'true';
        assert.strictEqual(isStagingDemoSimulatorEnabled(), false);

        // 4c. V1 Production host (myasset.vercel.app) MUST NEVER enable simulator even with all flags
        process.env.VERCEL_PROJECT_PRODUCTION_URL = 'myasset.vercel.app';
        process.env.MYASSET_V2_STAGING = 'true';
        process.env.MYASSET_V2_POSTGRES_URL = 'postgresql://demo:pass@ep-demo.neon.tech/neondb_demo?sslmode=require';
        process.env.MYASSET_V2_COOKIE_SECRET = process.env.COOKIE_SECRET;
        assert.strictEqual(isStagingDemoSimulatorEnabled(), false);

        // 4d. Separate demo project (myasset-v2-demo.vercel.app) WITH full isolated V2 config enables simulator
        process.env.VERCEL_PROJECT_PRODUCTION_URL = 'myasset-v2-demo.vercel.app';
        assert.strictEqual(isStagingDemoSimulatorEnabled(), true);

        // Clean up demo env overrides before remaining tests
        delete process.env.VERCEL_ENV;
        delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
        delete process.env.MYASSET_V2_DEMO_MODE;
        delete process.env.MYASSET_V2_STAGING;
        delete process.env.MYASSET_V2_POSTGRES_URL;
        delete process.env.MYASSET_V2_COOKIE_SECRET;

        // 4e. Public registration disablement
        const cfgEnabled = await (await fetch(`${API}/auth/config`)).json();
        assert.strictEqual(cfgEnabled.registrationEnabled, true);
        process.env.MYASSET_DISABLE_PUBLIC_REGISTRATION = 'true';
        const cfgDisabled = await (await fetch(`${API}/auth/config`)).json();
        assert.strictEqual(cfgDisabled.registrationEnabled, false);
        const regBlocked = await fetch(`${API}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
            body: JSON.stringify({ companyName: 'BlockedOrg', firstName: 'A', lastName: 'B', email: 'blocked@example.com', password: 'Password123!' })
        });
        assert.strictEqual(regBlocked.status, 403);
        delete process.env.MYASSET_DISABLE_PUBLIC_REGISTRATION;

        // Re-enable for staging simulator flow
        process.env.MYASSET_ALLOW_STAGING_SIMULATOR = 'true';
        const onStatus = await (await fetch(`${API}/ble/simulator/status`, { headers: getHeaders(orgA) })).json();
        assert.strictEqual(onStatus.enabled, true);

        // 5. Zone A simulation -> DETECTED, 0 exceptions, no gateway token leaked
        const simARes = await fetch(`${API}/ble/simulator/observe`, {
            method: 'POST',
            headers: mutHeaders(orgA),
            body: JSON.stringify({ gateway_id: gwA.gateway.id, tag_identifier: 'MFG:FFFF:010203040506', rssi: -48 })
        });
        assert.strictEqual(simARes.status, 200);
        const simABody = await simARes.json();
        assert.strictEqual(simABody.simulated, true);
        assert.strictEqual(simABody.accepted, 1);
        assert.strictEqual(simABody.exceptions_raised, 0);
        const simAText = JSON.stringify(simABody);
        assert(!simAText.includes('macgw_'), 'Simulator response must never expose gateway token');
        assert(!simAText.includes('credential_hash'), 'Simulator response must never expose credential hash');

        const tagsAfterA = await (await fetch(`${API}/ble/tags`, { headers: getHeaders(orgA) })).json();
        assert.strictEqual(tagsAfterA[0].detection_status, 'DETECTED');

        // 6. Zone B simulation -> raises 1 UNEXPECTED_ZONE_OBSERVATION
        const simB1 = await (await fetch(`${API}/ble/simulator/observe`, {
            method: 'POST',
            headers: mutHeaders(orgA),
            body: JSON.stringify({ gateway_id: gwB.gateway.id, tag_identifier: 'MFG:FFFF:010203040506', rssi: -58 })
        })).json();
        assert.strictEqual(simB1.accepted, 1);
        assert.strictEqual(simB1.exceptions_raised, 1);

        // 7. Repeat Zone B simulation -> deduplicated (exceptions_raised === 0)
        const simB2 = await (await fetch(`${API}/ble/simulator/observe`, {
            method: 'POST',
            headers: mutHeaders(orgA),
            body: JSON.stringify({ gateway_id: gwB.gateway.id, tag_identifier: 'MFG:FFFF:010203040506', rssi: -59 })
        })).json();
        assert.strictEqual(simB2.accepted, 1);
        assert.strictEqual(simB2.exceptions_raised, 0);

        const excs = await (await fetch(`${API}/ble/exceptions`, { headers: getHeaders(orgA) })).json();
        const openExcs = excs.filter(e => e.status === 'OPEN' && e.exception_type === 'UNEXPECTED_ZONE_OBSERVATION');
        assert.strictEqual(openExcs.length, 1);

        // 8. Resolve exception via normal UI endpoint
        const resExc = await fetch(`${API}/ble/exceptions/${openExcs[0].id}/resolve`, {
            method: 'POST',
            headers: mutHeaders(orgA),
            body: JSON.stringify({ notes: 'Verified in staging simulator test' })
        });
        assert.strictEqual(resExc.status, 200);
        assert.strictEqual((await resExc.json()).status, 'RESOLVED');

        console.log('ALL PHASE 11B BLE SIMULATOR SECURITY & E2E TESTS PASSED!');
    } finally {
        server.close();
        try { db.close(); } catch (_) {}
        for (const ext of ['', '-wal', '-shm']) {
            try { if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext); } catch (_) {}
        }
    }
}

run().catch(err => {
    console.error(err);
    process.exit(1);
});
