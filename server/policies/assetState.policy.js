/**
 * Asset State & Lifecycle Transition Policy (Phase 3)
 * Enforces independent dimensions: Lifecycle, Operational Condition, Allocation (derived), Monitoring.
 */

const LIFECYCLE_STATES = Object.freeze(['ACTIVE', 'RETIRED', 'DISPOSED']);
const OPERATIONAL_CONDITIONS = Object.freeze(['SERVICEABLE', 'FAULTY', 'UNDER_MAINTENANCE', 'UNSAFE']);
const ALLOCATION_STATES = Object.freeze(['AVAILABLE', 'RESERVED', 'ASSIGNED', 'IN_USE', 'IN_TRANSIT', 'UNAVAILABLE']);
const MONITORING_STATES = Object.freeze([
    'DETECTED',
    'WEAK_SIGNAL',
    'UNDETECTED',
    'MONITORING_UNAVAILABLE',
    'NOT_MONITORED'
]);

const VALID_LIFECYCLE_TRANSITIONS = Object.freeze({
    ACTIVE: ['RETIRED', 'DISPOSED'],
    RETIRED: ['ACTIVE', 'DISPOSED'],
    DISPOSED: []
});

const VALID_CONDITION_TRANSITIONS = Object.freeze({
    SERVICEABLE: ['FAULTY', 'UNDER_MAINTENANCE', 'UNSAFE'],
    FAULTY: ['SERVICEABLE', 'UNDER_MAINTENANCE', 'UNSAFE'],
    UNDER_MAINTENANCE: ['SERVICEABLE', 'FAULTY', 'UNSAFE'],
    UNSAFE: ['SERVICEABLE', 'UNDER_MAINTENANCE', 'FAULTY']
});

function normalizeLifecycle(raw) {
    const val = String(raw || 'ACTIVE').trim().toUpperCase();
    return LIFECYCLE_STATES.includes(val) ? val : null;
}

function normalizeCondition(raw) {
    const val = String(raw || 'SERVICEABLE').trim().toUpperCase();
    if (['EXCELLENT', 'GOOD', 'FAIR'].includes(val)) return 'SERVICEABLE';
    if (['POOR', 'DAMAGED'].includes(val)) return 'FAULTY';
    return OPERATIONAL_CONDITIONS.includes(val) ? val : null;
}

function validateLifecycleTransition(currentState, nextState, { hasActiveAssignment = false, hasActiveReservation = false, reason = '' } = {}) {
    const cur = normalizeLifecycle(currentState) || 'ACTIVE';
    const nxt = normalizeLifecycle(nextState);
    if (!nxt) {
        return { valid: false, status: 400, error: `Invalid lifecycle status: ${nextState}` };
    }
    if (cur === nxt) return { valid: true };
    const allowed = VALID_LIFECYCLE_TRANSITIONS[cur] || [];
    if (!allowed.includes(nxt)) {
        return { valid: false, status: 409, error: `Cannot transition asset lifecycle from ${cur} to ${nxt}` };
    }
    if ((nxt === 'RETIRED' || nxt === 'DISPOSED') && hasActiveAssignment) {
        return { valid: false, status: 409, error: 'Cannot retire or dispose an asset with an active assignment; return equipment first' };
    }
    if ((nxt === 'RETIRED' || nxt === 'DISPOSED') && hasActiveReservation) {
        return { valid: false, status: 409, error: 'Cannot retire or dispose an asset with an active reservation; cancel reservation first' };
    }
    if ((nxt === 'RETIRED' || nxt === 'DISPOSED' || (cur === 'RETIRED' && nxt === 'ACTIVE')) && !String(reason || '').trim()) {
        return { valid: false, status: 400, error: `A documented reason is required to transition lifecycle to ${nxt}` };
    }
    return { valid: true };
}

function validateConditionTransition(currentCond, nextCond, actorRole) {
    const cur = normalizeCondition(currentCond) || 'SERVICEABLE';
    const nxt = normalizeCondition(nextCond);
    if (!nxt) {
        return { valid: false, status: 400, error: `Invalid operational condition: ${nextCond}` };
    }
    if (cur === nxt) return { valid: true };
    const allowed = VALID_CONDITION_TRANSITIONS[cur] || [];
    if (!allowed.includes(nxt)) {
        return { valid: false, status: 409, error: `Invalid condition transition from ${cur} to ${nxt}` };
    }
    if (cur === 'UNSAFE' && nxt === 'SERVICEABLE') {
        if (!['ADMIN', 'OPERATIONS MANAGER', 'MAINTENANCE STAFF'].includes(actorRole)) {
            return { valid: false, status: 403, error: 'Only Maintenance Staff, Operations Manager, or Admin can clear UNSAFE equipment to SERVICEABLE' };
        }
    }
    return { valid: true };
}

function canAllocateAsset(asset) {
    if (!asset) return { allowed: false, reason: 'Asset not found' };
    const lifecycle = normalizeLifecycle(asset.lifecycle_status) || 'ACTIVE';
    const cond = normalizeCondition(asset.operational_condition) || 'SERVICEABLE';
    if (lifecycle !== 'ACTIVE') {
        return { allowed: false, reason: `Asset cannot be allocated because lifecycle status is ${lifecycle}` };
    }
    if (cond !== 'SERVICEABLE') {
        return { allowed: false, reason: `Asset cannot be allocated because operational condition is ${cond}` };
    }
    if (asset.status === 'IN_MAINTENANCE' || asset.status === 'RETIRED' || asset.status === 'ARCHIVED' || asset.status === 'MISSING') {
        return { allowed: false, reason: `Asset cannot be allocated while status is ${asset.status}` };
    }
    return { allowed: true };
}

function deriveAllocationStatus(asset, { hasActiveAssignment = false, hasActiveReservationNow = false, hasInProgressTask = false } = {}) {
    if (hasActiveAssignment) {
        return hasInProgressTask ? 'IN_USE' : 'ASSIGNED';
    }
    if (hasActiveReservationNow) {
        return 'RESERVED';
    }
    const alloc = canAllocateAsset(asset);
    return alloc.allowed ? 'AVAILABLE' : 'UNAVAILABLE';
}

module.exports = {
    LIFECYCLE_STATES,
    OPERATIONAL_CONDITIONS,
    ALLOCATION_STATES,
    MONITORING_STATES,
    normalizeLifecycle,
    normalizeCondition,
    validateLifecycleTransition,
    validateConditionTransition,
    canAllocateAsset,
    deriveAllocationStatus
};
