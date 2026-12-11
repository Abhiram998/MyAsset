const assert = require('assert');
const fs = require('fs');
const path = require('path');
const http = require('http');

const TEST_DB = path.join(__dirname, 'phase4_workforce.test.sqlite');
for (const ext of ['', '-wal', '-shm']) {
    if (fs.existsSync(TEST_DB + ext)) fs.unlinkSync(TEST_DB + ext);
}
process.env.DB_PATH = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.COOKIE_SECRET = 'phase4_test_secret_with_sufficient_entropy_123456';

const { runMigrations, connect } = require('../server/db/database');
const { getZonedParts, shiftsOverlap } = require('../server/services/schedule.service');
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

function getHeaders(session) {
    return { 'Cookie': session.cookie };
}

async function run() {
    console.log('=== Phase 4 Universal Workforce, Scheduling & Attendance Tests ===');
    await runMigrations();
    const db = connect();
    const server = http.createServer(app);
    await new Promise(resolve => server.listen(0, resolve));
    const API = `http://127.0.0.1:${server.address().port}/api/v1`;

    try {
        // Setup Org A & Org B
        const orgA = await authSession(API, '/auth/register', {
            companyName: 'Workforce Org A', firstName: 'Alice', lastName: 'Admin',
            email: 'admin@p4a.invalid', password: 'AdminPassword123!'
        });
        const orgB = await authSession(API, '/auth/register', {
            companyName: 'Workforce Org B', firstName: 'Bob', lastName: 'Admin',
            email: 'admin@p4b.invalid', password: 'AdminPassword123!'
        });

        // Create Location & 2 Zones in Org A (Zone 1 w/ geofence 28.6139, 77.2090, radius 150m)
        const loc = await (await fetch(`${API}/locations`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ name: 'Metro Hub', address: '10 Sector A' })
        })).json();
        const zone1 = await (await fetch(`${API}/zones`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ location_id: loc.id, name: 'North Yard', latitude: 28.6139, longitude: 77.2090, geofence_radius_m: 150 })
        })).json();
        const zone2 = await (await fetch(`${API}/zones`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ location_id: loc.id, name: 'South Yard' })
        })).json();

        // Update Zone 2 geofence via PATCH
        const z2Patch = await fetch(`${API}/zones/${zone2.id}`, {
            method: 'PATCH', headers: mutHeaders(orgA),
            body: JSON.stringify({ latitude: 28.7000, longitude: 77.3000, geofence_radius_m: 200 })
        });
        assert.strictEqual(z2Patch.status, 200);

        async function createUser(email, role_name, first_name, last_name) {
            const r = await fetch(`${API}/users`, {
                method: 'POST', headers: mutHeaders(orgA),
                body: JSON.stringify({ email, password: 'UserPassword123!', role_name, first_name, last_name })
            });
            assert.strictEqual(r.status, 201);
            return await authSession(API, '/auth/login', { email, password: 'UserPassword123!' });
        }

        const ops1 = await createUser('ops1@p4a.invalid', 'OPERATIONS MANAGER', 'Owen', 'Ops1');
        const sup1 = await createUser('sup1@p4a.invalid', 'SITE / CREW SUPERVISOR', 'Sam', 'Sup1');
        const maint1 = await createUser('maint1@p4a.invalid', 'MAINTENANCE STAFF', 'Mia', 'Maint1');
        const fw1 = await createUser('fw1@p4a.invalid', 'FIELD WORKER', 'Fred', 'Worker1');
        const fw2 = await createUser('fw2@p4a.invalid', 'FIELD WORKER', 'Fay', 'Worker2');

        // Assign sup1 to Zone 1 via responsibility API; fw1 & maint1 to Zone 1; fw2 to Zone 2
        assert.strictEqual((await fetch(`${API}/responsibilities/assign`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ zone_id: zone1.id, user_id: sup1.user.id, responsibility_role: 'SUPERVISOR', reason: 'P4 setup' })
        })).status, 201);

        await fetch(`${API}/employees/${fw1.user.employee_id}`, {
            method: 'PATCH', headers: mutHeaders(orgA),
            body: JSON.stringify({ zone_ids: [zone1.id], start_date: '2026-01-01', employment_status: 'ACTIVE', availability_status: 'AVAILABLE', phone: '555-0101' })
        });
        await fetch(`${API}/employees/${maint1.user.employee_id}`, {
            method: 'PATCH', headers: mutHeaders(orgA),
            body: JSON.stringify({ zone_ids: [zone1.id] })
        });
        await fetch(`${API}/employees/${fw2.user.employee_id}`, {
            method: 'PATCH', headers: mutHeaders(orgA),
            body: JSON.stringify({ zone_ids: [zone2.id] })
        });

        // =========================================================================
        // 1. Teams & Memberships
        // =========================================================================
        const teamRes = await fetch(`${API}/teams`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ name: 'Alpha Crew', description: 'North Yard specialists', zone_id: zone1.id })
        });
        assert.strictEqual(teamRes.status, 201);
        const team = await teamRes.json();

        // Duplicate team name -> 409
        const dupTeam = await fetch(`${API}/teams`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ name: 'alpha crew' })
        });
        assert.strictEqual(dupTeam.status, 409);

        // Add fw1 as lead via Supervisor in Zone 1
        const addMem = await fetch(`${API}/teams/${team.id}/members`, {
            method: 'POST', headers: mutHeaders(sup1),
            body: JSON.stringify({ employee_id: fw1.user.employee_id, is_lead: true })
        });
        assert.strictEqual(addMem.status, 201);

        // =========================================================================
        // 2. Schedules, Overnight Shifts, Timezones & Overlap Conflicts
        // =========================================================================
        // Pure unit check: timezone & overnight overlap
        const tzParts = getZonedParts(new Date('2026-12-11T18:45:00Z'), 'Asia/Kolkata');
        assert.strictEqual(tzParts.workDate, '2026-12-12');
        assert.strictEqual(shiftsOverlap(
            { start_time: '22:00', end_time: '06:00', effective_start_date: '2026-01-01', recurrence_days: '[1,2,3,4,5]' },
            { start_time: '05:00', end_time: '13:00', effective_start_date: '2026-01-01', recurrence_days: '[1,2,3,4,5]' }
        ), true);

        const today = new Date().toISOString().slice(0, 10);
        const schedDay = await (await fetch(`${API}/schedules`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({
                name: 'Day Shift', zone_id: zone1.id, start_time: '08:00', end_time: '16:00',
                timezone: 'UTC', effective_start_date: '2026-01-01', break_minutes: 30, grace_minutes: 15
            })
        })).json();
        const schedOverlap = await (await fetch(`${API}/schedules`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({
                name: 'Mid Shift', zone_id: zone1.id, start_time: '12:00', end_time: '20:00',
                timezone: 'UTC', effective_start_date: '2026-01-01'
            })
        })).json();
        const schedNight = await (await fetch(`${API}/schedules`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({
                name: 'Night Shift', zone_id: zone1.id, start_time: '22:00', end_time: '06:00',
                timezone: 'UTC', effective_start_date: '2026-01-01'
            })
        })).json();

        // Assign Day Shift to Alpha Crew (includes fw1)
        const assignDay = await fetch(`${API}/schedules/${schedDay.id}/assign`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ team_id: team.id, start_date: '2026-01-01' })
        });
        assert.strictEqual(assignDay.status, 201);

        // Assigning overlapping Mid Shift to fw1 -> 409 Conflict
        const assignConflict = await fetch(`${API}/schedules/${schedOverlap.id}/assign`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ employee_id: fw1.user.employee_id, start_date: '2026-01-01' })
        });
        assert.strictEqual(assignConflict.status, 409);

        // Non-overlapping Night Shift succeeds -> 201
        const assignNight = await fetch(`${API}/schedules/${schedNight.id}/assign`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ employee_id: fw1.user.employee_id, start_date: '2026-01-01' })
        });
        assert.strictEqual(assignNight.status, 201);

        // =========================================================================
        // 3. GPS-Verified Attendance Policy & Lifecycle
        // =========================================================================
        const cfgRes = await fetch(`${API}/config`, {
            method: 'PUT', headers: mutHeaders(orgA),
            body: JSON.stringify({
                policies: {
                    attendance: { mode: 'gps_verified', gps_radius_meters: 150, gps_accuracy_tolerance_meters: 200, allow_breaks: true }
                }
            })
        });
        assert.strictEqual(cfgRes.status, 200);

        // Invalid GPS coordinates -> 400
        const badGps = await fetch(`${API}/attendance/events`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({ event_type: 'CHECK_IN', latitude: 999, longitude: 77.2090 })
        });
        assert.strictEqual(badGps.status, 400);

        // Outside geofence -> 403
        const outsideGps = await fetch(`${API}/attendance/events`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({ event_type: 'CHECK_IN', latitude: 28.6500, longitude: 77.2090, accuracy_m: 15 })
        });
        assert.strictEqual(outsideGps.status, 403);

        // Future client_timestamp (>5 min) -> 400
        const futureTs = await fetch(`${API}/attendance/events`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({
                event_type: 'CHECK_IN', latitude: 28.6139, longitude: 77.2090, accuracy_m: 10,
                client_timestamp: new Date(Date.now() + 3600000).toISOString()
            })
        });
        assert.strictEqual(futureTs.status, 400);

        // Inside geofence -> 201 VERIFIED
        const tIn = new Date(Date.now() - 120 * 60000).toISOString();
        const tBreakStart = new Date(Date.now() - 60 * 60000).toISOString();
        const tBreakEnd = new Date(Date.now() - 45 * 60000).toISOString();
        const tOut = new Date(Date.now() - 5 * 60000).toISOString();

        const checkInOk = await fetch(`${API}/attendance/events`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({
                event_type: 'CHECK_IN', idempotency_key: 'fw1-in-1',
                latitude: 28.6140, longitude: 77.2091, accuracy_m: 12,
                client_timestamp: tIn
            })
        });
        assert.strictEqual(checkInOk.status, 201);
        const ciData = await checkInOk.json();
        assert.strictEqual(ciData.verification.outcome, 'VERIFIED');
        assert.strictEqual(ciData.session.verification_status, 'VERIFIED');

        // Duplicate active check-in -> 409
        const dupIn = await fetch(`${API}/attendance/events`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({ event_type: 'CHECK_IN', latitude: 28.6140, longitude: 77.2091, accuracy_m: 10 })
        });
        assert.strictEqual(dupIn.status, 409);

        // Break start & break end
        assert.strictEqual((await fetch(`${API}/attendance/events`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({ event_type: 'BREAK_START', client_timestamp: tBreakStart, latitude: 28.6140, longitude: 77.2091, accuracy_m: 10 })
        })).status, 201);

        assert.strictEqual((await fetch(`${API}/attendance/events`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({ event_type: 'BREAK_END', client_timestamp: tBreakEnd, latitude: 28.6140, longitude: 77.2091, accuracy_m: 10 })
        })).status, 201);

        // Check-out -> computes 15 min break & ~100 min recorded work
        const checkOutOk = await fetch(`${API}/attendance/events`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({ event_type: 'CHECK_OUT', client_timestamp: tOut, latitude: 28.6140, longitude: 77.2091, accuracy_m: 10 })
        });
        assert.strictEqual(checkOutOk.status, 201);
        const coData = await checkOutOk.json();
        assert.strictEqual(coData.session.status, 'CHECKED_OUT');
        assert.strictEqual(coData.session.total_break_minutes, 15);
        assert.strictEqual(coData.session.recorded_minutes, 100);

        // Duplicate check-out -> 409
        assert.strictEqual((await fetch(`${API}/attendance/events`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({ event_type: 'CHECK_OUT', latitude: 28.6140, longitude: 77.2091, accuracy_m: 10 })
        })).status, 409);

        // Low GPS accuracy -> PENDING_REVIEW (not rejected as misconduct!)
        const lowAccRes = await fetch(`${API}/attendance/events`, {
            method: 'POST', headers: mutHeaders(maint1),
            body: JSON.stringify({ event_type: 'CHECK_IN', latitude: 28.6140, longitude: 77.2091, accuracy_m: 350 })
        });
        assert.strictEqual(lowAccRes.status, 201);
        const lowAccData = await lowAccRes.json();
        assert.strictEqual(lowAccData.verification.outcome, 'PENDING_REVIEW');
        assert.strictEqual(lowAccData.session.verification_status, 'PENDING_REVIEW');

        // =========================================================================
        // 4. Offline Sync & Idempotency
        // =========================================================================
        const offInTs = new Date(Date.now() - 90 * 60000).toISOString();
        const offOutTs = new Date(Date.now() - 10 * 60000).toISOString();
        const syncRes = await fetch(`${API}/attendance/sync`, {
            method: 'POST', headers: mutHeaders(fw2),
            body: JSON.stringify({
                events: [
                    { idempotency_key: 'off-fw2-in', event_type: 'CHECK_IN', client_timestamp: offInTs, latitude: 28.7000, longitude: 77.3000, accuracy_m: 10 },
                    { idempotency_key: 'off-fw2-out', event_type: 'CHECK_OUT', client_timestamp: offOutTs, latitude: 28.7000, longitude: 77.3000, accuracy_m: 10 }
                ]
            })
        });
        assert.strictEqual(syncRes.status, 200);
        const syncJson = await syncRes.json();
        assert.strictEqual(syncJson.results[0].status, 'SYNCED');
        assert.strictEqual(syncJson.results[0].verification_outcome, 'PENDING_REVIEW'); // Offline NEVER auto-verified!
        assert.strictEqual(syncJson.results[1].status, 'SYNCED');

        // Repeat same offline sync -> DUPLICATE
        const syncDup = await (await fetch(`${API}/attendance/sync`, {
            method: 'POST', headers: mutHeaders(fw2),
            body: JSON.stringify({
                events: [{ idempotency_key: 'off-fw2-in', event_type: 'CHECK_IN', client_timestamp: offInTs }]
            })
        })).json();
        assert.strictEqual(syncDup.results[0].status, 'DUPLICATE');

        // =========================================================================
        // 5. Attendance Corrections, Self-Approval Block & Multi-Manager Ambiguity
        // =========================================================================
        const corrRes = await fetch(`${API}/attendance/corrections`, {
            method: 'POST', headers: mutHeaders(fw1),
            body: JSON.stringify({
                session_id: ciData.session.id,
                reason: 'Forgot to end break on time',
                requested_break_minutes: 10
            })
        });
        assert.strictEqual(corrRes.status, 201);
        const corr = await corrRes.json();

        // Worker cannot approve own correction -> 403
        const selfReview = await fetch(`${API}/attendance/corrections/${corr.id}/review`, {
            method: 'PATCH', headers: mutHeaders(fw1),
            body: JSON.stringify({ decision: 'APPROVED', review_notes: 'Self approve' })
        });
        assert.strictEqual(selfReview.status, 403);

        // Assigned Supervisor (Zone 1) approves correction -> 200 & updates recorded_minutes
        const supApprove = await fetch(`${API}/attendance/corrections/${corr.id}/review`, {
            method: 'PATCH', headers: mutHeaders(sup1),
            body: JSON.stringify({ decision: 'APPROVED', review_notes: 'Verified with crew lead' })
        });
        assert.strictEqual(supApprove.status, 200);

        const updatedSessions = await (await fetch(`${API}/attendance/sessions?employee_id=${fw1.user.employee_id}`, { headers: getHeaders(orgA) })).json();
        const updatedCi = updatedSessions.find(s => s.id === ciData.session.id);
        assert.strictEqual(updatedCi.total_break_minutes, 10);
        assert.strictEqual(updatedCi.recorded_minutes, 105);
        assert.strictEqual(updatedCi.verification_status, 'SUPERVISOR_CONFIRMED');

        // Multi-manager ambiguity on Zone 2 (no Supervisor assigned) when 2nd Ops Manager exists
        await createUser('ops2@p4a.invalid', 'OPERATIONS MANAGER', 'Olivia', 'Ops2');
        const fw2Sessions = await (await fetch(`${API}/attendance/sessions`, { headers: getHeaders(fw2) })).json();
        const corr2 = await (await fetch(`${API}/attendance/corrections`, {
            method: 'POST', headers: mutHeaders(fw2),
            body: JSON.stringify({ session_id: fw2Sessions[0].id, reason: 'Offline check-out adjustment', requested_break_minutes: 5 })
        })).json();
        const ambigReview = await fetch(`${API}/attendance/corrections/${corr2.id}/review`, {
            method: 'PATCH', headers: mutHeaders(ops1),
            body: JSON.stringify({ decision: 'APPROVED', review_notes: 'Attempt without zone manager assignment' })
        });
        assert.strictEqual(ambigReview.status, 409);

        // =========================================================================
        // 6. Remote Workforce Overview & Cross-Organization Isolation
        // =========================================================================
        const ovAdmin = await (await fetch(`${API}/attendance/overview?work_date=${today}`, { headers: getHeaders(orgA) })).json();
        assert.ok(ovAdmin.summary.total_active_employees >= 5);
        assert.ok(ovAdmin.summary.scheduled_today >= 1);

        // Supervisor overview only sees Zone 1 crew (excludes fw2 in Zone 2)
        const ovSup = await (await fetch(`${API}/attendance/overview?work_date=${today}`, { headers: getHeaders(sup1) })).json();
        assert.strictEqual(ovSup.employees.some(e => e.id === fw2.user.employee_id), false);

        // Field Worker cannot access overview -> 403
        assert.strictEqual((await fetch(`${API}/attendance/overview`, { headers: getHeaders(fw1) })).status, 403);

        // Org B cannot see Org A teams, schedules, or sessions
        assert.strictEqual((await (await fetch(`${API}/teams`, { headers: getHeaders(orgB) })).json()).length, 0);
        assert.strictEqual((await (await fetch(`${API}/schedules`, { headers: getHeaders(orgB) })).json()).length, 0);
        assert.strictEqual((await (await fetch(`${API}/attendance/sessions`, { headers: getHeaders(orgB) })).json()).length, 0);

        // =========================================================================
        // 7. Final Quality Review: Edge Cases (DST, Overnight Post-Midnight, Geofence Margin, Scope, Deactivation)
        // =========================================================================
        const { evaluateAttendanceGeofence } = require('../server/policies/geofence.policy');
        const scheduleService = require('../server/services/schedule.service');

        // Geofence boundary accuracy margin: 165m from 150m radius with 30m accuracy -> PENDING_REVIEW
        const marginRes = evaluateAttendanceGeofence({
            zone: { latitude: 28.6139, longitude: 77.2090, geofence_radius_m: 150 },
            latitude: 28.61538, longitude: 77.2090, accuracy_m: 30
        });
        assert.strictEqual(marginRes.outcome, 'PENDING_REVIEW');

        // Very large accuracy radius does NOT auto-verify even if inside
        const hugeAccRes = evaluateAttendanceGeofence({
            zone: { latitude: 28.6139, longitude: 77.2090, geofence_radius_m: 150 },
            latitude: 28.6139, longitude: 77.2090, accuracy_m: 500
        });
        assert.strictEqual(hugeAccRes.outcome, 'PENDING_REVIEW');

        // DST transition check in America/New_York (spring forward 2026-03-08 & fall back 2026-11-01)
        const dstSpring = getZonedParts(new Date('2026-03-08T07:30:00Z'), 'America/New_York');
        assert.strictEqual(dstSpring.workDate, '2026-03-08');
        assert.strictEqual(dstSpring.minutesOfDay, 210); // 03:30 EDT (UTC-4)
        const dstFall = getZonedParts(new Date('2026-11-01T06:30:00Z'), 'America/New_York');
        assert.strictEqual(dstFall.workDate, '2026-11-01');
        assert.strictEqual(dstFall.minutesOfDay, 90); // 01:30 EST (UTC-5)

        // Overnight post-midnight matching (22:00-06:00 shift checked at 00:30 next UTC day)
        const fw1OvernightMatch = await scheduleService.findMatchingScheduleForEmployee(
            orgA.user.organization_id,
            fw1.user.employee_id,
            new Date('2026-12-12T00:30:00Z')
        );
        // schedDay is first in list unless we check schedNight specifically, so test with an employee assigned ONLY to schedNight
        const fwNightOnly = await createUser('fwnight@p4a.invalid', 'FIELD WORKER', 'Nina', 'Night');
        await fetch(`${API}/schedules/${schedNight.id}/assign`, {
            method: 'POST', headers: mutHeaders(ops1),
            body: JSON.stringify({ employee_id: fwNightOnly.user.employee_id, start_date: '2026-01-01' })
        });
        const nightPostMidnight = await scheduleService.findMatchingScheduleForEmployee(
            orgA.user.organization_id,
            fwNightOnly.user.employee_id,
            new Date('2026-12-12T00:30:00Z')
        );
        assert.ok(nightPostMidnight && nightPostMidnight.isOvernight);
        assert.strictEqual(nightPostMidnight.workDate, '2026-12-11');
        assert.strictEqual(nightPostMidnight.minutesOfDay, 1470); // 24*60 + 30 -> 150m after 22:00

        // Supervisor in Zone 1 cannot view session events for fw2 in Zone 2 -> 403
        const fw2EvRes = await fetch(`${API}/attendance/sessions/${fw2Sessions[0].id}/events`, { headers: getHeaders(sup1) });
        assert.strictEqual(fw2EvRes.status, 403);

        // Supervisor can confirm maint1's PENDING_REVIEW session in Zone 1 -> SUPERVISOR_CONFIRMED
        const maintSessions = await (await fetch(`${API}/attendance/sessions`, { headers: getHeaders(maint1) })).json();
        const confirmRes = await fetch(`${API}/attendance/sessions/${maintSessions[0].id}/confirm`, {
            method: 'POST', headers: mutHeaders(sup1),
            body: JSON.stringify({ notes: 'Verified on site' })
        });
        assert.strictEqual(confirmRes.status, 200);
        assert.strictEqual((await confirmRes.json()).verification_status, 'SUPERVISOR_CONFIRMED');

        // Shift-based mode blocks employee without active schedule -> 403
        await fetch(`${API}/config`, {
            method: 'PUT', headers: mutHeaders(orgA),
            body: JSON.stringify({ policies: { attendance: { mode: 'shift_based' } } })
        });
        const noShiftCheckIn = await fetch(`${API}/attendance/events`, {
            method: 'POST', headers: mutHeaders(fw2),
            body: JSON.stringify({ event_type: 'CHECK_IN' })
        });
        assert.strictEqual(noShiftCheckIn.status, 403);

        // Stale offline timestamp (>7 days old) flagged PENDING_REVIEW with stale reason
        await fetch(`${API}/config`, {
            method: 'PUT', headers: mutHeaders(orgA),
            body: JSON.stringify({ policies: { attendance: { mode: 'manual' } } })
        });
        const staleTs = new Date(Date.now() - 10 * 24 * 3600 * 1000).toISOString();
        const staleSync = await (await fetch(`${API}/attendance/sync`, {
            method: 'POST', headers: mutHeaders(fwNightOnly),
            body: JSON.stringify({ events: [{ idempotency_key: 'stale-night-1', event_type: 'CHECK_IN', client_timestamp: staleTs }] })
        })).json();
        assert.strictEqual(staleSync.results[0].status, 'SYNCED');
        assert.strictEqual(staleSync.results[0].verification_outcome, 'PENDING_REVIEW');

        // Deactivated user cannot sync offline events -> 401
        await fetch(`${API}/users/${fwNightOnly.user.id}/status`, {
            method: 'PATCH', headers: mutHeaders(orgA),
            body: JSON.stringify({ is_active: false })
        });
        const deactSync = await fetch(`${API}/attendance/sync`, {
            method: 'POST', headers: mutHeaders(fwNightOnly),
            body: JSON.stringify({ events: [{ idempotency_key: 'deact-1', event_type: 'CHECK_OUT', client_timestamp: new Date().toISOString() }] })
        });
        assert.strictEqual(deactSync.status, 401);

        // Admin rejects corr2 with reason -> REJECTED without altering fw2 session
        await fetch(`${API}/responsibilities/assign`, {
            method: 'POST', headers: mutHeaders(orgA),
            body: JSON.stringify({ zone_id: zone2.id, user_id: ops1.user.id, responsibility_role: 'OPERATIONS_MANAGER', reason: 'Resolve Zone 2' })
        });
        const rejRes = await fetch(`${API}/attendance/corrections/${corr2.id}/review`, {
            method: 'PATCH', headers: mutHeaders(ops1),
            body: JSON.stringify({ decision: 'REJECTED', review_notes: 'Break duration confirmed accurate' })
        });
        assert.strictEqual(rejRes.status, 200);
        assert.strictEqual((await rejRes.json()).status, 'REJECTED');

        console.log('ALL PHASE 4 WORKFORCE & ATTENDANCE TESTS PASSED!');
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
