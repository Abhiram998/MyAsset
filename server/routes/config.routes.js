const express = require('express');
const configController = require('../controllers/config.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

router.get('/', configController.getConfig);
router.put('/', requireRole(['ADMIN']), configController.updateConfig);

router.get('/presets', configController.getPresets);
router.post('/apply-preset', requireRole(['ADMIN']), configController.applyPreset);

router.get('/location-types', configController.getLocationTypes);
router.post('/location-types', requireRole(['ADMIN', 'OPERATIONS MANAGER']), configController.createLocationType);

router.get('/work-types', configController.getWorkTypes);
router.post('/work-types', requireRole(['ADMIN', 'OPERATIONS MANAGER']), configController.createWorkType);

router.put('/role-labels', requireRole(['ADMIN']), configController.updateRoleLabels);
router.post('/role-labels/reset', requireRole(['ADMIN']), configController.resetRoleLabels);

module.exports = router;
