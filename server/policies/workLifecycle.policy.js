/**
 * Phase 5: Work Order & Task Lifecycle State Machine
 */

const WORK_ORDER_STATES = Object.freeze(['DRAFT', 'PLANNED', 'ACTIVE', 'ON_HOLD', 'PENDING_VERIFICATION', 'COMPLETED', 'CANCELLED']);
const WORK_ORDER_TRANSITIONS = Object.freeze({
    DRAFT: ['PLANNED', 'ACTIVE', 'CANCELLED'],
    PLANNED: ['ACTIVE', 'ON_HOLD', 'CANCELLED'],
    ACTIVE: ['ON_HOLD', 'PENDING_VERIFICATION', 'COMPLETED', 'CANCELLED'],
    ON_HOLD: ['PLANNED', 'ACTIVE', 'CANCELLED'],
    PENDING_VERIFICATION: ['ACTIVE', 'COMPLETED', 'ON_HOLD', 'CANCELLED'],
    COMPLETED: [],
    CANCELLED: []
});

const TASK_STATES = Object.freeze([
    'CREATED',
    'ASSIGNED',
    'IN_PROGRESS',
    'SUBMITTED',
    'CORRECTION_REQUESTED',
    'VERIFIED',
    'COMPLETED',
    'ON_HOLD',
    'CANCELLED'
]);

const TASK_TRANSITIONS = Object.freeze({
    CREATED: ['ASSIGNED', 'IN_PROGRESS', 'ON_HOLD', 'CANCELLED'],
    ASSIGNED: ['IN_PROGRESS', 'ON_HOLD', 'CANCELLED'],
    IN_PROGRESS: ['SUBMITTED', 'ON_HOLD', 'CANCELLED'],
    CORRECTION_REQUESTED: ['IN_PROGRESS', 'SUBMITTED', 'ON_HOLD', 'CANCELLED'],
    SUBMITTED: ['VERIFIED', 'COMPLETED', 'CORRECTION_REQUESTED', 'IN_PROGRESS', 'ON_HOLD'],
    ON_HOLD: ['ASSIGNED', 'IN_PROGRESS', 'CANCELLED'],
    VERIFIED: ['COMPLETED'],
    COMPLETED: [],
    CANCELLED: []
});

function normalizeTaskStatus(raw) {
    const val = String(raw || '').trim().toUpperCase();
    if (val === 'IN PROGRESS') return 'IN_PROGRESS';
    if (val === 'VERIFICATION') return 'SUBMITTED';
    return TASK_STATES.includes(val) ? val : null;
}

function validateWorkOrderTransition(currentStatus, nextStatus, { reason = '', allTasksCompleted = true, taskCount = 0 } = {}) {
    const cur = String(currentStatus || 'DRAFT').toUpperCase();
    const nxt = String(nextStatus || '').toUpperCase();
    if (!WORK_ORDER_STATES.includes(nxt)) {
        return { valid: false, status: 400, error: `Invalid work order status: ${nextStatus}` };
    }
    if (cur === nxt) return { valid: true };
    const allowed = WORK_ORDER_TRANSITIONS[cur] || [];
    if (!allowed.includes(nxt)) {
        return { valid: false, status: 409, error: `Cannot transition work order from ${cur} to ${nxt}` };
    }
    if ((nxt === 'ON_HOLD' || nxt === 'CANCELLED') && !String(reason || '').trim()) {
        return { valid: false, status: 400, error: `A documented reason is required to mark work order as ${nxt}` };
    }
    if (nxt === 'COMPLETED' && taskCount > 0 && !allTasksCompleted) {
        return { valid: false, status: 409, error: 'Work order cannot be completed until all tasks are verified as completed' };
    }
    return { valid: true };
}

function validateTaskTransition(currentStatus, nextStatus) {
    const cur = normalizeTaskStatus(currentStatus) || 'ASSIGNED';
    const nxt = normalizeTaskStatus(nextStatus);
    if (!nxt) {
        return { valid: false, status: 400, error: `Invalid task status: ${nextStatus}` };
    }
    if (cur === nxt) return { valid: true };
    const allowed = TASK_TRANSITIONS[cur] || [];
    if (!allowed.includes(nxt)) {
        return { valid: false, status: 409, error: `Invalid task transition from ${cur} to ${nxt}` };
    }
    return { valid: true, current: cur, next: nxt };
}

module.exports = {
    WORK_ORDER_STATES,
    TASK_STATES,
    normalizeTaskStatus,
    validateWorkOrderTransition,
    validateTaskTransition
};
