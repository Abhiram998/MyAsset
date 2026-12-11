const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, 'phase2_roles.test.sqlite');
for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext);
}
process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase2_test_secret_with_sufficient_entropy_123456';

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
    console.log('=== Phase 2 Role Optimization, Flexible Supervisor & Delegation Tests ===');
    await runMigrations();
    const db = connect();
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, resolve));
    const API = `http://127.0.0.1:${server.address().port}/api/v1`;

    try {
        // =========================================================================
        // 1. Concurrent Last-Admin Protection + Role Display Names (Org A)
        // =========================================================================
        const orgA = await authSession(API, '/auth/register', {
            companyName: 'Org A Supervisor', firstName: 'Alice', lastName: 'Admin',
            email: 'admin@orga2.invalid', password: 'AdminPassword123!'
        });

        // Create second admin to test concurrent demotion down to last admin
        const admin2Res = await fetch(`${API}/users`, {
            method: 'POST',
            headers: mutHeaders(orgA),
            body: JSON.stringify({ email: 'admin2@orga2.invalid', password: 'AdminPassword123!', role_name: 'ADMIN', first_name: 'A2', last_name: 'Admin' })
        });
        assert.strictEqual(admin2Res.status, 201);
        const admin2 = await admin2Res.json();
        const admin2Sess = await authSession(API, '/auth/login', { email: 'admin2@orga2.invalid', password: 'AdminPassword123!' });

        // Concurrent mutual deactivation: only one can succeed, the other must fail with 400 (last admin)
        const [deact1, deact2] = await Promise.all([
            fetch(`${API}/users/${admin2.id}/status`, { method: 'PATCH', headers: mutHeaders(orgA), body: JSON.stringify({ is_active: false }) }),
            fetch(`${API}/users/${orgA.user.id}/status`, { method: 'PATCH', headers: mutHeaders(admin2Sess), body: JSON.stringify({ is_active: false }) })
        ]);
        const deactStatuses = [deact1.status, deact2.status].sort();
        assert(
            deactStatuses[0] === 200 && (deactStatuses[1] === 400 || deactStatuses[1] === 401),
            `Expected [200, 400|401] on concurrent last-admin deactivation, got ${deactStatuses}`
        );
        const remainingAdmins = await db.get("SELECT COUNT(*) as cnt FROM users u JOIN roles r ON u.role_id = r.id WHERE u.organization_id = ? AND r.name = 'ADMIN' AND u.is_active = 1", [orgA.user.organization_id]);
        assert.strictEqual(remainingAdmins.cnt, 1, 'Exactly 1 active admin must remain');

        // Re-activate whichever was deactivated or ensure orgA is active
        const activeAdminSession = deact1.status === 200 ? orgA : admin2Sess;

        // Role display names configuration (Admin only, validated, audited, never changes permissions)
        const badLabels = await fetch(`${API}/config/role-labels`, {
            method: 'PUT',
            headers: mutHeaders(activeAdminSession),
            body: JSON.stringify({ 'OPERATIONS MANAGER': 'Same', 'FIELD WORKER': 'same' })
        });
        assert.strictEqual(badLabels.status, 400, 'Duplicate role display names must be rejected');

        const htmlLabel = await fetch(`${API}/config/role-labels`, {
            method: 'PUT',
            headers: mutHeaders(activeAdminSession),
            body: JSON.stringify({ 'OPERATIONS MANAGER': '<script>xss</script>' })
        });
        assert.strictEqual(htmlLabel.status, 400, 'HTML in role display names must be rejected');

        const goodLabels = await fetch(`${API}/config/role-labels`, {
            method: 'PUT',
            headers: mutHeaders(activeAdminSession),
            body: JSON.stringify({ 'OPERATIONS MANAGER': 'Project Manager', 'SITE / CREW SUPERVISOR': 'Team Lead' })
        });
        assert.strictEqual(goodLabels.status, 200);
        const cfgJson = await goodLabels.json();
        assert.strictEqual(cfgJson.role_labels['OPERATIONS MANAGER'], 'Project Manager');

        // =========================================================================
        // 2. Org A — Supervisor Assigned (Scenario A)
        // =========================================================================
        const zoneARes = await fetch(`${API}/zones`, {
            method: 'POST', headers: mutHeaders(activeAdminSession),
            body: JSON.stringify({ name: 'Zone Alpha', location_name: 'HQ Alpha' })
        });
        assert.strictEqual(zoneARes.status, 201);
        const zoneA = await zoneARes.json();

        const opsARes = await fetch(`${API}/users`, {
            method: 'POST', headers: mutHeaders(activeAdminSession),
            body: JSON.stringify({ email: 'ops@orga2.invalid', password: 'OpsPassword123!', role_name: 'OPERATIONS MANAGER', first_name: 'Owen', last_name: 'Ops' })
        });
        const supARes = await fetch(`${API}/users`, {
            method: 'POST', headers: mutHeaders(activeAdminSession),
            body: JSON.stringify({ email: 'sup@orga2.invalid', password: 'SupPassword123!', role_name: 'SITE / CREW SUPERVISOR', first_name: 'Sam', last_name: 'Sup', zone_id: zoneA.id })
        });
        const fwARes = await fetch(`${API}/users`, {
            method: 'POST', headers: mutHeaders(activeAdminSession),
            body: JSON.stringify({ email: 'fw@orga2.invalid', password: 'WorkerPassword123!', role_name: 'FIELD WORKER', first_name: 'Frank', last_name: 'Worker', zone_id: zoneA.id })
        });
        const maintARes = await fetch(`${API}/users`, {
            method: 'POST', headers: mutHeaders(activeAdminSession),
            body: JSON.stringify({ email: 'maint@orga2.invalid', password: 'MaintPassword123!', role_name: 'MAINTENANCE STAFF', first_name: 'Maya', last_name: 'Tech' })
        });
        const opsA = await opsARes.json();
        const supA = await supARes.json();
        const fwA = await fwARes.json();
        const maintA = await maintARes.json();

        const opsASess = await authSession(API, '/auth/login', { email: 'ops@orga2.invalid', password: 'OpsPassword123!' });
        const supASess = await authSession(API, '/auth/login', { email: 'sup@orga2.invalid', password: 'SupPassword123!' });
        const fwASess = await authSession(API, '/auth/login', { email: 'fw@orga2.invalid', password: 'WorkerPassword123!' });
        const maintASess = await authSession(API, '/auth/login', { email: 'maint@orga2.invalid', password: 'MaintPassword123!' });

        // Ops Manager cannot configure role labels (Admin only) even if labeled "Project Manager"
        const opsLabelPut = await fetch(`${API}/config/role-labels`, {
            method: 'PUT', headers: mutHeaders(opsASess), body: JSON.stringify({ 'ADMIN': 'Boss' })
        });
        assert.strictEqual(opsLabelPut.status, 403);
        const opsSessionData = await (await fetch(`${API}/auth/session`, { headers: { Cookie: opsASess.cookie } })).json();
        assert.strictEqual(opsSessionData.user.role_display_name, 'Project Manager');

        // Assign Sam Sup as primary Supervisor for Zone Alpha
        const assignSup = await fetch(`${API}/responsibilities/assign`, {
            method: 'POST', headers: mutHeaders(opsASess),
            body: JSON.stringify({ zone_id: zoneA.id, user_id: supA.id, responsibility_role: 'SUPERVISOR', reason: 'Primary site lead' })
        });
        assert.strictEqual(assignSup.status, 201);

        const resolvedA = await (await fetch(`${API}/responsibilities/resolve?zone_id=${zoneA.id}`, { headers: { Cookie: opsASess.cookie } })).json();
        assert.strictEqual(resolvedA.source, 'ASSIGNED_SUPERVISOR');
        assert.strictEqual(resolvedA.user.user_id, supA.id);

        // Maintenance request in Zone Alpha routes to Supervisor
        const typesA = await (await fetch(`${API}/assets/types`, { headers: { Cookie: activeAdminSession.cookie } })).json();
        const assetARes = await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(activeAdminSession),
            body: JSON.stringify({ name: 'Generator A', tag_id: 'GEN-A1', asset_type_id: typesA[0].id, zone_id: zoneA.id })
        });
        const assetA = await assetARes.json();
        const mReqRes = await fetch(`${API}/maintenance/requests`, {
            method: 'POST', headers: mutHeaders(supASess),
            body: JSON.stringify({ asset_id: assetA.id, description: 'Oil leak check', priority: 'High' })
        });
        assert.strictEqual(mReqRes.status, 201);
        const mReq = await mReqRes.json();
        assert.strictEqual(mReq.routed_to.source, 'ASSIGNED_SUPERVISOR');
        assert.strictEqual(mReq.routed_to.user.user_id, supA.id);

        // =========================================================================
        // 3. Org B — No Supervisor Assigned (Scenario B: Operations Manager Fallback)
        // =========================================================================
        const orgB = await authSession(API, '/auth/register', {
            companyName: 'Org B NoSup', firstName: 'Bob', lastName: 'Admin',
            email: 'admin@orgb2.invalid', password: 'AdminPassword123!'
        });
        const zoneB = await (await fetch(`${API}/zones`, {
            method: 'POST', headers: mutHeaders(orgB), body: JSON.stringify({ name: 'Zone Beta', location_name: 'HQ Beta' })
        })).json();

        // Before any Ops Manager exists: resolution returns UNRESOLVED with alertAdmin=true (never falls back to Admin)
        const unresolvedB = await (await fetch(`${API}/responsibilities/resolve?zone_id=${zoneB.id}`, { headers: { Cookie: orgB.cookie } })).json();
        assert.strictEqual(unresolvedB.resolved, false);
        assert.strictEqual(unresolvedB.reason, 'NO_ELIGIBLE_OPERATIONS_MANAGER');
        assert.strictEqual(unresolvedB.alertAdmin, true);

        // Create Ops Manager in Org B (no Supervisor created!)
        const opsB = await (await fetch(`${API}/users`, {
            method: 'POST', headers: mutHeaders(orgB),
            body: JSON.stringify({ email: 'ops@orgb2.invalid', password: 'OpsPassword123!', role_name: 'OPERATIONS MANAGER', first_name: 'Olivia', last_name: 'Ops' })
        })).json();

        const resolvedB = await (await fetch(`${API}/responsibilities/resolve?zone_id=${zoneB.id}`, { headers: { Cookie: orgB.cookie } })).json();
        assert.strictEqual(resolvedB.resolved, true);
        assert.strictEqual(resolvedB.source, 'OPS_MANAGER_FALLBACK');
        assert.strictEqual(resolvedB.user.user_id, opsB.id);

        // =========================================================================
        // 4. Org C — Temporary Delegation (Create, Scope, Conflict, Revocation, Expiry)
        // =========================================================================
        const zone2ARes = await fetch(`${API}/zones`, {
            method: 'POST', headers: mutHeaders(activeAdminSession),
            body: JSON.stringify({ name: 'Zone Alpha-2', location_name: 'HQ Alpha' })
        });
        const zone2A = await zone2ARes.json();

        // Field Worker cannot create delegation or receive supervisory delegation
        const fwDelegateFail = await fetch(`${API}/delegations`, {
            method: 'POST', headers: mutHeaders(fwASess),
            body: JSON.stringify({
                delegate_user_id: supA.id, zone_id: zoneA.id,
                starts_at: new Date(Date.now() - 60000).toISOString(),
                ends_at: new Date(Date.now() + 3600000).toISOString(),
                reason: 'Unauthorized'
            })
        });
        assert.strictEqual(fwDelegateFail.status, 403);

        const escalateToFw = await fetch(`${API}/delegations`, {
            method: 'POST', headers: mutHeaders(opsASess),
            body: JSON.stringify({
                delegate_user_id: fwA.id, zone_id: zone2A.id,
                starts_at: new Date(Date.now() - 60000).toISOString(),
                ends_at: new Date(Date.now() + 3600000).toISOString(),
                reason: 'Attempted escalation to worker'
            })
        });
        assert.strictEqual(escalateToFw.status, 403, 'Cannot delegate supervisory authority to FIELD WORKER');

        // Cross-org delegation blocked
        const crossOrgDel = await fetch(`${API}/delegations`, {
            method: 'POST', headers: mutHeaders(opsASess),
            body: JSON.stringify({
                delegate_user_id: opsB.id, zone_id: zone2A.id,
                starts_at: new Date(Date.now() - 60000).toISOString(),
                ends_at: new Date(Date.now() + 3600000).toISOString(),
                reason: 'Cross-org'
            })
        });
        assert.strictEqual(crossOrgDel.status, 404);

        // Actual backend operation check: Worker self-approval blocked; assigned Supervisor verifies Zone A task
        const taskZoneA = await (await fetch(`${API}/tasks`, {
            method: 'POST', headers: mutHeaders(opsASess),
            body: JSON.stringify({ title: 'Zone A Inspection', zone_id: zoneA.id, assignee_id: (await db.get('SELECT id FROM employees WHERE user_id = ?', [fwA.id])).id })
        })).json();
        await fetch(`${API}/tasks/${taskZoneA.id}/status`, { method: 'PATCH', headers: mutHeaders(fwASess), body: JSON.stringify({ status: 'IN PROGRESS' }) });
        await fetch(`${API}/tasks/${taskZoneA.id}/status`, { method: 'PATCH', headers: mutHeaders(fwASess), body: JSON.stringify({ status: 'VERIFICATION' }) });
        const selfVerify = await fetch(`${API}/tasks/${taskZoneA.id}/status`, { method: 'PATCH', headers: mutHeaders(fwASess), body: JSON.stringify({ status: 'COMPLETED' }) });
        assert.strictEqual(selfVerify.status, 403, 'Worker self-approval must remain blocked');
        const supVerify = await fetch(`${API}/tasks/${taskZoneA.id}/status`, { method: 'PATCH', headers: mutHeaders(supASess), body: JSON.stringify({ status: 'COMPLETED' }) });
        assert.strictEqual(supVerify.status, 200, 'Assigned Supervisor must be able to verify Zone A task');

        // Unassigned Supervisor cannot see Zone Alpha-2 tasks before delegation
        const taskZone2A = await (await fetch(`${API}/tasks`, {
            method: 'POST', headers: mutHeaders(opsASess),
            body: JSON.stringify({ title: 'Zone Alpha-2 Inspection', zone_id: zone2A.id })
        })).json();
        const tasksBeforeDel = await (await fetch(`${API}/tasks`, { headers: { Cookie: supASess.cookie } })).json();
        assert(!tasksBeforeDel.some(t => t.id === taskZone2A.id), 'Unassigned Supervisor must not see Zone Alpha-2 tasks');

        // Valid delegation: Ops Manager delegates Zone Alpha-2 to Sam Sup for 1 hour (TASK_DISTRIBUTION only)
        const delRes = await fetch(`${API}/delegations`, {
            method: 'POST', headers: mutHeaders(opsASess),
            body: JSON.stringify({
                delegate_user_id: supA.id, zone_id: zone2A.id,
                responsibilities: ['SUPERVISORY_COORDINATION', 'TASK_DISTRIBUTION'],
                starts_at: new Date(Date.now() - 60000).toISOString(),
                ends_at: new Date(Date.now() + 3600000).toISOString(),
                reason: 'Temporary coverage for Zone Alpha-2'
            })
        });
        assert.strictEqual(delRes.status, 201);
        const del = await delRes.json();

        // Delegated Supervisor CAN now see Zone Alpha-2 task, but delegation does NOT grant EQUIPMENT_ISSUANCE
        const tasksDuringDel = await (await fetch(`${API}/tasks`, { headers: { Cookie: supASess.cookie } })).json();
        assert(tasksDuringDel.some(t => t.id === taskZone2A.id), 'Delegated Supervisor must see Zone Alpha-2 task while delegation active');
        const unapprovedOp = await (await fetch(`${API}/responsibilities/resolve?zone_id=${zone2A.id}&operation=EQUIPMENT_ISSUANCE`, { headers: { Cookie: opsASess.cookie } })).json();
        assert.notStrictEqual(unapprovedOp.source, 'DELEGATION', 'Delegation must grant only approved responsibilities');

        // Conflicting overlapping delegation rejected with 409
        const conflictDel = await fetch(`${API}/delegations`, {
            method: 'POST', headers: mutHeaders(opsASess),
            body: JSON.stringify({
                delegate_user_id: supA.id, zone_id: zone2A.id,
                responsibilities: ['SUPERVISORY_COORDINATION'],
                starts_at: new Date(Date.now() - 60000).toISOString(),
                ends_at: new Date(Date.now() + 3600000).toISOString(),
                reason: 'Duplicate overlap'
            })
        });
        assert.strictEqual(conflictDel.status, 409);

        // Resolution for Zone Alpha-2 now resolves to Sam Sup via DELEGATION
        const resolvedDel = await (await fetch(`${API}/responsibilities/resolve?zone_id=${zone2A.id}`, { headers: { Cookie: opsASess.cookie } })).json();
        assert.strictEqual(resolvedDel.source, 'DELEGATION');
        assert.strictEqual(resolvedDel.user.user_id, supA.id);

        // Revoke delegation -> immediately reverts to OPS_MANAGER_FALLBACK and removes Zone Alpha-2 task access
        const revokeRes = await fetch(`${API}/delegations/${del.id}/revoke`, {
            method: 'PATCH', headers: mutHeaders(opsASess), body: JSON.stringify({ reason: 'Coverage ended early' })
        });
        assert.strictEqual(revokeRes.status, 200);

        const afterRevoke = await (await fetch(`${API}/responsibilities/resolve?zone_id=${zone2A.id}`, { headers: { Cookie: opsASess.cookie } })).json();
        assert.strictEqual(afterRevoke.source, 'OPS_MANAGER_FALLBACK');
        assert.strictEqual(afterRevoke.user.user_id, opsA.id);
        const tasksAfterRevoke = await (await fetch(`${API}/tasks`, { headers: { Cookie: supASess.cookie } })).json();
        assert(!tasksAfterRevoke.some(t => t.id === taskZone2A.id), 'Revoked delegation must immediately remove Zone Alpha-2 task access');

        // Expired delegation immediately ceases to authorize
        const del2Res = await fetch(`${API}/delegations`, {
            method: 'POST', headers: mutHeaders(opsASess),
            body: JSON.stringify({
                delegate_user_id: supA.id, zone_id: zone2A.id,
                responsibilities: ['SUPERVISORY_COORDINATION'],
                starts_at: new Date(Date.now() - 120000).toISOString(),
                ends_at: new Date(Date.now() + 60000).toISOString(),
                reason: 'Short window test'
            })
        });
        assert.strictEqual(del2Res.status, 201);
        const del2 = await del2Res.json();
        await db.run('UPDATE responsibility_delegations SET ends_at = ? WHERE id = ?', [new Date(Date.now() - 1000).toISOString(), del2.id]);
        const afterExpiry = await (await fetch(`${API}/responsibilities/resolve?zone_id=${zone2A.id}`, { headers: { Cookie: opsASess.cookie } })).json();
        assert.strictEqual(afterExpiry.source, 'OPS_MANAGER_FALLBACK', 'Expired delegation must cease to authorize immediately');

        // =========================================================================
        // 5. Supervisor Removal / Deactivation Fallback + Multiple Ops Managers Ambiguity Policy
        // =========================================================================
        // Remove Sam Sup from Zone Alpha -> reverts to Ops Manager fallback (preserving history)
        const remSup = await fetch(`${API}/responsibilities/remove`, {
            method: 'POST', headers: mutHeaders(opsASess),
            body: JSON.stringify({ zone_id: zoneA.id, responsibility_role: 'SUPERVISOR', reason: 'Reassigned' })
        });
        assert.strictEqual(remSup.status, 200);
        const histRow = await db.get(
            'SELECT * FROM location_responsibilities WHERE zone_id = ? AND user_id = ? AND is_active = 0',
            [zoneA.id, supA.id]
        );
        assert(histRow && histRow.ended_at, 'Removed responsibility must preserve historical ended_at record');
        const supEmpRow = await db.get('SELECT id FROM employees WHERE user_id = ?', [supA.id]);
        const ezPreserved = await db.get('SELECT 1 FROM employee_zones WHERE employee_id = ? AND zone_id = ?', [supEmpRow.id, zoneA.id]);
        assert(ezPreserved, 'Removing supervisory responsibility must preserve unrelated employee_zones membership');
        const afterRem = await (await fetch(`${API}/responsibilities/resolve?zone_id=${zoneA.id}`, { headers: { Cookie: opsASess.cookie } })).json();
        assert.strictEqual(afterRem.source, 'OPS_MANAGER_FALLBACK');
        assert.strictEqual(afterRem.user.user_id, opsA.id);

        // Role change on a delegated user invalidates their delegation
        const del3Res = await fetch(`${API}/delegations`, {
            method: 'POST', headers: mutHeaders(opsASess),
            body: JSON.stringify({
                delegate_user_id: supA.id, zone_id: zone2A.id,
                responsibilities: ['SUPERVISORY_COORDINATION'],
                starts_at: new Date().toISOString(),
                ends_at: new Date(Date.now() + 3600000).toISOString(),
                reason: 'Before role change'
            })
        });
        assert.strictEqual(del3Res.status, 201);
        const supRoleChange = await fetch(`${API}/users/${supA.id}/role`, {
            method: 'PATCH', headers: mutHeaders(activeAdminSession), body: JSON.stringify({ role_name: 'FIELD WORKER' })
        });
        assert.strictEqual(supRoleChange.status, 200);
        const afterRoleChange = await (await fetch(`${API}/responsibilities/resolve?zone_id=${zone2A.id}`, { headers: { Cookie: opsASess.cookie } })).json();
        assert.strictEqual(afterRoleChange.source, 'OPS_MANAGER_FALLBACK', 'Role change must invalidate active delegation');

        // Second Ops Manager in Org A -> NO explicit assignment => RESPONSIBILITY_ASSIGNMENT_REQUIRED (never picks smallest ID!)
        const ops2Res = await fetch(`${API}/users`, {
            method: 'POST', headers: mutHeaders(activeAdminSession),
            body: JSON.stringify({ email: 'ops2@orga2.invalid', password: 'OpsPassword123!', role_name: 'OPERATIONS MANAGER', first_name: 'Oscar', last_name: 'Ops2' })
        });
        assert.strictEqual(ops2Res.status, 201);
        const ops2 = await ops2Res.json();
        const ambiguous = await (await fetch(`${API}/responsibilities/resolve?zone_id=${zoneA.id}`, { headers: { Cookie: opsASess.cookie } })).json();
        assert.strictEqual(ambiguous.resolved, false);
        assert.strictEqual(ambiguous.reason, 'RESPONSIBILITY_ASSIGNMENT_REQUIRED');
        assert.strictEqual(ambiguous.eligible_ops_manager_count, 2);

        // Admin explicitly assigns Ops2 to Zone Alpha -> resolves to Ops2 (proving smallest user ID is not used)
        const assignOps2 = await fetch(`${API}/responsibilities/assign`, {
            method: 'POST', headers: mutHeaders(activeAdminSession),
            body: JSON.stringify({ zone_id: zoneA.id, user_id: ops2.id, responsibility_role: 'OPERATIONS_MANAGER', reason: 'Explicit manager assignment' })
        });
        assert.strictEqual(assignOps2.status, 201);
        const resolvedOps2 = await (await fetch(`${API}/responsibilities/resolve?zone_id=${zoneA.id}`, { headers: { Cookie: opsASess.cookie } })).json();
        assert.strictEqual(resolvedOps2.resolved, true);
        assert.strictEqual(resolvedOps2.source, 'ASSIGNED_OPERATIONS_MANAGER');
        assert.strictEqual(resolvedOps2.user.user_id, ops2.id);

        // Maintenance Staff cannot create delegations or assign responsibilities
        const maintDel = await fetch(`${API}/delegations`, { method: 'GET', headers: { Cookie: maintASess.cookie } });
        assert.strictEqual(maintDel.status, 403);
        const maintResp = await fetch(`${API}/responsibilities`, { method: 'GET', headers: { Cookie: maintASess.cookie } });
        assert.strictEqual(maintResp.status, 403);

        console.log('✅ All Phase 2 role optimization, flexible supervisor, delegation, and display name tests passed');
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
    console.error('❌ Phase 2 test failed:', err);
    process.exit(1);
});
