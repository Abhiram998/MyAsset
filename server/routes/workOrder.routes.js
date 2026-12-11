const express = require('express');
const workOrderController = require('../controllers/workOrder.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

router.get('/progress/summary', workOrderController.getProgressSummary);
router.get('/exceptions', workOrderController.listExceptions);
router.post('/exceptions', workOrderController.createException);
router.patch('/exceptions/:id/review', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']), workOrderController.reviewException);

router.get('/', workOrderController.list);
router.post('/', requireRole(['ADMIN', 'OPERATIONS MANAGER']), workOrderController.create);
router.get('/:id', workOrderController.getById);
router.patch('/:id/status', requireRole(['ADMIN', 'OPERATIONS MANAGER']), workOrderController.transitionStatus);
router.post('/:id/tasks', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']), workOrderController.addTask);

module.exports = router;
