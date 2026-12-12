const express = require('express');
const maintenanceController = require('../controllers/maintenance.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

// Real KPI stats & Phase 6 summary
router.get('/stats', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR', 'MAINTENANCE STAFF']), maintenanceController.getStats);
router.get('/summary', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR', 'MAINTENANCE STAFF']), maintenanceController.getSummary);

// Schedules
router.get('/schedules', maintenanceController.getSchedules);
router.post('/schedules', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'MAINTENANCE STAFF']), maintenanceController.createSchedule);
router.patch('/schedules/:id/complete', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'MAINTENANCE STAFF']), maintenanceController.completeSchedule);
router.post('/schedules/:id/complete', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'MAINTENANCE STAFF']), maintenanceController.completeSchedule);

// Requests & Phase 6 Safety Clearance Workflow
router.get('/requests', maintenanceController.getRequests);
router.post('/requests', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR', 'MAINTENANCE STAFF', 'FIELD WORKER']), maintenanceController.createRequest);
router.get('/requests/:id', maintenanceController.getRequestById);
router.patch('/requests/:id/status', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'MAINTENANCE STAFF']), maintenanceController.updateRequestStatus);
router.post('/requests/:id/approve', requireRole(['ADMIN', 'OPERATIONS MANAGER']), maintenanceController.approveRequest);
router.post('/requests/:id/assign', requireRole(['ADMIN', 'OPERATIONS MANAGER']), maintenanceController.assignRequest);
router.patch('/requests/:id/progress', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'MAINTENANCE STAFF']), maintenanceController.updateProgress);
router.post('/requests/:id/parts', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'MAINTENANCE STAFF']), maintenanceController.addPart);
router.post('/requests/:id/inspect', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'MAINTENANCE STAFF']), maintenanceController.recordInspection);

module.exports = router;
