/**
 * Shared Unified Request & Approval Contract (Phase 1.8 Foundation)
 * Prevents fragmented incompatible approval systems in later phases.
 */

const REQUEST_TYPES = Object.freeze([
    'ASSET_TRANSFER',
    'EQUIPMENT_REPLACEMENT',
    'MAINTENANCE_REQUEST',
    'ATTENDANCE_CORRECTION',
    'EMPLOYEE_REASSIGNMENT',
    'TASK_EXTENSION',
    'OPERATIONAL_EXCEPTION'
]);

const REQUEST_STATUSES = Object.freeze([
    'PENDING',
    'APPROVED',
    'REJECTED',
    'CANCELLED'
]);

const VALID_TRANSITIONS = Object.freeze({
    PENDING: ['APPROVED', 'REJECTED', 'CANCELLED'],
    APPROVED: [],
    REJECTED: [],
    CANCELLED: []
});

const APPROVER_ROLES_BY_TYPE = Object.freeze({
    ASSET_TRANSFER: ['ADMIN', 'OPERATIONS MANAGER'],
    EQUIPMENT_REPLACEMENT: ['ADMIN', 'OPERATIONS MANAGER'],
    MAINTENANCE_REQUEST: ['ADMIN', 'OPERATIONS MANAGER', 'MAINTENANCE STAFF'],
    ATTENDANCE_CORRECTION: ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR'],
    EMPLOYEE_REASSIGNMENT: ['ADMIN', 'OPERATIONS MANAGER'],
    TASK_EXTENSION: ['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR'],
    OPERATIONAL_EXCEPTION: ['ADMIN', 'OPERATIONS MANAGER']
});

function validateApprovalDecision({ requestType, currentStatus, nextStatus, requesterUserId, actorUserId, actorRole, reason }) {
    if (!REQUEST_TYPES.includes(requestType)) {
        return { valid: false, error: `Unsupported request type: ${requestType}` };
    }
    if (!REQUEST_STATUSES.includes(nextStatus)) {
        return { valid: false, error: `Invalid request status: ${nextStatus}` };
    }
    const allowedNext = VALID_TRANSITIONS[currentStatus] || [];
    if (!allowedNext.includes(nextStatus)) {
        return { valid: false, error: `Cannot transition request from ${currentStatus} to ${nextStatus}` };
    }
    if (nextStatus === 'CANCELLED') {
        if (Number(requesterUserId) !== Number(actorUserId) && actorRole !== 'ADMIN') {
            return { valid: false, error: 'Only the requester or an administrator can cancel this request' };
        }
        return { valid: true };
    }

    const allowedRoles = APPROVER_ROLES_BY_TYPE[requestType] || ['ADMIN', 'OPERATIONS MANAGER'];
    if (!allowedRoles.includes(actorRole)) {
        return { valid: false, error: `Role ${actorRole} is not authorized to decide ${requestType}` };
    }
    if (Number(requesterUserId) === Number(actorUserId)) {
        return { valid: false, error: 'Separation of duties violation: requester cannot approve or reject their own request' };
    }
    if (nextStatus === 'REJECTED' && (!reason || !String(reason).trim())) {
        return { valid: false, error: 'A reason is required when rejecting a request' };
    }
    return { valid: true };
}

module.exports = {
    REQUEST_TYPES,
    REQUEST_STATUSES,
    VALID_TRANSITIONS,
    APPROVER_ROLES_BY_TYPE,
    validateApprovalDecision
};
