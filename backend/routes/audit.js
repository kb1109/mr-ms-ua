const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');

router.use(authenticateToken, requireRole('admin'));

/**
 * GET /api/audit
 * Retrieves system audit logs with optional filtering and pagination
 */
router.get('/', async (req, res, next) => {
  try {
    const { action, limit = 100, offset = 0 } = req.query;

    let query = 'SELECT * FROM audit_logs';
    const params = [];

    if (action) {
      query += ' WHERE action = ?';
      params.push(action);
    }

    query += ' ORDER BY id DESC LIMIT ? OFFSET ?';
    params.push(parseInt(limit, 10), parseInt(offset, 10));

    const logs = await db.all(query, ...params);
    const totalRow = await db.get(
      'SELECT COUNT(*) as count FROM audit_logs' + (action ? ' WHERE action = ?' : ''),
      ...(action ? [action] : [])
    );

    res.json({
      success: true,
      totalCount: Number(totalRow ? totalRow.count : 0),
      limit: parseInt(limit, 10),
      offset: parseInt(offset, 10),
      logs
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
