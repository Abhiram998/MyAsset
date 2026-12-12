const express = require('express');
const notificationController = require('../controllers/notification.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

router.get('/', notificationController.list);
router.get('/unread-count', notificationController.unreadCount);
router.post('/:id/read', notificationController.markRead);
router.post('/:id/acknowledge', notificationController.acknowledge);

router.get('/preferences', notificationController.getPreferences);
router.put('/preferences', notificationController.updatePreferences);

router.get('/rules', requireRole(['ADMIN', 'OPERATIONS MANAGER']), notificationController.listRules);
router.post('/rules', requireRole(['ADMIN']), notificationController.upsertRule);

router.get('/worker/runs', requireRole(['ADMIN', 'OPERATIONS MANAGER']), notificationController.listWorkerRuns);
router.post('/worker/run', requireRole(['ADMIN', 'OPERATIONS MANAGER']), notificationController.runWorker);

router.get('/scheduled-reports', requireRole(['ADMIN', 'OPERATIONS MANAGER']), notificationController.listScheduledReports);
router.post('/scheduled-reports', requireRole(['ADMIN', 'OPERATIONS MANAGER']), notificationController.createScheduledReport);

module.exports = router;
