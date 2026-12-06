const express = require('express');
const router = express.Router();
const { body } = require('express-validator');
const db = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');
const { handleValidationErrors } = require('../middleware/validate');
const { encrypt, decrypt, computeScoreHash } = require('../services/crypto');
const { recalculateAndStoreResults, getSubmissionMatrix } = require('../services/tabulation');
const { broadcast } = require('../services/realtime');

/**
 * GET /api/scores/my-assignments
 */
router.get('/my-assignments', authenticateToken, requireRole('judge'), async (req, res, next) => {
  try {
    const judge = await db.get('SELECT id FROM judges WHERE user_id = ?', req.user.id);
    if (!judge) {
      return res.status(403).json({ success: false, message: 'Judge profile not found.' });
    }

    const categories = await db.all(
      `SELECT c.id, c.code, c.name, c.description
       FROM judge_category_assignments jca
       JOIN categories c ON jca.category_id = c.id
       WHERE jca.judge_id = ? AND c.is_active = 1
       ORDER BY c.display_order ASC`,
      judge.id
    );

    const assignments = [];
    for (const cat of categories) {
      const [segments, allCriteria, contestants, allJudgeScores] = await Promise.all([
        db.all(
          `SELECT id, category_id, name, description, weight_percent, display_order, is_open,
                  COALESCE(round_stage, 'coronation') as round_stage
           FROM segments
           WHERE category_id = ? AND is_active = 1
           ORDER BY CASE COALESCE(round_stage, 'coronation')
                      WHEN 'pre_pageant' THEN 1
                      WHEN 'coronation' THEN 2
                      WHEN 'final_four' THEN 3
                      ELSE 4
                    END ASC,
                    display_order ASC, id ASC`,
          cat.id
        ),
        db.all(
          `SELECT cr.id, cr.segment_id, cr.name, cr.description, cr.weight_percent, cr.min_score, cr.max_score, cr.display_order
           FROM criteria cr
           JOIN segments seg ON cr.segment_id = seg.id
           WHERE cr.category_id = ? AND seg.is_active = 1
           ORDER BY seg.display_order ASC, cr.display_order ASC, cr.id ASC`,
          cat.id
        ),
        db.all(
          `SELECT id, category_id, candidate_number, full_name, department, photo_url, biography,
                  COALESCE(is_finalist, 0) as is_finalist
           FROM contestants
           WHERE category_id = ?
           ORDER BY candidate_number ASC`,
          cat.id
        ),
        db.all(
          `SELECT s.contestant_id, s.criterion_id, s.score, s.is_locked, s.submitted_at, c.segment_id, c.weight_percent
           FROM scores s
           JOIN criteria c ON s.criterion_id = c.id
           WHERE s.judge_id = ? AND c.category_id = ?`,
          judge.id, cat.id
        )
      ]);

      const hasFinalistsSelected = contestants.some(c => c.is_finalist === 1);

      const segmentsWithProgress = segments.map(seg => {
        const segCriteria = allCriteria.filter(cr => cr.segment_id === seg.id);
        const totalCriteria = segCriteria.length;
        const eligibleContestants = (seg.round_stage === 'final_four' && hasFinalistsSelected)
          ? contestants.filter(c => c.is_finalist === 1)
          : contestants;
        let completedContestantsCount = 0;

        const contestantsWithSegStatus = eligibleContestants.map(con => {
          const segScores = allJudgeScores.filter(
            s => s.contestant_id === con.id && s.segment_id === seg.id
          );
          const isSubmitted = (segScores.length === totalCriteria && totalCriteria > 0);
          const isLocked = segScores.some(s => s.is_locked === 1);
          if (isSubmitted) completedContestantsCount++;

          let segmentScore = null;
          if (isSubmitted) {
            segmentScore = parseFloat(
              segScores.reduce((sum, s) => sum + (s.score * (s.weight_percent / 100.0)), 0).toFixed(2)
            );
          }

          return {
            ...con,
            isSubmitted,
            isLocked,
            scoredCriteriaCount: segScores.length,
            totalCriteria,
            segmentScore,
            submittedAt: segScores.length > 0 ? segScores[0].submitted_at : null
          };
        });

        return {
          ...seg,
          isOpen: seg.is_open === 1,
          criteria: segCriteria,
          contestants: contestantsWithSegStatus,
          completedContestantsCount,
          totalContestantsCount: eligibleContestants.length
        };
      });

      const contestantsWithOverall = contestants.map(con => {
        const applicableSegs = segmentsWithProgress.filter(seg => {
          if (seg.round_stage === 'final_four' && hasFinalistsSelected) {
            return con.is_finalist === 1;
          }
          return true;
        });
        const completedSegmentsCount = applicableSegs.filter(seg => {
          const cEntry = seg.contestants.find(c => c.id === con.id);
          return cEntry && cEntry.isSubmitted;
        }).length;

        return {
          ...con,
          completedSegmentsCount,
          totalSegmentsCount: applicableSegs.length,
          isSubmitted: applicableSegs.length > 0 && completedSegmentsCount === applicableSegs.length
        };
      });

      assignments.push({
        category: cat,
        hasFinalistsSelected,
        segments: segmentsWithProgress,
        criteria: allCriteria,
        contestants: contestantsWithOverall
      });
    }

    res.json({
      success: true,
      judgeId: judge.id,
      assignments
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/scores/judge-contestant
 */
router.get('/judge-contestant', authenticateToken, async (req, res, next) => {
  try {
    const { contestantId, segmentId } = req.query;
    if (!contestantId) {
      return res.status(400).json({ success: false, message: 'Contestant ID is required.' });
    }

    let targetJudgeId;

    if (req.user.role === 'judge') {
      const judge = await db.get('SELECT id FROM judges WHERE user_id = ?', req.user.id);
      if (!judge) return res.status(403).json({ success: false, message: 'Judge profile not found.' });
      targetJudgeId = judge.id;
    } else if (req.user.role === 'admin' || req.user.role === 'tabulator') {
      targetJudgeId = parseInt(req.query.judgeId, 10);
      if (!targetJudgeId) {
        return res.status(400).json({ success: false, message: 'judgeId parameter is required for admin/tabulator queries.' });
      }
    } else {
      return res.status(403).json({ success: false, message: 'Unauthorized role.' });
    }

    let query = `
      SELECT s.id, s.criterion_id, s.score, s.encrypted_notes, s.is_locked, s.integrity_hash, s.submitted_at,
             c.segment_id, c.name as criterion_name, c.weight_percent, c.min_score, c.max_score
      FROM scores s
      JOIN criteria c ON s.criterion_id = c.id
      WHERE s.judge_id = ? AND s.contestant_id = ?
    `;
    const params = [targetJudgeId, parseInt(contestantId, 10)];

    if (segmentId) {
      query += ' AND c.segment_id = ?';
      params.push(parseInt(segmentId, 10));
    }

    query += ' ORDER BY c.display_order ASC, c.id ASC';

    const scores = await db.all(query, ...params);

    const decryptedScores = scores.map(s => ({
      ...s,
      notes: s.encrypted_notes ? decrypt(s.encrypted_notes) : ''
    }));

    const isLocked = decryptedScores.length > 0 && decryptedScores.some(s => s.is_locked === 1);

    res.json({
      success: true,
      judgeId: targetJudgeId,
      contestantId: parseInt(contestantId, 10),
      segmentId: segmentId ? parseInt(segmentId, 10) : null,
      isLocked,
      scores: decryptedScores
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/scores/submit
 */
router.post(
  '/submit',
  authenticateToken,
  requireRole('judge'),
  [
    body('contestantId').isInt().withMessage('Valid contestant ID required'),
    body('segmentId').isInt().withMessage('Valid segment ID required'),
    body('scores').isArray({ min: 1 }).withMessage('Array of criterion scores required'),
    body('scores.*.criterionId').isInt().withMessage('Valid criterion ID required for each score'),
    body('scores.*.score').isFloat().withMessage('Valid numeric score required'),
    handleValidationErrors
  ],
  async (req, res) => {
    try {
      const judge = await db.get('SELECT id FROM judges WHERE user_id = ?', req.user.id);
      if (!judge) return res.status(403).json({ success: false, message: 'Judge profile not found.' });

      const { contestantId, segmentId, scores, notes } = req.body;
      const parsedContestantId = parseInt(contestantId, 10);
      const parsedSegmentId = parseInt(segmentId, 10);

      const contestant = await db.get(
        `SELECT con.id, con.category_id, con.candidate_number, con.full_name, cat.name as category_name
         FROM contestants con
         JOIN categories cat ON con.category_id = cat.id
         WHERE con.id = ?`,
        parsedContestantId
      );

      if (!contestant) return res.status(404).json({ success: false, message: 'Contestant not found.' });

      const assignment = await db.get(
        'SELECT id FROM judge_category_assignments WHERE judge_id = ? AND category_id = ?',
        judge.id, contestant.category_id
      );
      if (!assignment) {
        return res.status(403).json({ success: false, message: 'You are not assigned to judge this contestant category.' });
      }

      const segment = await db.get(
        `SELECT id, category_id, name, weight_percent, is_active, is_open
         FROM segments
         WHERE id = ? AND is_active = 1`,
        parsedSegmentId
      );

      if (!segment || segment.category_id !== contestant.category_id) {
        return res.status(400).json({ success: false, message: 'Invalid segment for this contestant category.' });
      }

      if (segment.is_open !== 1) {
        return res.status(403).json({
          success: false,
          message: `Judging for segment "${segment.name}" is currently closed by the administrator.`
        });
      }

      const status = await db.get('SELECT is_finalized FROM pageant_status WHERE category_id = ?', contestant.category_id);
      if (status && status.is_finalized) {
        return res.status(403).json({
          success: false,
          message: 'Scoring closed: The results for this category have already been finalized and published by the administrator.'
        });
      }

      const existingLocked = await db.get(
        `SELECT COUNT(*) as count
         FROM scores s
         JOIN criteria c ON s.criterion_id = c.id
         WHERE s.judge_id = ? AND s.contestant_id = ? AND c.segment_id = ? AND s.is_locked = 1`,
        judge.id, parsedContestantId, parsedSegmentId
      );

      if (Number(existingLocked ? existingLocked.count : 0) > 0) {
        return res.status(403).json({
          success: false,
          message: `Scores for segment "${segment.name}" have already been submitted and locked. Contact the administrator if an official unlock is required.`
        });
      }

      const segmentCriteria = await db.all(
        'SELECT id, name, weight_percent, min_score, max_score FROM criteria WHERE segment_id = ?',
        parsedSegmentId
      );

      if (segmentCriteria.length === 0) {
        return res.status(400).json({
          success: false,
          message: `No judging criteria configured for segment "${segment.name}".`
        });
      }

      const criteriaMap = new Map(segmentCriteria.map(c => [c.id, c]));
      const seenCriteria = new Set();

      if (scores.length !== segmentCriteria.length) {
        return res.status(400).json({
          success: false,
          message: `Incomplete submission: You submitted ${scores.length} scores, but segment "${segment.name}" requires all ${segmentCriteria.length} criteria.`
        });
      }

      for (const item of scores) {
        const critId = parseInt(item.criterionId, 10);
        if (seenCriteria.has(critId)) {
          return res.status(400).json({ success: false, message: `Duplicate criterion ID ${critId} in submission.` });
        }
        seenCriteria.add(critId);

        const criterion = criteriaMap.get(critId);
        if (!criterion) {
          return res.status(400).json({ success: false, message: `Invalid criterion ID ${critId} for segment "${segment.name}".` });
        }
        const val = parseFloat(item.score);
        if (isNaN(val) || val < criterion.min_score || val > criterion.max_score) {
          return res.status(400).json({
            success: false,
            message: `Score for "${criterion.name}" must be between ${criterion.min_score} and ${criterion.max_score}. Submitted: ${val}`
          });
        }
      }

      const encryptedNotes = notes ? encrypt(notes) : null;
      const submittedAt = new Date().toISOString();

      await db.transaction(async (tx) => {
        for (const item of scores) {
          const critId = parseInt(item.criterionId, 10);
          const scoreVal = parseFloat(item.score);
          const hash = computeScoreHash(judge.id, parsedContestantId, critId, scoreVal, submittedAt);

          await tx.run(
            `INSERT INTO scores (
               judge_id, contestant_id, criterion_id, score, encrypted_notes, is_locked, integrity_hash, submitted_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
             ON CONFLICT(judge_id, contestant_id, criterion_id) DO UPDATE SET
               score = excluded.score,
               encrypted_notes = excluded.encrypted_notes,
               is_locked = excluded.is_locked,
               integrity_hash = excluded.integrity_hash,
               submitted_at = excluded.submitted_at,
               updated_at = excluded.updated_at`,
            judge.id, parsedContestantId, critId, scoreVal, encryptedNotes, hash, submittedAt, submittedAt
          );
        }
      });

      const updatedTabulation = await recalculateAndStoreResults(contestant.category_id);

      req.auditLog(
        'SCORE_SUBMITTED',
        `Judge #${judge.id} submitted locked scores for Candidate #${contestant.candidate_number} (${contestant.full_name}) in segment "${segment.name}"`
      );

      broadcast('score_submitted', {
        categoryId: contestant.category_id,
        segmentId: segment.id,
        segmentName: segment.name,
        judgeId: judge.id,
        judgeName: req.user.full_name,
        contestantId: contestant.id,
        candidateNumber: contestant.candidate_number,
        candidateName: contestant.full_name,
        allJudgesCompleted: updatedTabulation.allJudgesCompleted,
        timestamp: submittedAt
      });

      res.json({
        success: true,
        message: `[${segment.name}] Scores for Candidate #${contestant.candidate_number} (${contestant.full_name}) submitted and locked.`,
        segmentId: segment.id,
        submittedAt
      });
    } catch (err) {
      console.error('Score submission error:', err);
      res.status(500).json({ success: false, message: 'Failed to record scores: ' + err.message });
    }
  }
);

/**
 * POST /api/scores/unlock
 */
router.post(
  '/unlock',
  authenticateToken,
  requireRole('admin'),
  [
    body('judgeId').isInt().withMessage('Valid judge ID required'),
    body('contestantId').isInt().withMessage('Valid contestant ID required'),
    body('segmentId').optional({ nullable: true }).isInt().withMessage('Valid segment ID required'),
    handleValidationErrors
  ],
  async (req, res, next) => {
    try {
      const { judgeId, contestantId, segmentId } = req.body;

      const contestant = await db.get('SELECT category_id, candidate_number, full_name FROM contestants WHERE id = ?', contestantId);
      const judge = await db.get('SELECT u.full_name FROM judges j JOIN users u ON j.user_id = u.id WHERE j.id = ?', judgeId);

      if (!contestant || !judge) {
        return res.status(404).json({ success: false, message: 'Judge or contestant record not found.' });
      }

      let segmentName = 'All Segments';
      if (segmentId) {
        const seg = await db.get('SELECT id, name, category_id FROM segments WHERE id = ?', parseInt(segmentId, 10));
        if (!seg || seg.category_id !== contestant.category_id) {
          return res.status(400).json({ success: false, message: 'Invalid segment for this contestant.' });
        }
        segmentName = seg.name;

        await db.run(
          `UPDATE scores
           SET is_locked = 0, updated_at = datetime('now')
           WHERE judge_id = ? AND contestant_id = ?
             AND criterion_id IN (SELECT id FROM criteria WHERE segment_id = ?)`,
          judgeId, contestantId, seg.id
        );
      } else {
        await db.run(
          `UPDATE scores
           SET is_locked = 0, updated_at = datetime('now')
           WHERE judge_id = ? AND contestant_id = ?`,
          judgeId, contestantId
        );
      }

      req.auditLog(
        'SCORE_UNLOCKED',
        `Admin unlocked scores of Judge ${judge.full_name} for Candidate #${contestant.candidate_number} (${contestant.full_name}) [${segmentName}]`
      );

      await recalculateAndStoreResults(contestant.category_id);

      broadcast('score_unlocked', {
        categoryId: contestant.category_id,
        segmentId: segmentId ? parseInt(segmentId, 10) : null,
        segmentName,
        judgeId,
        contestantId,
        candidateNumber: contestant.candidate_number
      });

      res.json({
        success: true,
        message: `Score submission for Candidate #${contestant.candidate_number} by ${judge.full_name} (${segmentName}) has been unlocked for re-entry.`
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/scores/pre-pageant/:categoryId
 */
router.get('/pre-pageant/:categoryId', authenticateToken, requireRole('admin', 'tabulator'), async (req, res, next) => {
  try {
    const categoryId = parseInt(req.params.categoryId, 10);

    const [segments, contestants, rawEncoded] = await Promise.all([
      db.all(
        `SELECT id, category_id, name, description, weight_percent, display_order, is_open,
                COALESCE(round_stage, 'coronation') as round_stage
         FROM segments
         WHERE category_id = ? AND is_active = 1 AND COALESCE(round_stage, 'coronation') = 'pre_pageant'
         ORDER BY display_order ASC, id ASC`,
        categoryId
      ),
      db.all(
        `SELECT id, candidate_number, full_name, department, photo_url
         FROM contestants
         WHERE category_id = ?
         ORDER BY candidate_number ASC`,
        categoryId
      ),
      db.all(
        `SELECT s.contestant_id, c.segment_id, AVG(s.score) as avg_score, COUNT(DISTINCT s.judge_id) as judge_count, MAX(s.submitted_at) as updated_at
         FROM scores s
         JOIN criteria c ON s.criterion_id = c.id
         JOIN segments seg ON c.segment_id = seg.id
         WHERE c.category_id = ? AND seg.is_active = 1 AND COALESCE(seg.round_stage, 'coronation') = 'pre_pageant'
         GROUP BY s.contestant_id, c.segment_id`,
        categoryId
      )
    ]);

    const values = {};
    rawEncoded.forEach(r => {
      values[`${r.contestant_id}_${r.segment_id}`] = {
        score: parseFloat(Number(r.avg_score).toFixed(2)),
        judgeCount: Number(r.judge_count),
        updatedAt: r.updated_at
      };
    });

    res.json({ success: true, categoryId, segments, contestants, values });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/scores/encode-pre-pageant
 */
router.post('/encode-pre-pageant', authenticateToken, requireRole('admin', 'tabulator'), async (req, res) => {
  const { categoryId, entries, contestantId, segmentId, score, notes } = req.body || {};
  const parsedCategoryId = parseInt(categoryId, 10);

  if (!parsedCategoryId) {
    return res.status(400).json({ success: false, message: 'Valid categoryId is required.' });
  }

  const list = Array.isArray(entries) ? entries : [{ contestantId, segmentId, score, notes }];
  if (list.length === 0) {
    return res.status(400).json({ success: false, message: 'No pre-pageant score entries provided.' });
  }

  try {
    const judges = await db.all(
      `SELECT j.id AS judge_id
       FROM judges j
       JOIN users u ON j.user_id = u.id
       JOIN judge_category_assignments jca ON jca.judge_id = j.id
       WHERE jca.category_id = ? AND u.is_active = 1`,
      parsedCategoryId
    );

    if (judges.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No active judges are assigned to this category yet. Assign at least one judge before encoding pre-pageant scores.'
      });
    }

    const now = new Date().toISOString();
    let savedCount = 0;

    await db.transaction(async (tx) => {
      for (const entry of list) {
        const cId = parseInt(entry.contestantId, 10);
        const sId = parseInt(entry.segmentId, 10);
        const scoreVal = parseFloat(entry.score);

        if (isNaN(cId) || isNaN(sId) || isNaN(scoreVal) || scoreVal < 0 || scoreVal > 100) {
          throw new Error('Invalid pre-pageant entry (score must be between 0 and 100).');
        }

        const contestant = await tx.get('SELECT id FROM contestants WHERE id = ? AND category_id = ?', cId, parsedCategoryId);
        const segment = await tx.get('SELECT id, name FROM segments WHERE id = ? AND category_id = ? AND is_active = 1', sId, parsedCategoryId);
        if (!contestant || !segment) {
          throw new Error(`Invalid contestant (${cId}) or segment (${sId}) for category ${parsedCategoryId}.`);
        }

        const criteria = await tx.all('SELECT id, min_score, max_score FROM criteria WHERE segment_id = ?', sId);
        if (criteria.length === 0) {
          throw new Error(`Segment "${segment.name}" has no criteria configured.`);
        }

        const encNotes = encrypt(entry.notes || 'Encoded from official Pre-Pageant manual judging sheets');

        for (const cr of criteria) {
          if (scoreVal < cr.min_score || scoreVal > cr.max_score) {
            throw new Error(`Score for "${segment.name}" must be between ${cr.min_score} and ${cr.max_score}.`);
          }
          for (const j of judges) {
            const hash = computeScoreHash(j.judge_id, cId, cr.id, scoreVal, now);
            await tx.run(
              `INSERT INTO scores (
                 judge_id, contestant_id, criterion_id, score, encrypted_notes, is_locked, is_encoded, integrity_hash, submitted_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?, ?)
               ON CONFLICT(judge_id, contestant_id, criterion_id) DO UPDATE SET
                 score = excluded.score,
                 encrypted_notes = excluded.encrypted_notes,
                 is_locked = 1,
                 is_encoded = 1,
                 integrity_hash = excluded.integrity_hash,
                 submitted_at = excluded.submitted_at,
                 updated_at = excluded.updated_at`,
              j.judge_id, cId, cr.id, scoreVal, encNotes, hash, now, now
            );
          }
        }
        savedCount++;
      }
    });

    const updatedTab = await recalculateAndStoreResults(parsedCategoryId);
    req.auditLog('PRE_PAGEANT_ENCODED', `Encoded ${savedCount} Pre-Pageant score entry/entries for Category ID ${parsedCategoryId}`);
    broadcast('score_submitted', {
      categoryId: parsedCategoryId,
      segmentName: 'Pre-Pageant (Encoded)',
      candidateNumber: 'Batch',
      candidateName: `${savedCount} entries`,
      allJudgesCompleted: updatedTab.allJudgesCompleted,
      timestamp: now
    });

    res.json({
      success: true,
      message: `Successfully encoded ${savedCount} Pre-Pageant score(s) prior to Coronation Night.`,
      encodedCount: savedCount
    });
  } catch (err) {
    res.status(400).json({ success: false, message: err.message });
  }
});

/**
 * GET /api/scores/matrix/:categoryId
 */
router.get('/matrix/:categoryId', authenticateToken, requireRole('admin', 'tabulator'), async (req, res, next) => {
  try {
    const categoryId = parseInt(req.params.categoryId, 10);
    const segmentId = req.query.segmentId ? parseInt(req.query.segmentId, 10) : null;
    const matrixData = await getSubmissionMatrix(categoryId, segmentId);
    res.json({ success: true, ...matrixData });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
