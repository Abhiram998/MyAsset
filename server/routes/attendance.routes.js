const express = require('express');
const attendanceController = require('../controllers/attendance.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

router.post('/events', attendanceController.recordEvent);
router.post('/sync', attendanceController.syncBatch);
router.get('/sessions', attendanceController.listSessions);
router.get('/sessions/:id/events', attendanceController.getSessionEvents);
router.post('/sessions/:id/confirm', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']), attendanceController.confirmSession);

router.get('/corrections', attendanceController.listCorrections);
router.post('/corrections', attendanceController.requestCorrection);
router.patch('/corrections/:id/review', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']), attendanceController.reviewCorrection);

router.get('/overview', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']), attendanceController.overview);

module.exports = router;
