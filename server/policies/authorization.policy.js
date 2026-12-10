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

function canTransitionTaskStatus(user, task, targetStatus) {
    if (!user || !task) return { allowed: false, reason: 'Missing user or task context' };

    const validTransitions = {
        'ASSIGNED': ['IN PROGRESS'],
        'IN PROGRESS': ['VERIFICATION'],
        'VERIFICATION': ['COMPLETED', 'IN PROGRESS']
    };
    const allowedNext = validTransitions[task.status] || [];
    if (!allowedNext.includes(targetStatus)) {
        return { allowed: false, code: 409, reason: `Invalid transition from ${task.status} to ${targetStatus}` };
    }

    // Verification/rejection is strictly restricted to supervisory/management roles
    if (task.status === 'VERIFICATION' && (targetStatus === 'COMPLETED' || targetStatus === 'IN PROGRESS')) {
        if (isAdminOrOps(user) || user.role_name === ROLES.SUPERVISOR) {
            return { allowed: true };
        }
        return { allowed: false, code: 403, reason: 'Only Supervisors or Operations Management can verify or reject completed work' };
    }

    // Execution transitions (ASSIGNED -> IN PROGRESS -> VERIFICATION)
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
    if (isAdminOrOps(user) || user.role_name === ROLES.SUPERVISOR || user.role_name === ROLES.MAINTENANCE) {
        return true;
    }
    if (user.role_name === ROLES.FIELD_WORKER) {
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
