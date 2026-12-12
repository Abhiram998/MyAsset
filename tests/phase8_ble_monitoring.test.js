const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, 'phase8_ble.test.sqlite');
for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext);
}
process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase8_test_secret_with_sufficient_entropy_123456';

const { runMigrations, connect } = require('../server/db/database');
const app = require('../server/server');

async function run() {
    console.log('=== Phase 8 BLE Monitoring, Gateway Auth & Movement Exceptions Tests ===');
    await runMigrations();

    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const API = `http://127.0.0.1:${server.address().port}/api/v1`;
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
        Origin: `http://127.0.0.1:${server.address().port}`
    });
    const getHeaders = sess => ({ Cookie: cookieHeader(sess.jar) });

    async function registerOrg(name, email) {
        const res = await fetch(`${API}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${server.address().port}` },
            body: JSON.stringify({ companyName: name, firstName: 'Admin', lastName: name, email, password: 'Phase8StrongPassword!123' })
        });
        assert.strictEqual(res.status, 201);
        const data = await res.json();
        return { jar: extractCookies(res), user: data.user };
    }

    async function login(email) {
        const res = await fetch(`${API}/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${server.address().port}` },
            body: JSON.stringify({ email, password: 'Phase8StrongPassword!123' })
        });
        assert.strictEqual(res.status, 200);
        const data = await res.json();
        return { jar: extractCookies(res), user: data.user };
    }

    async function createUser(adminSess, email, roleName, firstName, lastName) {
        const res = await fetch(`${API}/users`, {
            method: 'POST', headers: mutHeaders(adminSess),
            body: JSON.stringify({ first_name: firstName, last_name: lastName, email, role_name: roleName, password: 'Phase8StrongPassword!123' })
        });
        assert.strictEqual(res.status, 201);
        return login(email);
    }

    try {
        const orgA = await registerOrg('Phase8OrgA', 'p8admin@orga.local');
        const orgB = await registerOrg('Phase8OrgB', 'p8admin@orgb.local');
        const ops1 = await createUser(orgA, 'p8ops@orga.local', 'OPERATIONS MANAGER', 'Ops', 'One');
        const sup1 = await createUser(orgA, 'p8sup@orga.local', 'SITE / CREW SUPERVISOR', 'Sup', 'One');
        const fw1 = await createUser(orgA, 'p8fw@orga.local', 'FIELD WORKER', 'Field', 'One');

        const loc = await (await fetch(`${API}/locations`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Hub A' }) })).json();
        const zone1 = await (await fetch(`${API}/zones`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ location_id: loc.id, name: 'Zone 1' }) })).json();
        const zone2 = await (await fetch(`${API}/zones`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ location_id: loc.id, name: 'Zone 2' }) })).json();
        await db.run('INSERT INTO employee_zones (employee_id, zone_id) VALUES (?, ?)', [sup1.user.employee_id, zone1.id]);

        const cat = await (await fetch(`${API}/categories`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Equipment' }) })).json();
        const asset = await (await fetch(`${API}/assets`, { method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Laser Level', asset_type_id: cat.id, zone_id: zone1.id, tag_id: 'LL-801' }) })).json();

        // 1. Only Admin can enroll gateways (Ops/FW -> 403)
        assert.strictEqual((await fetch(`${API}/ble/gateways`, {
            method: 'POST', headers: mutHeaders(ops1), body: JSON.stringify({ name: 'Bad GW', zone_id: zone1.id })
        })).status, 403);

        const gw1Res = await fetch(`${API}/ble/gateways`, {
            method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Zone 1 GW', zone_id: zone1.id })
        });
        assert.strictEqual(gw1Res.status, 201);
        const gw1 = await gw1Res.json();
        assert.ok(gw1.credential_token.startsWith('macgw_'));

        const gw2 = await (await fetch(`${API}/ble/gateways`, {
            method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Zone 2 GW', zone_id: zone2.id })
        })).json();

        // 2. Register BLE tag & enforce unique active ownership
        const tagRes = await fetch(`${API}/ble/tags`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ tag_identifier: 'IBEACON-801', tag_profile: 'IBEACON', asset_id: asset.id })
        });
        assert.strictEqual(tagRes.status, 201);
        assert.strictEqual((await fetch(`${API}/ble/tags`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ tag_identifier: 'IBEACON-801', tag_profile: 'IBEACON' })
        })).status, 409);

        // 3. Invalid gateway token -> 401
        assert.strictEqual((await fetch(`${API}/ble/ingest/heartbeat`, {
            method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer macgw_bad_token' },
            body: JSON.stringify({ scanner_status: 'OK' })
        })).status, 401);

        // 4. Valid heartbeat & normal observation in Zone 1 (no exception)
        const gw1Hdr = { 'Content-Type': 'application/json', Authorization: `Bearer ${gw1.credential_token}` };
        assert.strictEqual((await fetch(`${API}/ble/ingest/heartbeat`, {
            method: 'POST', headers: gw1Hdr, body: JSON.stringify({ scanner_status: 'OK' })
        })).status, 200);

        const obs1 = await (await fetch(`${API}/ble/ingest/observations`, {
            method: 'POST', headers: gw1Hdr,
            body: JSON.stringify({
                observations: [
                    { idempotency_key: 'o-1', tag_identifier: 'IBEACON-801', rssi: -58, observed_at: new Date().toISOString() },
                    { idempotency_key: 'o-bad-rssi', tag_identifier: 'IBEACON-801', rssi: 15, observed_at: new Date().toISOString() }
                ]
            })
        })).json();
        assert.strictEqual(obs1.accepted, 1);
        assert.strictEqual(obs1.rejected, 1);
        assert.strictEqual(obs1.exceptions_raised, 0);

        // Duplicate idempotency key ignored
        const obsDup = await (await fetch(`${API}/ble/ingest/observations`, {
            method: 'POST', headers: gw1Hdr,
            body: JSON.stringify({ observations: [{ idempotency_key: 'o-1', tag_identifier: 'IBEACON-801', rssi: -58 }] })
        })).json();
        assert.strictEqual(obsDup.duplicates, 1);

        // 5. Observed in Zone 2 WITHOUT authorized transfer -> raises UNEXPECTED_ZONE_OBSERVATION (deduplicated)
        const gw2Hdr = { 'Content-Type': 'application/json', Authorization: `Bearer ${gw2.credential_token}` };
        const obsUnexp1 = await (await fetch(`${API}/ble/ingest/observations`, {
            method: 'POST', headers: gw2Hdr,
            body: JSON.stringify({ observations: [{ idempotency_key: 'o-z2-1', tag_identifier: 'IBEACON-801', rssi: -68 }] })
        })).json();
        assert.strictEqual(obsUnexp1.exceptions_raised, 1);
        const obsUnexp2 = await (await fetch(`${API}/ble/ingest/observations`, {
            method: 'POST', headers: gw2Hdr,
            body: JSON.stringify({ observations: [{ idempotency_key: 'o-z2-2', tag_identifier: 'IBEACON-801', rssi: -66 }] })
        })).json();
        assert.strictEqual(obsUnexp2.exceptions_raised, 0); // Deduplicated!

        // Asset zone_id MUST NOT change from BLE observation alone!
        assert.strictEqual((await db.get('SELECT zone_id FROM assets WHERE id = ?', [asset.id])).zone_id, zone1.id);

        // Cross-org isolation
        assert.strictEqual((await (await fetch(`${API}/ble/gateways`, { headers: getHeaders(orgB) })).json()).length, 0);
        assert.strictEqual((await (await fetch(`${API}/ble/exceptions`, { headers: getHeaders(orgB) })).json()).length, 0);

        // Resolve exception
        const excs = await (await fetch(`${API}/ble/exceptions`, { headers: getHeaders(ops1) })).json();
        assert.strictEqual(excs.length, 1);
        assert.strictEqual((await fetch(`${API}/ble/exceptions/${excs[0].id}/resolve`, {
            method: 'POST', headers: mutHeaders(ops1), body: JSON.stringify({ notes: 'Verified physically' })
        })).status, 200);

        // 6. Revoked gateway credential immediately rejected (401)
        assert.strictEqual((await fetch(`${API}/ble/gateways/${gw1.gateway.id}/revoke`, {
            method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ reason: 'Decommissioned' })
        })).status, 200);
        assert.strictEqual((await fetch(`${API}/ble/ingest/heartbeat`, {
            method: 'POST', headers: gw1Hdr, body: JSON.stringify({ scanner_status: 'OK' })
        })).status, 401);

        // 7. Field Worker cannot enroll/revoke/list gateways (403)
        assert.strictEqual((await fetch(`${API}/ble/gateways`, { headers: getHeaders(fw1) })).status, 403);

        // 8. Final Quality Review: Rotation invalidates old token, authorized transfer suppresses false exception,
        //    stale buffered observation does not overwrite newer last_seen_at, concurrent duplicate ingestion
        const oldGw2Hdr = gw2Hdr;
        const rot = await (await fetch(`${API}/ble/gateways/${gw2.gateway.id}/rotate`, {
            method: 'POST', headers: mutHeaders(orgA)
        })).json();
        assert.ok(rot.credential_token && rot.credential_token !== gw2.credential_token);
        assert.strictEqual((await fetch(`${API}/ble/ingest/heartbeat`, {
            method: 'POST', headers: oldGw2Hdr, body: JSON.stringify({ scanner_status: 'OK' })
        })).status, 401);
        const newGw2Hdr = { 'Content-Type': 'application/json', Authorization: `Bearer ${rot.credential_token}` };
        assert.strictEqual((await fetch(`${API}/ble/ingest/heartbeat`, {
            method: 'POST', headers: newGw2Hdr, body: JSON.stringify({ scanner_status: 'OK' })
        })).status, 200);

        // Authorized transfer Zone 1 -> Zone 2 suppresses false UNEXPECTED_ZONE_OBSERVATION
        const tr = await (await fetch(`${API}/transfers`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ asset_id: asset.id, destination_zone_id: zone2.id, reason: 'Planned move' })
        })).json();
        await fetch(`${API}/transfers/${tr.id}/approve`, { method: 'POST', headers: mutHeaders(ops1), body: JSON.stringify({}) });

        const newerTs = new Date().toISOString();
        const obsAuth = await (await fetch(`${API}/ble/ingest/observations`, {
            method: 'POST', headers: newGw2Hdr,
            body: JSON.stringify({ observations: [{ idempotency_key: 'o-auth-tr', tag_identifier: 'IBEACON-801', rssi: -61, observed_at: newerTs }] })
        })).json();
        assert.strictEqual(obsAuth.accepted, 1);
        assert.strictEqual(obsAuth.exceptions_raised, 0);

        // Stale buffered observation must NOT overwrite newer last_seen_at
        const staleTs = new Date(Date.now() - 3600000).toISOString();
        await fetch(`${API}/ble/ingest/observations`, {
            method: 'POST', headers: newGw2Hdr,
            body: JSON.stringify({ observations: [{ idempotency_key: 'o-stale-1', tag_identifier: 'IBEACON-801', rssi: -85, observed_at: staleTs }] })
        });
        const tagCheck = await db.get('SELECT last_seen_at, last_rssi FROM ble_tags WHERE tag_identifier = ?', ['IBEACON-801']);
        assert.strictEqual(tagCheck.last_seen_at, newerTs);
        assert.strictEqual(tagCheck.last_rssi, -61);

        // Concurrent duplicate observation ingestion -> accepted + duplicates === 2, accepted === 1
        const [cd1, cd2] = await Promise.all([
            fetch(`${API}/ble/ingest/observations`, {
                method: 'POST', headers: newGw2Hdr,
                body: JSON.stringify({ observations: [{ idempotency_key: 'o-conc-dup', tag_identifier: 'IBEACON-801', rssi: -60, observed_at: new Date().toISOString() }] })
            }).then(r => r.json()),
            fetch(`${API}/ble/ingest/observations`, {
                method: 'POST', headers: newGw2Hdr,
                body: JSON.stringify({ observations: [{ idempotency_key: 'o-conc-dup', tag_identifier: 'IBEACON-801', rssi: -60, observed_at: new Date().toISOString() }] })
            }).then(r => r.json())
        ]);
        assert.strictEqual(cd1.accepted + cd2.accepted, 1);

        console.log('ALL PHASE 8 BLE MONITORING & GATEWAY TESTS PASSED!');
    } finally {
        server.close();
        try { db.close(); } catch (_) {}
        for (const ext of ['', '-wal', '-shm']) {
            if (fs.existsSync(TEST_DB + ext)) {
                try { fs.unlinkSync(TEST_DB + ext); } catch (_) {}
            }
        }
    }
}

run().catch(err => {
    console.error(err);
    process.exit(1);
});
