const express = require('express');
const teamController = require('../controllers/team.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

router.get('/', teamController.list);
router.post('/', requireRole(['ADMIN', 'OPERATIONS MANAGER']), teamController.create);
router.patch('/:id', requireRole(['ADMIN', 'OPERATIONS MANAGER']), teamController.update);
router.post('/:id/members', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']), teamController.addMember);
router.delete('/:id/members/:employeeId', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']), teamController.removeMember);

module.exports = router;
