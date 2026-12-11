const express = require('express');
const categoryController = require('../controllers/category.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

router.get('/', categoryController.list);
router.get('/:id', categoryController.getById);
router.post('/', requireRole(['ADMIN', 'OPERATIONS MANAGER']), categoryController.create);
router.patch('/:id', requireRole(['ADMIN', 'OPERATIONS MANAGER']), categoryController.update);
router.delete('/:id', requireRole(['ADMIN']), categoryController.remove);

router.post('/:id/attributes', requireRole(['ADMIN', 'OPERATIONS MANAGER']), categoryController.addAttribute);
router.patch('/:id/attributes/:attrId', requireRole(['ADMIN', 'OPERATIONS MANAGER']), categoryController.updateAttribute);

module.exports = router;
