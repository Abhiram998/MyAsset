const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawnSync, spawn } = require('child_process');

function runPyAsync(py, code) {
    return new Promise((resolve) => {
        const child = spawn(py, ['-c', code], { encoding: 'utf8' });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', d => { stdout += d.toString(); });
        child.stderr.on('data', d => { stderr += d.toString(); });
        child.on('close', status => resolve({ status, stdout, stderr }));
    });
}

const TEST_DB = path.join(__dirname, 'phase10a_gw_e2e.test.sqlite');
const PY_BUF = path.join(__dirname, 'phase10a_py_buf.test.sqlite');
for (const f of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm', PY_BUF, PY_BUF + '-wal', PY_BUF + '-shm']) {
    if (fs.existsSync(f)) fs.unlinkSync(f);
}

process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase10a_gw_e2e_secret_with_entropy_1234567890';

const { runMigrations, connect } = require('../server/db/database');
const app = require('../server/server');

function findPython() {
    const candidates = [
        'C:\\Users\\Abhi\\AppData\\Local\\Programs\\Python\\Python312\\python.exe',
        'python',
        'python3'
    ];
    for (const c of candidates) {
        if (c.includes('\\') && !fs.existsSync(c)) continue;
        const r = spawnSync(c, ['--version'], { encoding: 'utf8' });
        if (r.status === 0) return c;
    }
    throw new Error('Python 3 executable not found');
}

