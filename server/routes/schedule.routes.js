const express = require('express');
const scheduleController = require('../controllers/schedule.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

router.get('/', scheduleController.list);
router.post('/', requireRole(['ADMIN', 'OPERATIONS MANAGER']), scheduleController.create);
router.patch('/:id', requireRole(['ADMIN', 'OPERATIONS MANAGER']), scheduleController.update);
router.post('/:id/assign', requireRole(['ADMIN', 'OPERATIONS MANAGER']), scheduleController.assign);
router.delete('/assignments/:assignmentId', requireRole(['ADMIN', 'OPERATIONS MANAGER']), scheduleController.unassign);

module.exports = router;
