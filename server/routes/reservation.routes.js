const express = require('express');
const reservationController = require('../controllers/reservation.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

router.get('/', reservationController.list);
router.post('/', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']), reservationController.create);
router.patch('/:id/cancel', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']), reservationController.cancel);

module.exports = router;
