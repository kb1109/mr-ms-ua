const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');
const { calculateCategoryTabulation, calculateSegmentTabulation, recalculateAndStoreResults } = require('../services/tabulation');
const { broadcast } = require('../services/realtime');

/**
 * GET /api/results/public
 */
router.get('/public', async (req, res, next) => {
  try {
    const categories = await db.all('SELECT id, code, name FROM categories WHERE is_active = 1 ORDER BY display_order ASC');

    const publicResults = [];
    for (const cat of categories) {
      const status = await db.get(
        `SELECT ps.*, u1.full_name as verified_by_name, u2.full_name as finalized_by_name
         FROM pageant_status ps
         LEFT JOIN users u1 ON ps.verified_by = u1.id
         LEFT JOIN users u2 ON ps.finalized_by = u2.id
         WHERE ps.category_id = ?`,
        cat.id
      );

      const isFinalized = status && status.is_finalized === 1;

      if (!isFinalized) {
        publicResults.push({
          categoryId: cat.id,
          categoryCode: cat.code,
          categoryName: cat.name,
          isFinalized: false,
          message: 'Official results will be announced after verification.'
        });
        continue;
      }

      const rows = await db.all(
        `SELECT r.rank, r.final_aggregate_score, r.tie_status, r.integrity_hash, r.computed_at, r.breakdown_json,
                con.id as contestant_id, con.candidate_number, con.full_name, con.department, con.photo_url
         FROM results r
         JOIN contestants con ON r.contestant_id = con.id
         WHERE r.category_id = ? AND r.is_complete = 1
         ORDER BY r.rank ASC`,
        cat.id
      );

      const tab = await calculateCategoryTabulation(cat.id);
      const segmentWinners = (tab.segmentTabulations || []).map(st => ({
        segmentId: st.segmentId,
        segmentName: st.segmentName,
        roundStage: st.roundStage,
        weightPercent: st.weightPercent,
        winner: st.winner ? {
          contestantId: st.winner.contestantId,
          candidateNumber: st.winner.candidateNumber,
          fullName: st.winner.fullName,
          department: st.winner.department,
          photoUrl: st.winner.photoUrl,
          score: st.winner.finalAggregateScore
        } : null,
        rankings: st.rankings.filter(r => r.isComplete).slice(0, 3)
      }));

      const rankingsWithSegments = rows.map(r => {
        let segmentAverages = {};
        let stageLabel = null;
        let preliminaryScore = null;
        let preliminaryRank = null;
        let finalFourScore = null;
        let isFinalist = false;
        try {
          const parsed = JSON.parse(r.breakdown_json || '{}');
          segmentAverages = parsed.segmentAverages || {};
          stageLabel = parsed.stageLabel || null;
          preliminaryScore = parsed.preliminaryScore ?? null;
          preliminaryRank = parsed.preliminaryRank ?? null;
          finalFourScore = parsed.finalFourScore ?? null;
          isFinalist = !!parsed.isFinalist;
        } catch (_) {}
        const { breakdown_json, ...rest } = r;
        return {
          ...rest,
          stageLabel,
          preliminaryScore,
          preliminaryRank,
          finalFourScore,
          isFinalist,
          segmentAverages
        };
      });

      publicResults.push({
        categoryId: cat.id,
        categoryCode: cat.code,
        categoryName: cat.name,
        hasFinalFour: tab.hasFinalFour,
        isFinalized: true,
        finalizedAt: status.finalized_at,
        finalizedBy: status.finalized_by_name,
        verifiedAt: status.verified_at,
        verifiedBy: status.verified_by_name,
        winner: rankingsWithSegments.length > 0 ? rankingsWithSegments[0] : null,
        rankings: rankingsWithSegments,
        segmentWinners
      });
    }

    res.json({
      success: true,
      institution: 'University of the Assumption',
      venue: 'University of the Assumption Gymnasium',
      eventDateTime: 'January 21, 2027 at 6:00 PM',
      title: 'Mr. & Ms. UA 2027 Official Results',
      results: publicResults
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/results/live/:categoryId
 */
router.get('/live/:categoryId', authenticateToken, requireRole('admin', 'tabulator'), async (req, res, next) => {
  try {
    const categoryId = parseInt(req.params.categoryId, 10);
    const tabulation = await calculateCategoryTabulation(categoryId);
    res.json({ success: true, tabulation });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/results/segment/:segmentId
 */
router.get('/segment/:segmentId', authenticateToken, requireRole('admin', 'tabulator'), async (req, res, next) => {
  try {
    const segmentId = parseInt(req.params.segmentId, 10);
    const tabulation = await calculateSegmentTabulation(segmentId);
    if (!tabulation) {
      return res.status(404).json({ success: false, message: 'Segment not found.' });
    }
    res.json({ success: true, tabulation });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/results/verify/:categoryId
 */
router.post('/verify/:categoryId', authenticateToken, requireRole('admin', 'tabulator'), async (req, res, next) => {
  try {
    const categoryId = parseInt(req.params.categoryId, 10);
    const tabulation = await calculateCategoryTabulation(categoryId);

    if (!tabulation.allJudgesCompleted) {
      let reason = 'Cannot verify: Some contestants have incomplete judge scores across segments. All assigned judges must submit all segments before verification.';
      if (tabulation.preliminary && !tabulation.preliminary.allJudgesCompleted) {
        reason = 'Cannot verify: Preliminary (Pre-Pageant + Coronation Night) scores are still incomplete for some candidates.';
      } else if (tabulation.hasFinalFour && !tabulation.hasFinalistsSelected) {
        reason = 'Cannot verify: Preliminary scores are complete, but the Final Four candidates must be selected and scored in Q&A (Reset to Zero) first.';
      } else if (tabulation.hasFinalFour && tabulation.finalFour && !tabulation.finalFour.allJudgesCompleted) {
        reason = 'Cannot verify: Final Four Question & Answer scores (Beauty 50% + Wit 50%) are still incomplete.';
      }
      return res.status(400).json({ success: false, message: reason });
    }

    await recalculateAndStoreResults(categoryId);

    const now = new Date().toISOString();
    await db.run(
      `INSERT INTO pageant_status (category_id, is_verified, verified_by, verified_at)
       VALUES (?, 1, ?, ?)
       ON CONFLICT(category_id) DO UPDATE SET
         is_verified = 1,
         verified_by = excluded.verified_by,
         verified_at = excluded.verified_at`,
      categoryId, req.user.id, now
    );

    req.auditLog('RESULTS_VERIFIED', `Category ID ${categoryId} verified by ${req.user.full_name}`);
    broadcast('results_verified', { categoryId, verifiedBy: req.user.full_name, timestamp: now });

    res.json({
      success: true,
      message: 'Category tabulation verified successfully.',
      verifiedAt: now
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/results/finalize/:categoryId
 */
router.post('/finalize/:categoryId', authenticateToken, requireRole('admin'), async (req, res, next) => {
  try {
    const categoryId = parseInt(req.params.categoryId, 10);

    const status = await db.get('SELECT is_verified FROM pageant_status WHERE category_id = ?', categoryId);
    if (!status || !status.is_verified) {
      return res.status(400).json({
        success: false,
        message: 'Cannot finalize: Results must first be verified by the Tabulator or Admin before final publication.'
      });
    }

    const now = new Date().toISOString();
    await db.run(
      `UPDATE pageant_status
       SET is_finalized = 1, finalized_by = ?, finalized_at = ?
       WHERE category_id = ?`,
      req.user.id, now, categoryId
    );

    await recalculateAndStoreResults(categoryId);

    req.auditLog('RESULTS_FINALIZED', `Category ID ${categoryId} finalized and published by Admin ${req.user.full_name}`);
    broadcast('results_finalized', { categoryId, finalizedBy: req.user.full_name, timestamp: now });

    res.json({
      success: true,
      message: 'Official results have been finalized and published to the public results page.',
      finalizedAt: now
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/results/unfinalize/:categoryId
 */
router.post('/unfinalize/:categoryId', authenticateToken, requireRole('admin'), async (req, res, next) => {
  try {
    const categoryId = parseInt(req.params.categoryId, 10);

    await db.run(
      `UPDATE pageant_status
       SET is_finalized = 0, finalized_by = NULL, finalized_at = NULL
       WHERE category_id = ?`,
      categoryId
    );

    req.auditLog('RESULTS_UNFINALIZED', `Admin reopened category ID ${categoryId}`);
    broadcast('results_unfinalized', { categoryId });

    res.json({
      success: true,
      message: 'Category results have been unpublished and unfinalized.'
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