async function run() {
    console.log('=== Phase 10A Real Python MyAsset Connect -> Node API Integration ===');
    const py = findPython();
    await runMigrations();

    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const API = `http://127.0.0.1:${port}/api/v1`;
    const db = connect();

    const jar = {};
    const saveCookies = res => {
        const list = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
        for (const c of list) {
            const pair = c.split(';')[0];
            const idx = pair.indexOf('=');
            if (idx > 0) jar[pair.slice(0, idx).trim()] = pair.slice(idx + 1).trim();
        }
    };
    const hdr = () => ({
        'Content-Type': 'application/json',
        Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '),
        'X-CSRF-Token': jar.csrf_token || '',
        Origin: `http://127.0.0.1:${port}`
    });

    try {
        const reg = await fetch(`${API}/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Origin: `http://127.0.0.1:${port}` },
            body: JSON.stringify({ companyName: 'GwIntOrg', firstName: 'Admin', lastName: 'Gw', email: 'gwint@test.local', password: 'StrongPassword!12345' })
        });
        saveCookies(reg);
        assert.strictEqual(reg.status, 201);

        const loc = await (await fetch(`${API}/locations`, { method: 'POST', headers: hdr(), body: JSON.stringify({ name: 'Campus' }) })).json();
        const zAlpha = await (await fetch(`${API}/zones`, { method: 'POST', headers: hdr(), body: JSON.stringify({ location_id: loc.id, name: 'Alpha' }) })).json();
        const zBeta = await (await fetch(`${API}/zones`, { method: 'POST', headers: hdr(), body: JSON.stringify({ location_id: loc.id, name: 'Beta' }) })).json();
        const cat = await (await fetch(`${API}/categories`, { method: 'POST', headers: hdr(), body: JSON.stringify({ name: 'Tools' }) })).json();
        const asset = await (await fetch(`${API}/assets`, {
            method: 'POST', headers: hdr(),
            body: JSON.stringify({ name: 'Laser Level', asset_type_id: cat.id, zone_id: zAlpha.id, tag_id: 'LL-1' })
        })).json();

        const gw = await (await fetch(`${API}/ble/gateways`, {
            method: 'POST', headers: hdr(), body: JSON.stringify({ name: 'PyGW-Alpha', zone_id: zAlpha.id })
        })).json();
        const gwId = gw.id || gw.gateway?.id;
        assert.ok(gwId && gw.credential_token.startsWith('macgw_'));

        const tagRes = await fetch(`${API}/ble/tags`, {
            method: 'POST', headers: hdr(), body: JSON.stringify({ tag_identifier: 'PYTAG-E2E-1', asset_id: asset.id })
        });
        assert.strictEqual(tagRes.status, 201);

        // Stage 1: Network outage -> SQLite persistence across restart -> heartbeat + flush -> duplicate suppression
        const pyStage1 = [
            'import sys, json',
            `sys.path.insert(0, ${JSON.stringify(path.resolve(__dirname, '../gateway/myasset_connect'))})`,
            'from buffer import ObservationBuffer',
            'from gateway import GatewayClient, flush_buffer',
            `buf = ObservationBuffer(${JSON.stringify(PY_BUF)})`,
            `c_bad = GatewayClient("http://127.0.0.1:1", ${JSON.stringify(gw.credential_token)}, timeout=1)`,
            'buf.enqueue({"idempotency_key": "py-obs-1", "tag_identifier": "PYTAG-E2E-1", "rssi": -61})',
            'r1 = flush_buffer(c_bad, buf)',
            'assert r1["uploaded"] == 0 and buf.size() == 1, f"Expected offline buffer 1, got {r1}"',
            'buf.close()',
            `buf = ObservationBuffer(${JSON.stringify(PY_BUF)})`,
            'assert buf.size() == 1, "Buffer did not persist across restart!"',
            `c_ok = GatewayClient("http://127.0.0.1:${port}", ${JSON.stringify(gw.credential_token)})`,
            'hb_status, _ = c_ok.send_heartbeat("OK")',
            'r2 = flush_buffer(c_ok, buf)',
            'assert hb_status == 200 and r2["uploaded"] == 1 and buf.size() == 0, f"Flush failed: hb={hb_status} r2={r2}"',
            'buf.enqueue({"idempotency_key": "py-obs-1", "tag_identifier": "PYTAG-E2E-1", "rssi": -61})',
            'r3 = flush_buffer(c_ok, buf)',
            'assert r3["uploaded"] == 1 and buf.size() == 0',
            'buf.close()',
            'print("PY_STAGE1_OK=" + json.dumps({"offline_buffered": 1, "hb": hb_status, "flushed": r2["uploaded"], "dup_ack": r3["uploaded"]}))'
        ].join('\n');

        const s1 = await runPyAsync(py, pyStage1);
        assert.strictEqual(s1.status, 0, s1.stderr || s1.stdout);
        console.log(s1.stdout.trim());

        const obsCount = Number((await db.get('SELECT COUNT(*) as c FROM ble_observations')).c);
        assert.strictEqual(obsCount, 1, 'Duplicate observation was not suppressed on server!');
        const tagRow = await db.get('SELECT last_seen_at, last_zone_id FROM ble_tags WHERE tag_identifier = ?', ['PYTAG-E2E-1']);
        assert.ok(tagRow.last_seen_at, 'last_seen_at was not updated');
        assert.strictEqual(tagRow.last_zone_id, zAlpha.id);

        // Stage 2: Movement exception when observed in unexpected Zone Beta via second gateway
        const gwBeta = await (await fetch(`${API}/ble/gateways`, {
            method: 'POST', headers: hdr(), body: JSON.stringify({ name: 'PyGW-Beta', zone_id: zBeta.id })
        })).json();
        const pyBeta = [
            'import sys',
            `sys.path.insert(0, ${JSON.stringify(path.resolve(__dirname, '../gateway/myasset_connect'))})`,
            'from gateway import GatewayClient',
            `c = GatewayClient("http://127.0.0.1:${port}", ${JSON.stringify(gwBeta.credential_token)})`,
            'st, body = c.upload_batch([{"idempotency_key": "py-obs-beta-1", "tag_identifier": "PYTAG-E2E-1", "rssi": -58}])',
            'assert st in (200, 201), f"Unexpected status {st}: {body}"',
            'print("PY_MOVEMENT_OK=" + str(st))'
        ].join('\n');
        const sb = await runPyAsync(py, pyBeta);
        assert.strictEqual(sb.status, 0, sb.stderr || sb.stdout);
        console.log(sb.stdout.trim());
        const excCount = Number((await db.get("SELECT COUNT(*) as c FROM ble_monitoring_exceptions WHERE exception_type = 'UNEXPECTED_ZONE_OBSERVATION'")).c);
        assert.ok(excCount >= 1, 'Expected UNEXPECTED_ZONE_OBSERVATION exception when seen in Zone Beta');

        // Stage 3: Credential revocation -> Python client halts on HTTP 401 and preserves buffer
        assert.strictEqual((await fetch(`${API}/ble/gateways/${gwId}/revoke`, { method: 'POST', headers: hdr() })).status, 200);
        const pyStage3 = [
            'import sys',
            `sys.path.insert(0, ${JSON.stringify(path.resolve(__dirname, '../gateway/myasset_connect'))})`,
            'from buffer import ObservationBuffer',
            'from gateway import GatewayClient, flush_buffer',
            `buf = ObservationBuffer(${JSON.stringify(PY_BUF)})`,
            'buf.enqueue({"idempotency_key": "py-obs-revoked", "tag_identifier": "PYTAG-E2E-1", "rssi": -65})',
            `c = GatewayClient("http://127.0.0.1:${port}", ${JSON.stringify(gw.credential_token)})`,
            'r = flush_buffer(c, buf)',
            'assert r["revoked"] is True and buf.size() == 1, f"Expected revoked=True & buffered=1, got {r}"',
            'buf.close()',
            'print("PY_STAGE3_REVOKED_OK")'
        ].join('\n');
        const s3 = await runPyAsync(py, pyStage3);
        assert.strictEqual(s3.status, 0, s3.stderr || s3.stdout);
        console.log(s3.stdout.trim());

        console.log('ALL PHASE 10A PYTHON-TO-NODE GATEWAY E2E CHECKS PASSED!');
    } finally {
        server.close();
        try { db.close(); } catch (_) {}
        for (const f of [TEST_DB, TEST_DB + '-wal', TEST_DB + '-shm', PY_BUF, PY_BUF + '-wal', PY_BUF + '-shm']) {
            if (fs.existsSync(f)) try { fs.unlinkSync(f); } catch (_) {}
        }
    }
}

run().catch(err => {
    console.error(err);
    process.exit(1);
});
