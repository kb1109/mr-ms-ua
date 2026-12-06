const express = require('express');
const router = express.Router();
const { body } = require('express-validator');
const db = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');
const { handleValidationErrors } = require('../middleware/validate');

const VALID_STAGES = ['pre_pageant', 'coronation', 'final_four'];

function getStageOrderSql(alias = 's') {
  return `
    CASE COALESCE(${alias}.round_stage, 'coronation')
      WHEN 'pre_pageant' THEN 1
      WHEN 'coronation' THEN 2
      WHEN 'final_four' THEN 3
      ELSE 4
    END
  `;
}

function getStageGroupFilter(roundStage) {
  return roundStage === 'final_four'
    ? "COALESCE(round_stage, 'coronation') = 'final_four'"
    : "COALESCE(round_stage, 'coronation') != 'final_four'";
}

/**
 * GET /api/segments
 */
router.get('/', async (req, res, next) => {
  try {
    const { categoryId } = req.query;

    let query = `
      SELECT s.*, COALESCE(s.round_stage, 'coronation') as round_stage,
        cat.name as category_name, cat.code as category_code,
        (SELECT COUNT(*) FROM criteria WHERE segment_id = s.id) as criteria_count,
        (SELECT COALESCE(SUM(weight_percent), 0) FROM criteria WHERE segment_id = s.id) as total_criteria_weight
      FROM segments s
      JOIN categories cat ON s.category_id = cat.id
      WHERE s.is_active = 1
    `;
    const params = [];

    if (categoryId) {
      query += ' AND s.category_id = ?';
      params.push(parseInt(categoryId, 10));
    }

    query += ` ORDER BY s.category_id ASC, ${getStageOrderSql('s')} ASC, s.display_order ASC, s.id ASC`;

    const segments = await db.all(query, ...params);
    res.json({ success: true, segments });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/segments/category/:categoryId
 */
router.get('/category/:categoryId', async (req, res, next) => {
  try {
    const categoryId = parseInt(req.params.categoryId, 10);
    const segments = await db.all(
      `SELECT s.*, COALESCE(s.round_stage, 'coronation') as round_stage,
        (SELECT COUNT(*) FROM criteria WHERE segment_id = s.id) as criteria_count,
        (SELECT COALESCE(SUM(weight_percent), 0) FROM criteria WHERE segment_id = s.id) as total_criteria_weight
       FROM segments s
       WHERE s.category_id = ? AND s.is_active = 1
       ORDER BY ${getStageOrderSql('s')} ASC, s.display_order ASC, s.id ASC`,
      categoryId
    );

    const prelimSegments = segments.filter(s => s.round_stage !== 'final_four');
    const finalFourSegments = segments.filter(s => s.round_stage === 'final_four');

    const prePageantWeight = segments
      .filter(s => s.round_stage === 'pre_pageant')
      .reduce((sum, s) => sum + parseFloat(s.weight_percent || 0), 0);
    const coronationWeight = segments
      .filter(s => s.round_stage === 'coronation')
      .reduce((sum, s) => sum + parseFloat(s.weight_percent || 0), 0);
    const prelimWeight = prelimSegments.reduce((sum, s) => sum + parseFloat(s.weight_percent || 0), 0);
    const finalFourWeight = finalFourSegments.reduce((sum, s) => sum + parseFloat(s.weight_percent || 0), 0);

    const prelimValid = prelimSegments.length > 0 && Math.abs(prelimWeight - 100.0) < 0.001;
    const finalFourValid = finalFourSegments.length === 0 || Math.abs(finalFourWeight - 100.0) < 0.001;

    res.json({
      success: true,
      categoryId,
      segments,
      prePageantWeight: parseFloat(prePageantWeight.toFixed(2)),
      coronationWeight: parseFloat(coronationWeight.toFixed(2)),
      preliminaryWeight: parseFloat(prelimWeight.toFixed(2)),
      finalFourWeight: parseFloat(finalFourWeight.toFixed(2)),
      totalWeight: parseFloat(prelimWeight.toFixed(2)),
      isValid100Percent: prelimValid && finalFourValid
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/segments
 */
router.post(
  '/',
  authenticateToken,
  requireRole('admin'),
  [
    body('categoryId').isInt().withMessage('Valid category ID required'),
    body('name').trim().notEmpty().withMessage('Segment name is required'),
    body('weightPercent').isFloat({ min: 0.1, max: 100 }).withMessage('Weight percent must be between 0.1 and 100'),
    body('roundStage').optional().isIn(VALID_STAGES).withMessage('Invalid round stage'),
    handleValidationErrors
  ],
  async (req, res, next) => {
    try {
      const {
        categoryId,
        name,
        description,
        weightPercent,
        displayOrder = 1,
        isOpen = true,
        roundStage = 'coronation'
      } = req.body;

      const category = await db.get('SELECT id, name FROM categories WHERE id = ?', categoryId);
      if (!category) {
        return res.status(404).json({ success: false, message: 'Category not found.' });
      }

      const stageFilter = getStageGroupFilter(roundStage);
      const currentSumRow = await db.get(
        `SELECT COALESCE(SUM(weight_percent), 0) as total
         FROM segments
         WHERE category_id = ? AND is_active = 1 AND ${stageFilter}`,
        categoryId
      );

      const currentTotal = Number(currentSumRow ? currentSumRow.total : 0);
      const newTotal = currentTotal + parseFloat(weightPercent);
      const groupLabel = roundStage === 'final_four' ? 'Final Four Q&A round' : 'Preliminary (Pre-Pageant + Coronation) round';

      if (newTotal > 100.001) {
        return res.status(400).json({
          success: false,
          message: `Cannot add segment: total ${groupLabel} weight for ${category.name} would exceed 100% (Current: ${currentTotal}%, Adding: ${weightPercent}%, Total: ${newTotal}%).`
        });
      }

      const result = await db.run(
        `INSERT INTO segments (category_id, name, description, weight_percent, display_order, is_active, is_open, round_stage)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
        categoryId, name, description || '', parseFloat(weightPercent), parseInt(displayOrder, 10) || 1, isOpen ? 1 : 0, roundStage
      );

      req.auditLog('SEGMENT_CREATED', `Added ${roundStage} segment "${name}" (${weightPercent}%) to category ${category.name}`);

      res.status(201).json({
        success: true,
        message: 'Segment created successfully.',
        segmentId: result.lastInsertRowid
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * PUT /api/segments/:id
 */
router.put(
  '/:id',
  authenticateToken,
  requireRole('admin'),
  [
    body('name').optional().trim().notEmpty(),
    body('weightPercent').optional().isFloat({ min: 0.1, max: 100 }),
    body('roundStage').optional().isIn(VALID_STAGES),
    handleValidationErrors
  ],
  async (req, res, next) => {
    try {
      const segmentId = parseInt(req.params.id, 10);
      const { name, description, weightPercent, displayOrder, isOpen, roundStage } = req.body;

      const existing = await db.get("SELECT *, COALESCE(round_stage, 'coronation') as round_stage FROM segments WHERE id = ?", segmentId);
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Segment not found.' });
      }

      const targetStage = roundStage || existing.round_stage;
      const targetWeight = weightPercent !== undefined ? parseFloat(weightPercent) : existing.weight_percent;

      if (weightPercent !== undefined || roundStage !== undefined) {
        const stageFilter = getStageGroupFilter(targetStage);
        const sumOtherRow = await db.get(
          `SELECT COALESCE(SUM(weight_percent), 0) as total
           FROM segments
           WHERE category_id = ? AND is_active = 1 AND id != ? AND ${stageFilter}`,
          existing.category_id, segmentId
        );

        const otherTotal = Number(sumOtherRow ? sumOtherRow.total : 0);
        const proposedTotal = otherTotal + targetWeight;
        const groupLabel = targetStage === 'final_four' ? 'Final Four Q&A' : 'Preliminary';

        if (proposedTotal > 100.001) {
          return res.status(400).json({
            success: false,
            message: `Cannot update segment: total ${groupLabel} weight would exceed 100% (Other segments: ${otherTotal}%, New weight: ${targetWeight}%, Total: ${proposedTotal}%).`
          });
        }
      }

      const isOpenVal = isOpen !== undefined ? (isOpen ? 1 : 0) : existing.is_open;

      await db.run(
        `UPDATE segments
         SET name = COALESCE(?, name),
             description = COALESCE(?, description),
             weight_percent = COALESCE(?, weight_percent),
             display_order = COALESCE(?, display_order),
             round_stage = COALESCE(?, round_stage),
             is_open = ?
         WHERE id = ?`,
        name ?? null, description ?? null, weightPercent ?? null, displayOrder ?? null, roundStage ?? null, isOpenVal, segmentId
      );

      req.auditLog('SEGMENT_UPDATED', `Updated segment ID ${segmentId} (${name || existing.name})`);
      res.json({ success: true, message: 'Segment updated successfully.' });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/segments/:id
 */
router.delete('/:id', authenticateToken, requireRole('admin'), async (req, res, next) => {
  try {
    const segmentId = parseInt(req.params.id, 10);
    const existing = await db.get('SELECT * FROM segments WHERE id = ?', segmentId);
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Segment not found.' });
    }

    const scoreRow = await db.get(
      `SELECT COUNT(*) as count
       FROM scores s
       JOIN criteria c ON s.criterion_id = c.id
       WHERE c.segment_id = ?`,
      segmentId
    );
    const scoreCount = Number(scoreRow ? scoreRow.count : 0);

    if (scoreCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete segment: ${scoreCount} judge score(s) are already recorded in this segment.`
      });
    }

    await db.run('DELETE FROM segments WHERE id = ?', segmentId);
    req.auditLog('SEGMENT_DELETED', `Deleted segment "${existing.name}" from category ID ${existing.category_id}`);

    res.json({ success: true, message: 'Segment deleted successfully.' });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
