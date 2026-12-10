const express = require('express');
const auditController = require('../controllers/audit.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

// Append-only server-generated audit logs: read-only for ADMIN and OPERATIONS MANAGER
router.get('/', requireRole(['ADMIN', 'OPERATIONS MANAGER']), auditController.list);

module.exports = router;
