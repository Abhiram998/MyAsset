const express = require('express');
const taskController = require('../controllers/task.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

router.post('/offline-sync', taskController.offlineSync);
router.get('/evidence/:evidenceId/download', taskController.downloadEvidence);

router.get('/', taskController.getAllTasks);
router.post('/', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']), taskController.createTask);
router.get('/:id', taskController.getTaskById);
router.patch('/:id/status', taskController.updateTaskStatus);
router.post('/:id/submit', taskController.submitTask);
router.post('/:id/verify', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']), taskController.verifyTask);
router.post('/:id/checklists', taskController.addChecklistItem);
router.patch('/checklists/:itemId', taskController.toggleChecklistItem);
router.post('/:id/evidence', taskController.addEvidence);
router.post('/:id/evidence/upload', express.raw({ type: 'multipart/form-data', limit: '6mb' }), taskController.uploadEvidence);

module.exports = router;
