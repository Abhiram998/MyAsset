/**
 * Phase 6: Authorized Inter-Location Asset Transfer Lifecycle State Machine
 */

const TRANSFER_STATES = Object.freeze([
    'REQUESTED',
    'APPROVED',
    'READY_FOR_DISPATCH',
    'IN_TRANSIT',
    'RECEIVED',
    'COMPLETED',
    'REJECTED',
    'CANCELLED',
    'DISPUTED'
]);

const ACTIVE_TRANSFER_STATES = Object.freeze([
    'REQUESTED',
    'APPROVED',
    'READY_FOR_DISPATCH',
    'IN_TRANSIT',
    'DISPUTED'
]);

const TRANSFER_TRANSITIONS = Object.freeze({
    REQUESTED: ['APPROVED', 'REJECTED', 'CANCELLED'],
    APPROVED: ['READY_FOR_DISPATCH', 'IN_TRANSIT', 'CANCELLED'],
    READY_FOR_DISPATCH: ['IN_TRANSIT', 'CANCELLED'],
    IN_TRANSIT: ['RECEIVED', 'COMPLETED', 'DISPUTED'],
    RECEIVED: ['COMPLETED', 'DISPUTED'],
    DISPUTED: ['COMPLETED', 'CANCELLED'],
    COMPLETED: [],
    REJECTED: [],
    CANCELLED: []
});

function validateTransferTransition(currentStatus, nextStatus, { reason = '' } = {}) {
    const cur = String(currentStatus || '').trim().toUpperCase();
    const nxt = String(nextStatus || '').trim().toUpperCase();
    if (!TRANSFER_STATES.includes(nxt)) {
        return { valid: false, status: 400, error: `Invalid transfer status: ${nextStatus}` };
    }
    if (cur === nxt) return { valid: true };
    const allowed = TRANSFER_TRANSITIONS[cur] || [];
    if (!allowed.includes(nxt)) {
        return { valid: false, status: 409, error: `Cannot transition transfer from ${cur} to ${nxt}` };
    }
    if (['REJECTED', 'CANCELLED', 'DISPUTED'].includes(nxt) && !String(reason || '').trim()) {
        return { valid: false, status: 400, error: `A documented reason is required to mark transfer as ${nxt}` };
    }
    return { valid: true };
}

function isTransferOverdue(transfer, now = new Date()) {
    if (!transfer || !transfer.expected_arrival_at) return false;
    if (!['APPROVED', 'READY_FOR_DISPATCH', 'IN_TRANSIT'].includes(transfer.status)) return false;
    return new Date(transfer.expected_arrival_at) < now;
}

module.exports = {
    TRANSFER_STATES,
    ACTIVE_TRANSFER_STATES,
    validateTransferTransition,
    isTransferOverdue
};
