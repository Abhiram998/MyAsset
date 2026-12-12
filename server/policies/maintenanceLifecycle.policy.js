/**
 * Phase 6: Maintenance Request Lifecycle State Machine
 * Keeps legacy OPEN / IN PROGRESS / COMPLETED mapped cleanly while supporting the full V2 workflow.
 */

const MAINTENANCE_STATES = Object.freeze([
    'REPORTED',
    'TRIAGED',
    'APPROVED',
    'ASSIGNED',
    'IN_PROGRESS',
    'REPAIR_COMPLETED',
    'INSPECTION_PENDING',
    'CLEARED',
    'CLOSED',
    'ON_HOLD',
    'REJECTED',
    'CANCELLED'
]);

const MAINTENANCE_TRANSITIONS = Object.freeze({
    REPORTED: ['TRIAGED', 'APPROVED', 'ASSIGNED', 'IN_PROGRESS', 'ON_HOLD', 'REJECTED', 'CANCELLED'],
    TRIAGED: ['APPROVED', 'ASSIGNED', 'ON_HOLD', 'REJECTED', 'CANCELLED'],
    APPROVED: ['ASSIGNED', 'IN_PROGRESS', 'ON_HOLD', 'CANCELLED'],
    ASSIGNED: ['IN_PROGRESS', 'ON_HOLD', 'CANCELLED'],
    IN_PROGRESS: ['REPAIR_COMPLETED', 'INSPECTION_PENDING', 'ON_HOLD', 'CANCELLED'],
    ON_HOLD: ['APPROVED', 'ASSIGNED', 'IN_PROGRESS', 'CANCELLED'],
    REPAIR_COMPLETED: ['INSPECTION_PENDING', 'CLEARED', 'CLOSED', 'IN_PROGRESS'],
    INSPECTION_PENDING: ['CLEARED', 'IN_PROGRESS', 'REJECTED'],
    CLEARED: ['CLOSED'],
    CLOSED: [],
    REJECTED: [],
    CANCELLED: []
});

function normalizeMaintenanceStatus(raw) {
    const val = String(raw || '').trim().toUpperCase();
    if (val === 'OPEN') return 'REPORTED';
    if (val === 'IN PROGRESS') return 'IN_PROGRESS';
    if (val === 'COMPLETED') return 'CLOSED';
    return MAINTENANCE_STATES.includes(val) ? val : null;
}

function validateMaintenanceTransition(currentStatus, nextStatus, { reason = '', clearanceRequired = false, hasPassedInspection = false } = {}) {
    const cur = normalizeMaintenanceStatus(currentStatus) || 'REPORTED';
    const nxt = normalizeMaintenanceStatus(nextStatus);
    if (!nxt) {
        return { valid: false, status: 400, error: `Invalid maintenance status: ${nextStatus}` };
    }
    if (cur === nxt) return { valid: true, current: cur, next: nxt };
    const allowed = MAINTENANCE_TRANSITIONS[cur] || [];
    if (!allowed.includes(nxt)) {
        return { valid: false, status: 409, error: `Cannot transition maintenance request from ${cur} to ${nxt}` };
    }
    if (['ON_HOLD', 'REJECTED', 'CANCELLED'].includes(nxt) && !String(reason || '').trim()) {
        return { valid: false, status: 400, error: `A documented reason is required to transition maintenance request to ${nxt}` };
    }
    if ((nxt === 'CLEARED' || nxt === 'CLOSED') && clearanceRequired && !hasPassedInspection) {
        return { valid: false, status: 409, error: 'Formal safety inspection and clearance is required before clearing or closing this maintenance request' };
    }
    return { valid: true, current: cur, next: nxt };
}

module.exports = {
    MAINTENANCE_STATES,
    normalizeMaintenanceStatus,
    validateMaintenanceTransition
};
