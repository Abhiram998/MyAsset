const express = require('express');
const bleController = require('../controllers/ble.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

// Gateway-authenticated ingestion endpoints (Bearer macgw_... token, no browser cookie session)
router.post('/ingest/heartbeat', bleController.ingestHeartbeat);
router.post('/ingest/observations', bleController.ingestObservations);

// User-authenticated management & monitoring endpoints
router.use(authenticate);

router.get('/gateways', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR', 'MAINTENANCE STAFF']), bleController.listGateways);
router.post('/gateways', requireRole(['ADMIN']), bleController.enrollGateway);
router.post('/gateways/:id/rotate', requireRole(['ADMIN']), bleController.rotateCredential);
router.post('/gateways/:id/revoke', requireRole(['ADMIN']), bleController.revokeGateway);

router.get('/tags', bleController.listTags);
router.post('/tags', requireRole(['ADMIN', 'OPERATIONS MANAGER']), bleController.registerTag);
router.post('/tags/:id/deactivate', requireRole(['ADMIN', 'OPERATIONS MANAGER']), bleController.deactivateTag);

router.get('/exceptions', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR', 'MAINTENANCE STAFF']), bleController.listExceptions);
router.post('/exceptions/:id/resolve', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'SITE / CREW SUPERVISOR']), bleController.resolveException);

module.exports = router;
