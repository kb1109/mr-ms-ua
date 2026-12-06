const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');

/**
 * GET /api/categories
 * Public endpoint to retrieve all active categories with segment, criteria & contestant counts
 */
router.get('/', async (req, res, next) => {
  try {
    const categories = await db.all(`
      SELECT c.*,
        (SELECT COUNT(*) FROM segments WHERE category_id = c.id AND is_active = 1) as segments_count,
        (SELECT COALESCE(SUM(weight_percent), 0) FROM segments WHERE category_id = c.id AND is_active = 1) as total_segment_weight,
        (SELECT COUNT(*) FROM criteria WHERE category_id = c.id) as criteria_count,
        (SELECT COUNT(*) FROM contestants WHERE category_id = c.id) as contestants_count,
        (SELECT COALESCE(SUM(weight_percent), 0) FROM criteria WHERE category_id = c.id) as total_weight,
        ps.is_verified, ps.is_finalized
      FROM categories c
      LEFT JOIN pageant_status ps ON ps.category_id = c.id
      WHERE c.is_active = 1
      ORDER BY c.display_order ASC
    `);

    res.json({ success: true, categories });
  } catch (err) {
    next(err);
  }
});

/**
 * PUT /api/categories/:id
 * Admin updates category details
 */
router.put('/:id', authenticateToken, requireRole('admin'), async (req, res, next) => {
  try {
    const { name, description, display_order } = req.body;
    const categoryId = parseInt(req.params.id, 10);

    const existing = await db.get('SELECT * FROM categories WHERE id = ?', categoryId);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Category not found.' });
    }

    await db.run(
      `UPDATE categories
       SET name = COALESCE(?, name),
           description = COALESCE(?, description),
           display_order = COALESCE(?, display_order)
       WHERE id = ?`,
      name ?? null,
      description ?? null,
      display_order ?? null,
      categoryId
    );

    req.auditLog('CATEGORY_UPDATED', `Updated category ID ${categoryId} (${name || existing.name})`);
    res.json({ success: true, message: 'Category updated successfully.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
