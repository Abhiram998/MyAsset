const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, '../server/db/myasset.phase1_3_4.test.sqlite');
for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext);
}
process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase1_3_4_test_secret_with_sufficient_entropy_123456';

const { runMigrations, connect } = require('../server/db/database');
const app = require('../server/server');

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
    return {
        user: data.user,
        cookie: `${tokenPair}; ${csrfPair}`,
        csrf: csrfPair.split('=')[1]
    };
}

function mutHeaders(session) {
    return {
        'Content-Type': 'application/json',
        'Cookie': session.cookie,
        'X-CSRF-Token': session.csrf
    };
}

async function runTests() {
    console.log('=== Phase 1.3 & 1.4 Tenant Isolation & Authorization Tests ===');
    await runMigrations();
    const db = connect();
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, resolve));
    const API = `http://127.0.0.1:${server.address().port}/api/v1`;

    try {
        // Create Organization A and Organization B
        const orgA = await authSession(API, '/auth/register', {
            companyName: 'Org Alpha', firstName: 'Alice', lastName: 'Alpha',
            email: 'admin@orga.invalid', password: 'AlphaPassword123!'
        });
        const orgB = await authSession(API, '/auth/register', {
            companyName: 'Org Beta', firstName: 'Bob', lastName: 'Beta',
            email: 'admin@orgb.invalid', password: 'BetaPassword123!'
        });

        const orgATypes = await (await fetch(`${API}/assets/types`, { headers: { Cookie: orgA.cookie } })).json();
        const orgAZones = await (await fetch(`${API}/zones`, { headers: { Cookie: orgA.cookie } })).json();
        const orgBTypes = await (await fetch(`${API}/assets/types`, { headers: { Cookie: orgB.cookie } })).json();

        // Create second zone in Org A (Zone 2) for Supervisor scoping tests
        const locA = await (await fetch(`${API}/locations`, { headers: { Cookie: orgA.cookie } })).json();
        const zone2Res = await fetch(`${API}/zones`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ location_id: locA[0].id, name: 'Alpha Restricted Zone 2' })
        });
        const zone2Id = (await zone2Res.json()).id;

        // Spoofing test: Org B tries to create asset with organization_id = Org A
        const spoofAssetRes = await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgB),
            body: JSON.stringify({
                name: 'Beta Spoof Asset',
                asset_type_id: orgBTypes[0].id,
                organization_id: orgA.user.organization_id
            })
        });
        assert.strictEqual(spoofAssetRes.status, 201);
        const spoofAssetId = (await spoofAssetRes.json()).id;
        const dbAsset = db.prepare('SELECT organization_id FROM assets WHERE id = ?').get(spoofAssetId);
        assert.strictEqual(dbAsset.organization_id, orgB.user.organization_id, 'Server must ignore client-supplied organization_id');

        // Cross-org FK association must fail (Org B referencing Org A asset_type_id or zone_id)
        const crossTypeRes = await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgB),
            body: JSON.stringify({ name: 'Bad Ref', asset_type_id: orgATypes[0].id })
        });
        assert.strictEqual(crossTypeRes.status, 404, 'Cross-org asset_type_id must be rejected');

        const crossZoneRes = await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgB),
            body: JSON.stringify({ name: 'Bad Zone Ref', asset_type_id: orgBTypes[0].id, zone_id: orgAZones[0].id })
        });
        assert.strictEqual(crossZoneRes.status, 404, 'Cross-org zone_id must be rejected');

        // Create Org A asset, task + checklist, maintenance request, and alert
        const assetARes = await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Alpha Generator', asset_type_id: orgATypes[0].id, zone_id: orgAZones[0].id })
        });
        const assetAId = (await assetARes.json()).id;

        // Create Org A users: Supervisor (Zone 1), Maintenance, Worker 1, Worker 2
        const createOrgAUser = async (email, role, zoneId) => {
            const r = await fetch(`${API}/users`, {
                method: 'POST', headers: mutHeaders(orgA),
                body: JSON.stringify({ email, password: 'RolePassword123!', role_name: role, first_name: role, last_name: 'User', zone_id: zoneId })
            });
            assert.strictEqual(r.status, 201);
            return await authSession(API, '/auth/login', { email, password: 'RolePassword123!' });
        };
        const supA = await createOrgAUser('sup@orga.invalid', 'SITE / CREW SUPERVISOR', orgAZones[0].id);
        const maintA = await createOrgAUser('maint@orga.invalid', 'MAINTENANCE STAFF', orgAZones[0].id);
        const worker1A = await createOrgAUser('w1@orga.invalid', 'FIELD WORKER', orgAZones[0].id);
        const worker2A = await createOrgAUser('w2@orga.invalid', 'FIELD WORKER', zone2Id);

        // Create task assigned to Worker 1 with checklist
        const taskRes = await fetch(`${API}/tasks`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({
                title: 'Inspect Alpha Gen',
                asset_id: assetAId,
                assignee_id: worker1A.user.employee_id,
                zone_id: orgAZones[0].id,
                checklists: ['Check oil']
            })
        });
        assert.strictEqual(taskRes.status, 201);
        const taskId = (await taskRes.json()).id;
        const taskDetail = await (await fetch(`${API}/tasks/${taskId}`, { headers: { Cookie: orgA.cookie } })).json();
        const checklistId = taskDetail.checklists[0].id;

        // Cross-org IDOR: Org B cannot toggle Org A checklist or view Org A custom fields
        const orgBToggle = await fetch(`${API}/tasks/checklists/${checklistId}`, {
            method: 'PATCH', headers: mutHeaders(orgB),
            body: JSON.stringify({ is_completed: true })
        });
        assert.strictEqual(orgBToggle.status, 404, 'Org B must not toggle Org A checklist');

        const orgBFields = await fetch(`${API}/assets/types/${orgATypes[0].id}/fields`, { headers: { Cookie: orgB.cookie } });
        assert.strictEqual(orgBFields.status, 404, 'Org B must not read Org A asset type fields');

        // Worker 2 (unrelated) cannot toggle Worker 1's checklist
        const w2Toggle = await fetch(`${API}/tasks/checklists/${checklistId}`, {
            method: 'PATCH', headers: mutHeaders(worker2A),
            body: JSON.stringify({ is_completed: true })
        });
        assert.strictEqual(w2Toggle.status, 403, 'Unassigned worker must not toggle another worker checklist');

        // Worker 1 can start & submit task, but CANNOT self-verify (VERIFICATION -> COMPLETED)
        assert.strictEqual((await fetch(`${API}/tasks/${taskId}/status`, {
            method: 'PATCH', headers: mutHeaders(worker1A), body: JSON.stringify({ status: 'IN PROGRESS' })
        })).status, 200);
        assert.strictEqual((await fetch(`${API}/tasks/${taskId}/status`, {
            method: 'PATCH', headers: mutHeaders(worker1A), body: JSON.stringify({ status: 'VERIFICATION' })
        })).status, 200);
        const selfVerify = await fetch(`${API}/tasks/${taskId}/status`, {
            method: 'PATCH', headers: mutHeaders(worker1A), body: JSON.stringify({ status: 'COMPLETED' })
        });
        assert.strictEqual(selfVerify.status, 403, 'Field Worker must NEVER approve their own completed work');

        // Supervisor in Zone 1 CAN verify the task
        const supVerify = await fetch(`${API}/tasks/${taskId}/status`, {
            method: 'PATCH', headers: mutHeaders(supA), body: JSON.stringify({ status: 'COMPLETED' })
        });
        assert.strictEqual(supVerify.status, 200, 'Supervisor must be able to verify zone task');

        // Maintenance Staff cannot return operational asset assignments
        const coRes = await fetch(`${API}/assignments/checkout`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ asset_id: assetAId, employee_id: worker1A.user.employee_id })
        });
        assert.strictEqual(coRes.status, 201);
        const asnId = (await coRes.json()).id;
        const maintReturn = await fetch(`${API}/assignments/${asnId}/return`, {
            method: 'POST', headers: mutHeaders(maintA)
        });
        assert.strictEqual(maintReturn.status, 403, 'Maintenance Staff must not return operational assignments');

        // Cross-org maintenance request status update blocked
        const maintReqRes = await fetch(`${API}/maintenance/requests`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ asset_id: assetAId, description: 'Oil leak', priority: 'HIGH' })
        });
        assert.strictEqual(maintReqRes.status, 201);
        const maintReqId = (await maintReqRes.json()).id;
        const orgBMaintPatch = await fetch(`${API}/maintenance/requests/${maintReqId}/status`, {
            method: 'PATCH', headers: mutHeaders(orgB),
            body: JSON.stringify({ status: 'IN PROGRESS' })
        });
        assert.strictEqual(orgBMaintPatch.status, 404, 'Org B must not update Org A maintenance request');

        // Supervisor zone scoping: cannot resolve Zone 2 alert or view Zone 2 employee
        const alertZ2 = await fetch(`${API}/alerts`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ type: 'UNAUTHORIZED_MOVEMENT', severity: 'HIGH', message: 'Zone 2 alert', related_entity_id: zone2Id })
        });
        const alertZ2Id = (await alertZ2.json()).id;
        const supResolveZ2 = await fetch(`${API}/alerts/${alertZ2Id}/resolve`, {
            method: 'PATCH', headers: mutHeaders(supA)
        });
        assert.strictEqual(supResolveZ2.status, 404, 'Supervisor must not resolve alerts outside assigned zones');

        const supViewW2 = await fetch(`${API}/employees/${worker2A.user.employee_id}`, { headers: { Cookie: supA.cookie } });
        assert.strictEqual(supViewW2.status, 404, 'Supervisor must not view employees outside assigned zones');

        // Supervisor zone-utilization SQL GROUP BY fix check
        const supZoneUtil = await fetch(`${API}/reports/zone-utilization`, { headers: { Cookie: supA.cookie } });
        assert.strictEqual(supZoneUtil.status, 200, 'Supervisor zone-utilization report must execute without SQL GROUP BY error');

        // Field Worker blocked from alerts, maintenance stats, and RFID
        assert.strictEqual((await fetch(`${API}/alerts`, { headers: { Cookie: worker1A.cookie } })).status, 403);
        assert.strictEqual((await fetch(`${API}/maintenance/stats`, { headers: { Cookie: worker1A.cookie } })).status, 403);
        assert.strictEqual((await fetch(`${API}/rfid`, { headers: { Cookie: worker1A.cookie } })).status, 403);

        console.log('✅ All Phase 1.3 & 1.4 tenant isolation, IDOR, self-approval, and scoping tests passed');
    } finally {
        server.close();
        for (const ext of ['', '-wal', '-shm']) {
            if (fs.existsSync(TEST_DB + ext)) {
                try { fs.unlinkSync(TEST_DB + ext); } catch (_) {}
            }
        }
    }
}

runTests().catch(err => {
    console.error('❌ Phase 1.3/1.4 test failed:', err);
    process.exit(1);
});
