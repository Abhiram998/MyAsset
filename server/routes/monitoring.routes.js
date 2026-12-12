const express = require('express');
const monitoringController = require('../controllers/monitoring.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

router.get('/summary', monitoringController.getSummary);
router.get('/exceptions', monitoringController.getExceptions);
router.get('/freshness', monitoringController.getFreshness);
router.post('/evaluate', requireRole(['ADMIN', 'OPERATIONS MANAGER']), monitoringController.runEvaluator);

module.exports = router;
