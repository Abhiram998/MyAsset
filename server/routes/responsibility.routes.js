const express = require('express');
const responsibilityController = require('../controllers/responsibility.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

router.get('/', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']), responsibilityController.list);
router.get('/resolve', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']), responsibilityController.resolve);
router.post('/assign', requireRole(['ADMIN', 'OPERATIONS MANAGER']), responsibilityController.assign);
router.post('/remove', requireRole(['ADMIN', 'OPERATIONS MANAGER']), responsibilityController.remove);

module.exports = router;
