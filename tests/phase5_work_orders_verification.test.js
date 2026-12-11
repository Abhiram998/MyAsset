const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, 'phase5_work_orders.test.sqlite');
for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext);
}
process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase5_test_secret_with_sufficient_entropy_123456';

const { runMigrations, connect } = require('../server/db/database');
const app = require('../server/server');

// Minimal valid 1x1 PNG binary
const VALID_PNG = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
    0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89,
    0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54,
    0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01,
    0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
    0xae, 0x42, 0x60, 0x82
]);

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

function getHeaders(session) {
    return { 'Cookie': session.cookie };
}

function buildMultipart(fieldName, filename, mimeType, buf, extraFields = {}) {
    const boundary = '----MyAssetTestBoundary' + Math.random().toString(36).slice(2);
    const chunks = [];
    for (const [k, v] of Object.entries(extraFields)) {
        chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
    }
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${filename}"\r\nContent-Type: ${mimeType}\r\n\r\n`));
    chunks.push(buf);
    chunks.push(Buffer.from(`\r\n--${boundary}--\r\n`));
    return { boundary, body: Buffer.concat(chunks) };
}

async function run() {
    console.log('=== Phase 5 Universal Work Orders, Verification & Evidence Tests ===');
    await runMigrations();
    const db = connect();
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, resolve));
    const API = `http://127.0.0.1:${server.address().port}/api/v1`;
    let orgAId = null;

    try {
        const orgA = await authSession(API, '/auth/register', {
            companyName: 'WorkOrders Org A', firstName: 'Alice', lastName: 'Admin',
            email: 'admin@p5a.invalid', password: 'AdminPassword123!'
        });
        orgAId = orgA.user.organization_id;
        const orgB = await authSession(API, '/auth/register', {
            companyName: 'WorkOrders Org B', firstName: 'Bob', lastName: 'Admin',
            email: 'admin@p5b.invalid', password: 'AdminPassword123!'
        });

        const loc = await (await fetch(`${API}/locations`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Plant One' })
        })).json();
        const zone1 = await (await fetch(`${API}/zones`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ location_id: loc.id, name: 'Bay 1' })
        })).json();
        const zone2 = await (await fetch(`${API}/zones`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ location_id: loc.id, name: 'Bay 2' })
        })).json();

        async function createUser(email, role_name, first_name, last_name) {
            const r = await fetch(`${API}/users`, {
                method: 'POST', headers: mutHeaders(orgA),
                body: JSON.stringify({ email, password: 'UserPassword123!', role_name, first_name, last_name })
            });
            assert.strictEqual(r.status, 201);
            return await authSession(API, '/auth/login', { email, password: 'UserPassword123!' });
        }

        const ops1 = await createUser('ops1@p5a.invalid', 'OPERATIONS MANAGER', 'Owen', 'Ops');
        const sup1 = await createUser('sup1@p5a.invalid', 'SITE / CREW SUPERVISOR', 'Sam', 'Sup1');
        const sup2 = await createUser('sup2@p5a.invalid', 'SITE / CREW SUPERVISOR', 'Sue', 'Sup2');
        const fw1 = await createUser('fw1@p5a.invalid', 'FIELD WORKER', 'Fred', 'Worker1');
        const fw2 = await createUser('fw2@p5a.invalid', 'FIELD WORKER', 'Fay', 'Worker2');

        assert.strictEqual((await fetch(`${API}/responsibilities/assign`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ zone_id: zone1.id, user_id: sup1.user.id, responsibility_role: 'SUPERVISOR', reason: 'P5 Bay 1' })
        })).status, 201);
        assert.strictEqual((await fetch(`${API}/responsibilities/assign`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ zone_id: zone2.id, user_id: sup2.user.id, responsibility_role: 'SUPERVISOR', reason: 'P5 Bay 2' })
        })).status, 201);

        await fetch(`${API}/employees/${fw1.user.employee_id}`, {
            method: 'PATCH', headers: mutHeaders(orgA), body: JSON.stringify({ zone_ids: [zone1.id] })
        });
        await fetch(`${API}/employees/${fw2.user.employee_id}`, {
            method: 'PATCH', headers: mutHeaders(orgA), body: JSON.stringify({ zone_ids: [zone2.id] })
        });

        // Create category, serviceable asset & unsafe asset
        const cat = await (await fetch(`${API}/categories`, {
            method: 'POST', headers: mutHeaders(orgA), body: JSON.stringify({ name: 'Inspection Gear' })
        })).json();
        const goodAsset = await (await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Torque Wrench Pro', asset_type_id: cat.id, tag_id: 'TW-500', zone_id: zone1.id })
        })).json();
        const unsafeAsset = await (await fetch(`${API}/assets`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Faulty Hoist', asset_type_id: cat.id, tag_id: 'FH-999', zone_id: zone1.id, operational_condition: 'UNSAFE' })
        })).json();
        const goodAssetDetails = await (await fetch(`${API}/assets/${goodAsset.id}`, { headers: getHeaders(orgA) })).json();

        // Work type
        const wtRes = await fetch(`${API}/config/work-types`, {
            method: 'POST', headers: mutHeaders(ops1), body: JSON.stringify({ name: 'Safety Calibration' })
        });
        assert.strictEqual(wtRes.status, 201);
        const workTypes = await (await fetch(`${API}/config/work-types`, { headers: getHeaders(orgA) })).json();
        const workTypeId = workTypes[0].id;

        // =========================================================================
        // 1. Work Order Creation & Resource Validation
        // =========================================================================
        // Cannot allocate UNSAFE asset to Work Order -> 409
        const unsafeWo = await fetch(`${API}/work-orders`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ title: 'Blocked WO', zone_id: zone1.id, asset_ids: [unsafeAsset.id] })
        });
        assert.strictEqual(unsafeWo.status, 409);

        const woRes = await fetch(`${API}/work-orders`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({
                title: 'Bay 1 Quarterly Calibration',
                description: 'Verify torque calibration and attach photo evidence',
                work_type_id: workTypeId,
                zone_id: zone1.id,
                priority: 'HIGH',
                due_date: new Date(Date.now() + 86400000).toISOString(),
                employee_ids: [fw1.user.employee_id],
                asset_ids: [goodAsset.id],
                verification_requirements: { notes: true, checklist: true, photo: true, qr_confirm: true }
            })
        });
        assert.strictEqual(woRes.status, 201);
        const wo = await woRes.json();
        assert.strictEqual(wo.code, 'WO-0001');
        assert.strictEqual(wo.status, 'PLANNED');

        // Supervisor in Bay 2 cannot distribute task on Bay 1 WO -> 403
        const sup2Dist = await fetch(`${API}/work-orders/${wo.id}/tasks`, {
            method: 'POST', headers: mutHeaders(sup2),
            body: JSON.stringify({ title: 'Unauthorized Dist', assignee_id: fw1.user.employee_id })
        });
        assert.strictEqual(sup2Dist.status, 403);

        // Supervisor in Bay 1 distributes task to fw1
        const taskRes = await fetch(`${API}/work-orders/${wo.id}/tasks`, {
            method: 'POST', headers: mutHeaders(sup1),
            body: JSON.stringify({
                title: 'Calibrate TW-500',
                assignee_id: fw1.user.employee_id,
                asset_id: goodAsset.id,
                checklists: ['Inspect jaws', 'Record zero-offset']
            })
        });
        assert.strictEqual(taskRes.status, 201);
        const task = await taskRes.json();
        assert.strictEqual(task.checklists.length, 2);

        // =========================================================================
        // 2. Private Evidence Upload Security & Retrieval
        // =========================================================================
        // Blocked executable extension -> 400
        const exeUpload = buildMultipart('file', 'malware.exe', 'application/octet-stream', Buffer.from('MZ'));
        const badExtRes = await fetch(`${API}/tasks/${task.id}/evidence/upload`, {
            method: 'POST',
            headers: { 'Cookie': fw1.cookie, 'X-CSRF-Token': fw1.csrf, 'Content-Type': `multipart/form-data; boundary=${exeUpload.boundary}` },
            body: exeUpload.body
        });
        assert.strictEqual(badExtRes.status, 400);

        // Spoofed PNG magic bytes -> 400
        const fakePng = buildMultipart('file', 'fake.png', 'image/png', Buffer.from('NOT_A_PNG'));
        const badMagicRes = await fetch(`${API}/tasks/${task.id}/evidence/upload`, {
            method: 'POST',
            headers: { 'Cookie': fw1.cookie, 'X-CSRF-Token': fw1.csrf, 'Content-Type': `multipart/form-data; boundary=${fakePng.boundary}` },
            body: fakePng.body
        });
        assert.strictEqual(badMagicRes.status, 400);

        // Valid PNG upload -> 201
        const goodPng = buildMultipart('file', 'calibration.png', 'image/png', VALID_PNG, { evidence_type: 'PHOTO' });
        const uploadRes = await fetch(`${API}/tasks/${task.id}/evidence/upload`, {
            method: 'POST',
            headers: { 'Cookie': fw1.cookie, 'X-CSRF-Token': fw1.csrf, 'Content-Type': `multipart/form-data; boundary=${goodPng.boundary}` },
            body: goodPng.body
        });
        assert.strictEqual(uploadRes.status, 201);
        const uploadedEv = await uploadRes.json();
        assert.strictEqual(uploadedEv.storage_provider, 'LOCAL');

        // Cross-org & unrelated worker download denied; assigned worker allowed
        assert.strictEqual((await fetch(`${API}/tasks/evidence/${uploadedEv.id}/download`, { headers: getHeaders(orgB) })).status, 404);
        assert.strictEqual((await fetch(`${API}/tasks/evidence/${uploadedEv.id}/download`, { headers: getHeaders(fw2) })).status, 403);
        const dlOk = await fetch(`${API}/tasks/evidence/${uploadedEv.id}/download`, { headers: getHeaders(fw1) });
        assert.strictEqual(dlOk.status, 200);
        assert.strictEqual(dlOk.headers.get('x-content-type-options'), 'nosniff');

        // =========================================================================
        // 3. Task Execution, Submission Validation, Correction Loop & Verification
        // =========================================================================
        assert.strictEqual((await fetch(`${API}/tasks/${task.id}/status`, {
            method: 'PATCH', headers: mutHeaders(fw1), body: JSON.stringify({ status: 'IN_PROGRESS' })
        })).status, 200);

        // Submit without completing checklist -> 400
        const incompleteSub = await fetch(`${API}/tasks/${task.id}/submit`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({ completion_notes: 'Done', qr_token: goodAssetDetails.qr_token })
        });
        assert.strictEqual(incompleteSub.status, 400);

        // Complete checklists
        for (const item of task.checklists) {
            assert.strictEqual((await fetch(`${API}/tasks/checklists/${item.id}`, {
                method: 'PATCH', headers: mutHeaders(fw1), body: JSON.stringify({ is_completed: true })
            })).status, 200);
        }

        // Valid submit -> 201 (attempt 1)
        const sub1Res = await fetch(`${API}/tasks/${task.id}/submit`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({ completion_notes: 'Attempt 1 notes', qr_token: goodAssetDetails.qr_token })
        });
        assert.strictEqual(sub1Res.status, 201);
        const sub1 = await sub1Res.json();
        assert.strictEqual(sub1.attempt_number, 1);

        // Worker self-verification rejected -> 403
        assert.strictEqual((await fetch(`${API}/tasks/${task.id}/verify`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({ decision: 'VERIFIED', notes: 'Self check' })
        })).status, 403);

        // Supervisor in Bay 2 rejected (403/404 scoped denial)
        const sup2Verify = await fetch(`${API}/tasks/${task.id}/verify`, {
            method: 'POST', headers: mutHeaders(sup2),
            body: JSON.stringify({ decision: 'VERIFIED', notes: 'Wrong bay' })
        });
        assert.ok([403, 404].includes(sup2Verify.status), `Expected 403 or 404, got ${sup2Verify.status}`);

        // Bay 1 Supervisor requests correction -> CORRECTION_REQUESTED
        const corrReqRes = await fetch(`${API}/tasks/${task.id}/verify`, {
            method: 'POST', headers: mutHeaders(sup1),
            body: JSON.stringify({ decision: 'CORRECTION_REQUESTED', notes: 'Add exact torque reading in notes' })
        });
        assert.strictEqual(corrReqRes.status, 200);
        const corrTask = await corrReqRes.json();
        assert.strictEqual(corrTask.status, 'CORRECTION_REQUESTED');
        assert.strictEqual(corrTask.verification_history.length, 1);

        // Worker resubmits (attempt 2)
        const sub2Res = await fetch(`${API}/tasks/${task.id}/submit`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({ completion_notes: 'Torque verified at 45 Nm', qr_token: goodAssetDetails.qr_token })
        });
        assert.strictEqual(sub2Res.status, 201);
        assert.strictEqual((await sub2Res.json()).attempt_number, 2);

        // Concurrent double-verification -> [200, 409]
        const [v1, v2] = await Promise.all([
            fetch(`${API}/tasks/${task.id}/verify`, {
                method: 'POST', headers: mutHeaders(sup1),
                body: JSON.stringify({ decision: 'VERIFIED', notes: 'Approved A' })
            }),
            fetch(`${API}/tasks/${task.id}/verify`, {
                method: 'POST', headers: mutHeaders(ops1),
                body: JSON.stringify({ decision: 'VERIFIED', notes: 'Approved B' })
            })
        ]);
        assert.deepStrictEqual([v1.status, v2.status].sort(), [200, 409]);

        // Work order derived status is now COMPLETED
        const woAfter = await (await fetch(`${API}/work-orders/${wo.id}`, { headers: getHeaders(orgA) })).json();
        assert.strictEqual(woAfter.status, 'COMPLETED');
        assert.strictEqual(woAfter.progress.verified_completed, 1);
        assert.strictEqual(woAfter.progress.percent_verified, 100);

        // =========================================================================
        // 4. Work Order Hold/Cancel Validation, Exceptions & Progress Summary
        // =========================================================================
        const wo2 = await (await fetch(`${API}/work-orders`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ title: 'Bay 2 Inspection', zone_id: zone2.id })
        })).json();
        // Hold without reason -> 400
        assert.strictEqual((await fetch(`${API}/work-orders/${wo2.id}/status`, {
            method: 'PATCH', headers: mutHeaders(ops1), body: JSON.stringify({ status: 'ON_HOLD' })
        })).status, 400);
        assert.strictEqual((await fetch(`${API}/work-orders/${wo2.id}/status`, {
            method: 'PATCH', headers: mutHeaders(ops1), body: JSON.stringify({ status: 'ON_HOLD', reason: 'Waiting on parts' })
        })).status, 200);

        // Exception request + Deadline extension
        const t2 = await (await fetch(`${API}/work-orders/${wo2.id}/tasks`, {
            method: 'POST', headers: mutHeaders(sup2),
            body: JSON.stringify({ title: 'Bay 2 Check', assignee_id: fw2.user.employee_id })
        })).json();
        const ex = await (await fetch(`${API}/work-orders/exceptions`, {
            method: 'POST', headers: mutHeaders(fw2),
            body: JSON.stringify({
                work_order_id: wo2.id, task_id: t2.id, exception_type: 'DEADLINE_EXTENSION',
                reason: 'Awaiting safety guard', requested_due_date: '2027-01-15T12:00:00.000Z'
            })
        })).json();
        assert.strictEqual((await fetch(`${API}/work-orders/exceptions/${ex.id}/review`, {
            method: 'PATCH', headers: mutHeaders(sup2),
            body: JSON.stringify({ decision: 'APPROVED', review_notes: 'Granted 48h extension' })
        })).status, 200);

        // =========================================================================
        // 5. Offline Task Sync & Idempotency
        // =========================================================================
        const offRes = await (await fetch(`${API}/tasks/offline-sync`, {
            method: 'POST', headers: mutHeaders(fw2),
            body: JSON.stringify({
                events: [
                    { idempotency_key: 'off-t2-start', task_id: t2.id, event_type: 'TASK_START', client_timestamp: new Date().toISOString() },
                    { idempotency_key: 'off-t2-note', task_id: t2.id, event_type: 'PROGRESS_NOTE', note: 'Started offline', client_timestamp: new Date().toISOString() },
                    { idempotency_key: 'off-t2-sub', task_id: t2.id, event_type: 'TASK_SUBMIT', payload: { completion_notes: 'Submitted offline' }, client_timestamp: new Date().toISOString() }
                ]
            })
        })).json();
        assert.strictEqual(offRes.results[0].status, 'SYNCED');
        assert.strictEqual(offRes.results[1].status, 'SYNCED');
        assert.strictEqual(offRes.results[2].status, 'SYNCED');

        // Repeat sync -> DUPLICATE
        const offDup = await (await fetch(`${API}/tasks/offline-sync`, {
            method: 'POST', headers: mutHeaders(fw2),
            body: JSON.stringify({
                events: [{ idempotency_key: 'off-t2-start', task_id: t2.id, event_type: 'TASK_START' }]
            })
        })).json();
        assert.strictEqual(offDup.results[0].status, 'DUPLICATE');

        // Summary & cross-org isolation
        const summary = await (await fetch(`${API}/work-orders/progress/summary`, { headers: getHeaders(orgA) })).json();
        assert.ok(summary.total_work_orders >= 2 && summary.verified_completed >= 1);
        assert.strictEqual(typeof summary.cancelled, 'number');
        assert.strictEqual((await (await fetch(`${API}/work-orders`, { headers: getHeaders(orgB) })).json()).length, 0);

        // =========================================================================
        // 6. Final Quality Review: Security, Concurrency, Offline & Edge Cases
        // =========================================================================
        // 6a. Unauthenticated evidence download & no accidental static serving
        assert.strictEqual((await fetch(`${API}/tasks/evidence/${uploadedEv.id}/download`)).status, 401);
        const staticProbe = await fetch(`${API.replace('/api/v1', '')}/storage/evidence/${uploadedEv.storage_key}`);
        assert.strictEqual(staticProbe.status, 404);

        // 6b. Upload validation: empty file, blocked ext, magic-byte mismatch, oversized (>5MB), malformed multipart, completed task
        const pngB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]).toString('base64');
        assert.strictEqual((await fetch(`${API}/tasks/${t2.id}/evidence/upload`, {
            method: 'POST', headers: mutHeaders(fw2),
            body: JSON.stringify({ filename: 'empty.png', mime_type: 'image/png', content_base64: '' })
        })).status, 400);
        assert.strictEqual((await fetch(`${API}/tasks/${t2.id}/evidence/upload`, {
            method: 'POST', headers: mutHeaders(fw2),
            body: JSON.stringify({ filename: 'evil.svg', mime_type: 'image/png', content_base64: pngB64 })
        })).status, 400);
        assert.strictEqual((await fetch(`${API}/tasks/${t2.id}/evidence/upload`, {
            method: 'POST', headers: mutHeaders(fw2),
            body: JSON.stringify({ filename: 'fake.png', mime_type: 'image/png', content_base64: Buffer.from('NOT_A_PNG').toString('base64') })
        })).status, 400);
        const bigBuf = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(5 * 1024 * 1024 + 100)]);
        assert.strictEqual((await fetch(`${API}/tasks/${t2.id}/evidence/upload`, {
            method: 'POST', headers: mutHeaders(fw2),
            body: JSON.stringify({ filename: 'huge.png', mime_type: 'image/png', content_base64: bigBuf.toString('base64') })
        })).status, 413);
        const badMultiHdr = { ...mutHeaders(fw2), 'Content-Type': 'multipart/form-data; boundary=badbound' };
        assert.strictEqual((await fetch(`${API}/tasks/${t2.id}/evidence/upload`, {
            method: 'POST', headers: badMultiHdr, body: 'not-multipart-content'
        })).status, 400);
        // Upload to already COMPLETED task -> 409
        assert.strictEqual((await fetch(`${API}/tasks/${task.id}/evidence/upload`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({ filename: 'late.png', mime_type: 'image/png', content_base64: pngB64 })
        })).status, 409);

        // 6c. Supervisor out-of-zone exception review denied (403) on PENDING exception
        const ex2 = await (await fetch(`${API}/work-orders/exceptions`, {
            method: 'POST', headers: mutHeaders(fw2),
            body: JSON.stringify({ work_order_id: wo2.id, task_id: t2.id, exception_type: 'BLOCKER', reason: 'Need out-of-zone test' })
        })).json();
        assert.strictEqual((await fetch(`${API}/work-orders/exceptions/${ex2.id}/review`, {
            method: 'PATCH', headers: mutHeaders(sup1),
            body: JSON.stringify({ decision: 'REJECTED', review_notes: 'Out of zone attempt' })
        })).status, 403);

        // 6d. Offline sync: CHECKLIST_TOGGLE, invalid timestamp (REJECTED, not 500), and CONFLICTED on completed task
        const wo3 = await (await fetch(`${API}/work-orders`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ title: 'Cancelled & Offline Edge WO', zone_id: zone1.id })
        })).json();
        const t3 = await (await fetch(`${API}/work-orders/${wo3.id}/tasks`, {
            method: 'POST', headers: mutHeaders(sup1),
            body: JSON.stringify({ title: 'Checklist Offline Task', assignee_id: fw1.user.employee_id, checklists: ['Step A'] })
        })).json();
        const t4 = await (await fetch(`${API}/work-orders/${wo3.id}/tasks`, {
            method: 'POST', headers: mutHeaders(sup1),
            body: JSON.stringify({ title: 'Cancelled Task', assignee_id: fw1.user.employee_id })
        })).json();
        assert.strictEqual((await fetch(`${API}/tasks/${t4.id}/status`, {
            method: 'PATCH', headers: mutHeaders(sup1), body: JSON.stringify({ status: 'CANCELLED' })
        })).status, 200);

        const offEdge = await (await fetch(`${API}/tasks/offline-sync`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({
                events: [
                    { idempotency_key: 'off-t3-start', task_id: t3.id, event_type: 'TASK_START', client_timestamp: new Date().toISOString() },
                    { idempotency_key: 'off-t3-chk', task_id: t3.id, event_type: 'CHECKLIST_TOGGLE', checklist_item_id: t3.checklists[0].id, is_completed: true, client_timestamp: new Date().toISOString() },
                    { idempotency_key: 'off-bad-ts', task_id: t3.id, event_type: 'PROGRESS_NOTE', note: 'Bad time', client_timestamp: 'not-a-valid-timestamp' },
                    { idempotency_key: 'off-t1-conflict', task_id: task.id, event_type: 'PROGRESS_NOTE', note: 'Already completed', client_timestamp: new Date().toISOString() }
                ]
            })
        })).json();
        assert.strictEqual(offEdge.results.find(r => r.idempotency_key === 'off-t3-start').status, 'SYNCED');
        assert.strictEqual(offEdge.results.find(r => r.idempotency_key === 'off-t3-chk').status, 'SYNCED');
        assert.strictEqual(offEdge.results.find(r => r.idempotency_key === 'off-bad-ts').status, 'REJECTED');
        assert.strictEqual(offEdge.results.find(r => r.idempotency_key === 'off-t1-conflict').status, 'CONFLICTED');

        // 6e. Cancelled task counts in progress.cancelled & does not block 100% completion of non-cancelled tasks
        const wo3Mid = await (await fetch(`${API}/work-orders/${wo3.id}`, { headers: getHeaders(orgA) })).json();
        assert.strictEqual(wo3Mid.progress.cancelled, 1);
        assert.strictEqual(wo3Mid.progress.total_tasks, 2);

        // 6f. Active custody assignment blocks allocating that asset to a new work order -> 409
        assert.strictEqual((await fetch(`${API}/assignments/checkout`, {
            method: 'POST', headers: mutHeaders(sup1),
            body: JSON.stringify({ asset_id: goodAsset.id, employee_id: fw1.user.employee_id, condition_at_issue: 'SERVICEABLE' })
        })).status, 201);
        assert.strictEqual((await fetch(`${API}/work-orders`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ title: 'Conflict Asset WO', zone_id: zone1.id, asset_ids: [goodAsset.id] })
        })).status, 409);

        console.log('ALL PHASE 5 WORK ORDER & VERIFICATION TESTS PASSED!');
    } finally {
        server.close();
        try { db.close(); } catch (_) {}
        for (const ext of ['', '-wal', '-shm']) {
            if (fs.existsSync(TEST_DB + ext)) {
                try { fs.unlinkSync(TEST_DB + ext); } catch (_) {}
            }
        }
        if (orgAId) {
            const evDir = path.resolve(__dirname, `../server/storage/evidence/org_${orgAId}`);
            if (fs.existsSync(evDir)) {
                try { fs.rmSync(evDir, { recursive: true, force: true }); } catch (_) {}
            }
        }
    }
}

run().catch(err => {
    console.error(err);
    process.exit(1);
});
