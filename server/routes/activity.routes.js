const express = require('express');
const activityController = require('../controllers/activity.controller');
const { authenticate, requireRole } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

router.get('/', activityController.getActivities);
router.post('/', requireRole(['ADMIN', 'OPERATIONS MANAGER']), activityController.logActivity);

module.exports = router;
