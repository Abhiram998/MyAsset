/**
 * Centralized Deny-by-Default Authorization Policy Layer
 * Evaluates role, organization, zone/location scope, custody, task ownership, and workflow state.
 */
const ROLES = Object.freeze({
    ADMIN: 'ADMIN',
    OPS_MANAGER: 'OPERATIONS MANAGER',
    SUPERVISOR: 'SITE / CREW SUPERVISOR',
    MAINTENANCE: 'MAINTENANCE STAFF',
    FIELD_WORKER: 'FIELD WORKER'
});

function isAdminOrOps(user) {
    return Boolean(user && (user.role_name === ROLES.ADMIN || user.role_name === ROLES.OPS_MANAGER));
}

const { normalizeTaskStatus, validateTaskTransition } = require('./workLifecycle.policy');

function canTransitionTaskStatus(user, task, targetStatus) {
    if (!user || !task) return { allowed: false, reason: 'Missing user or task context' };

    const check = validateTaskTransition(task.status, targetStatus);
    if (!check.valid) {
        return { allowed: false, code: check.status || 409, reason: check.error };
    }
    const cur = check.current;
    const nxt = check.next;

    // Verification / rejection / hold / cancel from SUBMITTED is restricted to supervisory/management roles
    if (cur === 'SUBMITTED' && ['VERIFIED', 'COMPLETED', 'CORRECTION_REQUESTED', 'IN_PROGRESS'].includes(nxt)) {
        if (Number(task.assignee_id) === Number(user.employee_id)) {
            return { allowed: false, code: 403, reason: 'Workers cannot verify or approve their own submitted work' };
        }
        if (isAdminOrOps(user) || user.role_name === ROLES.SUPERVISOR) {
            return { allowed: true };
        }
        return { allowed: false, code: 403, reason: 'Only Supervisors or Operations Management can verify or reject completed work' };
    }

    if (nxt === 'VERIFIED' || nxt === 'COMPLETED' || nxt === 'CANCELLED') {
        if (isAdminOrOps(user) || user.role_name === ROLES.SUPERVISOR) {
            return { allowed: true };
        }
        return { allowed: false, code: 403, reason: 'Only Supervisors or Operations Management can complete or cancel tasks' };
    }

    // Execution transitions (CREATED/ASSIGNED -> IN_PROGRESS -> SUBMITTED, or CORRECTION_REQUESTED -> IN_PROGRESS -> SUBMITTED)
    if (isAdminOrOps(user) || user.role_name === ROLES.SUPERVISOR || user.role_name === ROLES.MAINTENANCE) {
        return { allowed: true };
    }
    if (user.role_name === ROLES.FIELD_WORKER) {
        if (task.assignee_id && Number(task.assignee_id) === Number(user.employee_id)) {
            return { allowed: true };
        }
        return { allowed: false, code: 403, reason: 'You can only update your own assigned tasks' };
    }

    return { allowed: false, code: 403, reason: 'Forbidden: Insufficient permissions' };
}

function canReturnAssignment(user, assignment) {
    if (!user || !assignment) return { allowed: false, code: 403, reason: 'Forbidden' };
    if (isAdminOrOps(user) || user.role_name === ROLES.SUPERVISOR) {
        return { allowed: true };
    }
    if (user.role_name === ROLES.FIELD_WORKER) {
        if (Number(assignment.employee_id) === Number(user.employee_id)) {
            return { allowed: true };
        }
        return { allowed: false, code: 403, reason: 'You can only return assets checked out to yourself' };
    }
    return { allowed: false, code: 403, reason: 'Maintenance Staff cannot return operational equipment assignments' };
}

function canModifyTaskChecklistStructure(user) {
    return isAdminOrOps(user) || (user && user.role_name === ROLES.SUPERVISOR);
}

function canToggleTaskChecklist(user, task) {
    if (!user || !task) return false;
    if (isAdminOrOps(user) || user.role_name === ROLES.SUPERVISOR) {
        return true;
    }
    if (user.role_name === ROLES.FIELD_WORKER || user.role_name === ROLES.MAINTENANCE) {
        return Number(task.assignee_id) === Number(user.employee_id);
    }
    return false;
}

function canAddTaskEvidence(user, task) {
    return canToggleTaskChecklist(user, task);
}

module.exports = {
    ROLES,
    isAdminOrOps,
    canTransitionTaskStatus,
    canReturnAssignment,
    canModifyTaskChecklistStructure,
    canToggleTaskChecklist,
    canAddTaskEvidence
};
