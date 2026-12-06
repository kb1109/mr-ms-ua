const express = require('express');
const router = express.Router();
const { body } = require('express-validator');
const db = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');
const { handleValidationErrors } = require('../middleware/validate');

/**
 * GET /api/criteria
 */
router.get('/', async (req, res, next) => {
  try {
    const criteria = await db.all(`
      SELECT cr.*,
             cat.name as category_name,
             cat.code as category_code,
             seg.name as segment_name,
             seg.weight_percent as segment_weight_percent,
             seg.display_order as segment_display_order,
             seg.is_open as segment_is_open,
             COALESCE(seg.round_stage, 'coronation') as round_stage
      FROM criteria cr
      JOIN categories cat ON cr.category_id = cat.id
      LEFT JOIN segments seg ON cr.segment_id = seg.id
      ORDER BY cr.category_id ASC,
        CASE COALESCE(seg.round_stage, 'coronation') WHEN 'pre_pageant' THEN 1 WHEN 'coronation' THEN 2 WHEN 'final_four' THEN 3 ELSE 4 END ASC,
        COALESCE(seg.display_order, 1) ASC, cr.display_order ASC, cr.id ASC
    `);

    res.json({ success: true, criteria });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/criteria/segment/:segmentId
 */
router.get('/segment/:segmentId', async (req, res, next) => {
  try {
    const segmentId = parseInt(req.params.segmentId, 10);
    const segment = await db.get('SELECT * FROM segments WHERE id = ?', segmentId);
    if (!segment) {
      return res.status(404).json({ success: false, message: 'Segment not found.' });
    }

    const criteria = await db.all(
      'SELECT * FROM criteria WHERE segment_id = ? ORDER BY display_order ASC, id ASC',
      segmentId
    );

    const totalWeight = criteria.reduce((sum, c) => sum + parseFloat(c.weight_percent || 0), 0);

    res.json({
      success: true,
      segmentId,
      segment,
      criteria,
      totalWeight: parseFloat(totalWeight.toFixed(2)),
      isValid100Percent: Math.abs(totalWeight - 100.0) < 0.001
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/criteria/category/:categoryId
 */
router.get('/category/:categoryId', async (req, res, next) => {
  try {
    const categoryId = parseInt(req.params.categoryId, 10);
    const segments = await db.all(
      `SELECT *, COALESCE(round_stage, 'coronation') as round_stage FROM segments
       WHERE category_id = ? AND is_active = 1
       ORDER BY CASE COALESCE(round_stage, 'coronation') WHEN 'pre_pageant' THEN 1 WHEN 'coronation' THEN 2 WHEN 'final_four' THEN 3 ELSE 4 END ASC,
         display_order ASC, id ASC`,
      categoryId
    );

    const criteria = await db.all(
      `SELECT cr.*, seg.name as segment_name, seg.weight_percent as segment_weight_percent,
              seg.display_order as segment_display_order, COALESCE(seg.round_stage, 'coronation') as round_stage
       FROM criteria cr
       LEFT JOIN segments seg ON cr.segment_id = seg.id
       WHERE cr.category_id = ?
       ORDER BY COALESCE(seg.display_order, 1) ASC, cr.display_order ASC, cr.id ASC`,
      categoryId
    );

    const prelimSegments = segments.filter(s => s.round_stage !== 'final_four');
    const finalFourSegments = segments.filter(s => s.round_stage === 'final_four');
    const prelimWeight = prelimSegments.reduce((sum, s) => sum + parseFloat(s.weight_percent || 0), 0);
    const finalFourWeight = finalFourSegments.reduce((sum, s) => sum + parseFloat(s.weight_percent || 0), 0);

    const segmentsWithCriteria = segments.map(seg => {
      const segCriteria = criteria.filter(c => c.segment_id === seg.id);
      const segCritTotal = segCriteria.reduce((sum, c) => sum + parseFloat(c.weight_percent || 0), 0);
      return {
        ...seg,
        criteria: segCriteria,
        totalCriteriaWeight: parseFloat(segCritTotal.toFixed(2)),
        isCriteria100Percent: segCriteria.length > 0 && Math.abs(segCritTotal - 100.0) < 0.001
      };
    });

    const allSegmentsValid = prelimSegments.length > 0 &&
      Math.abs(prelimWeight - 100.0) < 0.001 &&
      (finalFourSegments.length === 0 || Math.abs(finalFourWeight - 100.0) < 0.001) &&
      segmentsWithCriteria.every(s => s.isCriteria100Percent);

    res.json({
      success: true,
      categoryId,
      segments: segmentsWithCriteria,
      criteria,
      preliminaryWeight: parseFloat(prelimWeight.toFixed(2)),
      finalFourWeight: parseFloat(finalFourWeight.toFixed(2)),
      totalWeight: parseFloat(prelimWeight.toFixed(2)),
      isValid100Percent: allSegmentsValid
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/criteria
 */
router.post(
  '/',
  authenticateToken,
  requireRole('admin'),
  [
    body('segmentId').isInt().withMessage('Valid segment ID required'),
    body('name').trim().notEmpty().withMessage('Criterion name is required'),
    body('weightPercent').isFloat({ min: 0.1, max: 100 }).withMessage('Weight percent must be between 0.1 and 100'),
    body('minScore').optional().isFloat({ min: 0 }),
    body('maxScore').optional().isFloat({ min: 1 }),
    handleValidationErrors
  ],
  async (req, res, next) => {
    try {
      const { segmentId, categoryId, name, description, weightPercent, minScore = 70.0, maxScore = 100.0, displayOrder = 1 } = req.body;

      const segment = await db.get('SELECT * FROM segments WHERE id = ?', parseInt(segmentId, 10));
      if (!segment) {
        return res.status(404).json({ success: false, message: 'Segment not found.' });
      }

      if (categoryId !== undefined && parseInt(categoryId, 10) !== segment.category_id) {
        return res.status(400).json({ success: false, message: 'Segment does not belong to the specified category.' });
      }

      if (parseFloat(minScore) >= parseFloat(maxScore)) {
        return res.status(400).json({ success: false, message: 'Minimum score must be less than maximum score.' });
      }

      const currentSumRow = await db.get('SELECT COALESCE(SUM(weight_percent), 0) as total FROM criteria WHERE segment_id = ?', segment.id);
      const currentTotal = Number(currentSumRow ? currentSumRow.total : 0);
      const newTotal = currentTotal + parseFloat(weightPercent);

      if (newTotal > 100.001) {
        return res.status(400).json({
          success: false,
          message: `Cannot add criterion: total weight in segment "${segment.name}" would exceed 100% (Current: ${currentTotal}%, Adding: ${weightPercent}%, Total: ${newTotal}%). Please adjust existing weights first.`
        });
      }

      const result = await db.run(
        `INSERT INTO criteria (category_id, segment_id, name, description, weight_percent, min_score, max_score, display_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        segment.category_id, segment.id, name, description || '', parseFloat(weightPercent), parseFloat(minScore), parseFloat(maxScore), parseInt(displayOrder, 10) || 1
      );

      req.auditLog('CRITERION_CREATED', `Added criterion "${name}" (${weightPercent}%) to segment "${segment.name}"`);

      res.status(201).json({
        success: true,
        message: 'Criterion created successfully.',
        criterionId: result.lastInsertRowid
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * PUT /api/criteria/:id
 */
router.put(
  '/:id',
  authenticateToken,
  requireRole('admin'),
  [
    body('name').optional().trim().notEmpty(),
    body('weightPercent').optional().isFloat({ min: 0.1, max: 100 }),
    body('minScore').optional().isFloat({ min: 0 }),
    body('maxScore').optional().isFloat({ min: 1 }),
    handleValidationErrors
  ],
  async (req, res, next) => {
    try {
      const criterionId = parseInt(req.params.id, 10);
      const { name, description, weightPercent, minScore, maxScore, displayOrder } = req.body;

      const existing = await db.get('SELECT * FROM criteria WHERE id = ?', criterionId);
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Criterion not found.' });
      }

      const nextMin = minScore !== undefined ? parseFloat(minScore) : existing.min_score;
      const nextMax = maxScore !== undefined ? parseFloat(maxScore) : existing.max_score;
      if (nextMin >= nextMax) {
        return res.status(400).json({ success: false, message: 'Minimum score must be less than maximum score.' });
      }

      if (weightPercent !== undefined) {
        const sumOtherRow = await db.get(
          'SELECT COALESCE(SUM(weight_percent), 0) as total FROM criteria WHERE segment_id = ? AND id != ?',
          existing.segment_id, criterionId
        );
        const otherTotal = Number(sumOtherRow ? sumOtherRow.total : 0);
        const proposedTotal = otherTotal + parseFloat(weightPercent);

        if (proposedTotal > 100.001) {
          return res.status(400).json({
            success: false,
            message: `Cannot update criterion: total segment weight would exceed 100% (Other criteria: ${otherTotal}%, New weight: ${weightPercent}%, Total: ${proposedTotal}%).`
          });
        }
      }

      await db.run(
        `UPDATE criteria
         SET name = COALESCE(?, name),
             description = COALESCE(?, description),
             weight_percent = COALESCE(?, weight_percent),
             min_score = COALESCE(?, min_score),
             max_score = COALESCE(?, max_score),
             display_order = COALESCE(?, display_order)
         WHERE id = ?`,
        name ?? null, description ?? null, weightPercent ?? null, minScore ?? null, maxScore ?? null, displayOrder ?? null, criterionId
      );

      req.auditLog('CRITERION_UPDATED', `Updated criterion ID ${criterionId}`);
      res.json({ success: true, message: 'Criterion updated successfully.' });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/criteria/:id
 */
router.delete('/:id', authenticateToken, requireRole('admin'), async (req, res, next) => {
  try {
    const criterionId = parseInt(req.params.id, 10);

    const scoreRow = await db.get('SELECT COUNT(*) as count FROM scores WHERE criterion_id = ?', criterionId);
    const scoreCount = Number(scoreRow ? scoreRow.count : 0);
    if (scoreCount > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete criterion: ${scoreCount} judge score(s) are already linked to this criterion. Delete scores first or reset the category.`
      });
    }

    const existing = await db.get('SELECT name, category_id, segment_id FROM criteria WHERE id = ?', criterionId);
    if (!existing) return res.status(404).json({ success: false, message: 'Criterion not found.' });

    await db.run('DELETE FROM criteria WHERE id = ?', criterionId);
    req.auditLog('CRITERION_DELETED', `Deleted criterion "${existing.name}" from segment ID ${existing.segment_id}`);

    res.json({ success: true, message: 'Criterion deleted successfully.' });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/criteria/validate-category/:categoryId
 */
router.post('/validate-category/:categoryId', async (req, res, next) => {
  try {
    const categoryId = parseInt(req.params.categoryId, 10);
    const segments = await db.all(
      "SELECT id, name, weight_percent, COALESCE(round_stage, 'coronation') as round_stage FROM segments WHERE category_id = ? AND is_active = 1 ORDER BY display_order ASC",
      categoryId
    );
    const criteria = await db.all('SELECT id, segment_id, name, weight_percent FROM criteria WHERE category_id = ?', categoryId);

    const prelimSegs = segments.filter(s => s.round_stage !== 'final_four');
    const finalFourSegs = segments.filter(s => s.round_stage === 'final_four');
    const prelimTotal = prelimSegs.reduce((sum, s) => sum + parseFloat(s.weight_percent), 0);
    const finalFourTotal = finalFourSegs.reduce((sum, s) => sum + parseFloat(s.weight_percent), 0);
    const invalidSegments = [];

    segments.forEach(seg => {
      const segCrits = criteria.filter(c => c.segment_id === seg.id);
      const critSum = segCrits.reduce((sum, c) => sum + parseFloat(c.weight_percent), 0);
      if (segCrits.length === 0 || Math.abs(critSum - 100.0) >= 0.001) {
        invalidSegments.push({ id: seg.id, name: seg.name, criteriaTotal: parseFloat(critSum.toFixed(2)), criteriaCount: segCrits.length });
      }
    });

    const prelimOk = prelimSegs.length > 0 && Math.abs(prelimTotal - 100.0) < 0.001;
    const finalOk = finalFourSegs.length === 0 || Math.abs(finalFourTotal - 100.0) < 0.001;
    const isValid = prelimOk && finalOk && invalidSegments.length === 0;

    let message = 'All segment weights and within-segment criteria weights total exactly 100%.';
    if (prelimSegs.length === 0) {
      message = 'No active Preliminary (Pre-Pageant / Coronation) segments configured for this category.';
    } else if (Math.abs(prelimTotal - 100.0) >= 0.001) {
      message = `Preliminary segments total ${prelimTotal.toFixed(2)}% (Difference: ${(100.0 - prelimTotal).toFixed(2)}%). Preliminary (Pre-Pageant + Coronation) segments must total 100%.`;
    } else if (!finalOk) {
      message = `Final Four Q&A segments total ${finalFourTotal.toFixed(2)}%. Final Four segments must total 100%.`;
    } else if (invalidSegments.length > 0) {
      message = `Segment(s) with invalid criteria weights: ${invalidSegments.map(s => `${s.name} (${s.criteriaTotal}%)`).join(', ')}. Each segment's criteria must total 100%.`;
    }

    res.json({
      success: true,
      categoryId,
      segmentsCount: segments.length,
      criteriaCount: criteria.length,
      preliminaryWeight: parseFloat(prelimTotal.toFixed(2)),
      finalFourWeight: parseFloat(finalFourTotal.toFixed(2)),
      totalWeight: parseFloat(prelimTotal.toFixed(2)),
      invalidSegments,
      isValid,
      message
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
