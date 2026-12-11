const express = require('express');
const delegationController = require('../controllers/delegation.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

router.get('/', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']), delegationController.list);
router.post('/', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']), delegationController.create);
router.patch('/:id/revoke', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']), delegationController.revoke);

module.exports = router;
