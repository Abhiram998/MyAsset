const express = require('express');
const transferController = require('../controllers/transfer.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

router.get('/destination-zones', transferController.listDestinationZones);
router.get('/', transferController.list);
router.post('/', transferController.create);
router.get('/:id', transferController.getById);
router.post('/:id/approve', requireRole(['ADMIN', 'OPERATIONS MANAGER']), transferController.approve);
router.post('/:id/dispatch', transferController.dispatch);
router.post('/:id/receive', transferController.receive);
router.post('/:id/cancel', transferController.cancelOrReject);

module.exports = router;
