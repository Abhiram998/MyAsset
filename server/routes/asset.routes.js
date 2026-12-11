const express = require('express');
const assetController = require('../controllers/asset.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

// Types and fields
router.get('/types', assetController.getTypes);
router.get('/types/:typeId/fields', assetController.getCustomFields);

// QR lookup (must precede /:id)
router.get('/qr/:token', assetController.lookupByQr);

// Asset CRUD & actions
router.get('/', assetController.getAllAssets);
router.post('/', requireRole(['ADMIN', 'OPERATIONS MANAGER']), assetController.createAsset);

// Asset history, QR, lifecycle, condition and details
router.get('/:id/history', assetController.getAssetHistory);
router.get('/:id/qr', assetController.getQrCode);
router.get('/:id', assetController.getAssetById);
router.patch('/:id', requireRole(['ADMIN', 'OPERATIONS MANAGER']), assetController.updateAsset);
router.patch('/:id/lifecycle', requireRole(['ADMIN', 'OPERATIONS MANAGER']), assetController.transitionLifecycle);
router.patch('/:id/condition', requireRole(['ADMIN', 'OPERATIONS MANAGER', 'MAINTENANCE STAFF']), assetController.updateCondition);
router.delete('/:id', requireRole(['ADMIN', 'OPERATIONS MANAGER']), assetController.archiveAsset);
router.post('/:id/restore', requireRole(['ADMIN', 'OPERATIONS MANAGER']), assetController.restoreAsset);

module.exports = router;
