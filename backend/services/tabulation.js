const db = require('../config/db');
const { computeResultHash } = require('./crypto');

/**
 * Tabulation Service for Mr. & Ms. UA 2027 (Async Dual SQLite + Neon Postgres)
 */

const STAGE_ORDER_SQL = `
  CASE COALESCE(round_stage, 'coronation')
    WHEN 'pre_pageant' THEN 1
    WHEN 'coronation' THEN 2
    WHEN 'final_four' THEN 3
    ELSE 4
  END
`;

async function getAssignedJudgesForCategory(categoryId) {
  return db.all(
    `SELECT j.id AS judge_id, u.id AS user_id, u.full_name, j.title, u.username
     FROM judges j
     JOIN users u ON j.user_id = u.id
     JOIN judge_category_assignments jca ON jca.judge_id = j.id
     WHERE jca.category_id = ? AND u.is_active = 1
     ORDER BY j.id ASC`,
    categoryId
  );
}

async function getSegmentsForCategory(categoryId, roundStages = null) {
  let sql = `
    SELECT id, category_id, name, description, weight_percent, display_order, is_active, is_open,
           COALESCE(round_stage, 'coronation') as round_stage
    FROM segments
    WHERE category_id = ? AND is_active = 1
  `;
  const params = [categoryId];
  if (Array.isArray(roundStages) && roundStages.length > 0) {
    sql += ` AND COALESCE(round_stage, 'coronation') IN (${roundStages.map(() => '?').join(',')})`;
    params.push(...roundStages);
  }
  sql += ` ORDER BY ${STAGE_ORDER_SQL} ASC, display_order ASC, id ASC`;
  return db.all(sql, ...params);
}

async function getCriteriaForSegment(segmentId) {
  return db.all(
    `SELECT id, category_id, segment_id, name, description, weight_percent, min_score, max_score, display_order
     FROM criteria
     WHERE segment_id = ?
     ORDER BY display_order ASC, id ASC`,
    segmentId
  );
}

async function getCriteriaForCategory(categoryId, roundStages = null) {
  let sql = `
    SELECT cr.id, cr.category_id, cr.segment_id, cr.name, cr.description, cr.weight_percent,
           cr.min_score, cr.max_score, cr.display_order,
           seg.name as segment_name, seg.weight_percent as segment_weight_percent,
           seg.display_order as segment_display_order,
           COALESCE(seg.round_stage, 'coronation') as round_stage
    FROM criteria cr
    JOIN segments seg ON cr.segment_id = seg.id
    WHERE cr.category_id = ? AND seg.is_active = 1
  `;
  const params = [categoryId];
  if (Array.isArray(roundStages) && roundStages.length > 0) {
    sql += ` AND COALESCE(seg.round_stage, 'coronation') IN (${roundStages.map(() => '?').join(',')})`;
    params.push(...roundStages);
  }
  sql += ` ORDER BY CASE COALESCE(seg.round_stage, 'coronation') WHEN 'pre_pageant' THEN 1 WHEN 'coronation' THEN 2 WHEN 'final_four' THEN 3 ELSE 4 END ASC, seg.display_order ASC, cr.display_order ASC, cr.id ASC`;
  return db.all(sql, ...params);
}

async function getContestantsForCategory(categoryId) {
  return db.all(
    `SELECT id, category_id, candidate_number, full_name, department, photo_url, biography,
            COALESCE(is_finalist, 0) as is_finalist
     FROM contestants
     WHERE category_id = ?
     ORDER BY candidate_number ASC`,
    categoryId
  );
}

function getEligibleContestantsForStage(contestants, roundStage) {
  if (roundStage === 'final_four') {
    const finalists = contestants.filter(c => c.is_finalist === 1);
    return finalists.length > 0 ? finalists : contestants;
  }
  return contestants;
}

/**
 * Calculate submission matrix for live monitoring (Judge x Contestant, overall or per-segment)
 */
async function getSubmissionMatrix(categoryId, segmentId = null) {
  const [judges, allSegments, allContestants, allCriteria, allScores] = await Promise.all([
    getAssignedJudgesForCategory(categoryId),
    getSegmentsForCategory(categoryId),
    getContestantsForCategory(categoryId),
    getCriteriaForCategory(categoryId),
    db.all(
      `SELECT s.judge_id, s.contestant_id, s.criterion_id, s.is_locked, COALESCE(s.is_encoded, 0) as is_encoded, s.submitted_at,
              c.segment_id
       FROM scores s
       JOIN criteria c ON s.criterion_id = c.id
       WHERE c.category_id = ?`,
      categoryId
    )
  ]);

  const hasFinalistsSelected = allContestants.some(c => c.is_finalist === 1);
  const selectedSegment = segmentId ? allSegments.find(s => s.id === segmentId) || null : null;
  const contestants = selectedSegment
    ? getEligibleContestantsForStage(allContestants, selectedSegment.round_stage)
    : allContestants;

  const segmentsForHeaders = selectedSegment ? [selectedSegment] : allSegments;
  const criteria = selectedSegment
    ? allCriteria.filter(cr => cr.segment_id === selectedSegment.id)
    : allCriteria;

  const segmentCriteriaCounts = new Map();
  allSegments.forEach(seg => {
    segmentCriteriaCounts.set(seg.id, allCriteria.filter(cr => cr.segment_id === seg.id).length);
  });

  // Group scores in memory by `${judge_id}_${contestant_id}_${segment_id}`
  const scoreMap = new Map();
  for (const sc of allScores) {
    const key = `${sc.judge_id}_${sc.contestant_id}_${sc.segment_id}`;
    if (!scoreMap.has(key)) scoreMap.set(key, []);
    scoreMap.get(key).push(sc);
  }

  const matrix = contestants.map(contestant => {
    const applicableSegments = selectedSegment
      ? [selectedSegment]
      : allSegments.filter(seg => {
          if (seg.round_stage === 'final_four' && hasFinalistsSelected) {
            return contestant.is_finalist === 1;
          }
          return true;
        });

    const applicableTotalCriteria = applicableSegments.reduce(
      (sum, seg) => sum + (segmentCriteriaCounts.get(seg.id) || 0),
      0
    );

    const judgeStatuses = {};
    let judgesCompletedCount = 0;

    judges.forEach(judge => {
      const segProgress = {};
      let completedSegmentsCount = 0;
      let totalScoredAcrossApplicable = 0;
      let allApplicableLocked = applicableSegments.length > 0;

      applicableSegments.forEach(seg => {
        const segTotalCrit = segmentCriteriaCounts.get(seg.id) || 0;
        const rows = scoreMap.get(`${judge.judge_id}_${contestant.id}_${seg.id}`) || [];
        const scoredCount = rows.length;
        const isLocked = rows.some(r => r.is_locked === 1);
        const isEncoded = rows.some(r => r.is_encoded === 1);
        const submittedAt = rows.length > 0 ? rows.reduce((m, r) => (r.submitted_at > m ? r.submitted_at : m), rows[0].submitted_at) : null;

        const segSubmitted = (scoredCount === segTotalCrit && segTotalCrit > 0);
        if (segSubmitted) completedSegmentsCount++;
        if (!isLocked) allApplicableLocked = false;
        totalScoredAcrossApplicable += scoredCount;

        segProgress[seg.id] = {
          segmentId: seg.id,
          segmentName: seg.name,
          roundStage: seg.round_stage,
          scoredCount,
          totalCriteria: segTotalCrit,
          isSubmitted: segSubmitted,
          isLocked,
          isEncoded,
          submittedAt
        };
      });

      const isComplete = (totalScoredAcrossApplicable === applicableTotalCriteria && applicableTotalCriteria > 0);
      if (isComplete) judgesCompletedCount++;

      judgeStatuses[judge.judge_id] = {
        judgeName: judge.full_name,
        scoredCount: totalScoredAcrossApplicable,
        totalCriteria: applicableTotalCriteria,
        isSubmitted: isComplete,
        isLocked: isComplete && allApplicableLocked,
        completedSegmentsCount,
        totalSegmentsCount: applicableSegments.length,
        segments: segProgress
      };
    });

    const isFullySubmitted = (judges.length > 0 && judgesCompletedCount === judges.length);

    return {
      contestantId: contestant.id,
      candidateNumber: contestant.candidate_number,
      fullName: contestant.full_name,
      department: contestant.department,
      photoUrl: contestant.photo_url,
      isFinalist: contestant.is_finalist === 1,
      judges: judgeStatuses,
      judgesCompletedCount,
      totalJudges: judges.length,
      isFullySubmitted
    };
  });

  return {
    categoryId,
    segmentId: selectedSegment ? selectedSegment.id : null,
    segment: selectedSegment,
    segments: allSegments,
    visibleSegments: segmentsForHeaders,
    hasFinalistsSelected,
    totalJudges: judges.length,
    judges,
    criteria,
    contestantsCount: contestants.length,
    matrix
  };
}

function sortAndRankContestants(contestantResults, tieBreakKeys, getTieBreakValue) {
  const completeContestants = contestantResults.filter(c => c.isComplete);
  const incompleteContestants = contestantResults.filter(c => !c.isComplete);

  completeContestants.sort((a, b) => {
    const diff = b.finalAggregateScore - a.finalAggregateScore;
    if (Math.abs(diff) > 0.0001) return diff;

    for (const key of tieBreakKeys) {
      const valA = getTieBreakValue(a, key);
      const valB = getTieBreakValue(b, key);
      const keyDiff = valB - valA;
      if (Math.abs(keyDiff) > 0.0001) return keyDiff;
    }

    return a.candidateNumber - b.candidateNumber;
  });

  for (let i = 0; i < completeContestants.length; i++) {
    const current = completeContestants[i];
    if (i > 0) {
      const prev = completeContestants[i - 1];
      const sameScore = Math.abs(current.finalAggregateScore - prev.finalAggregateScore) <= 0.0001;

      let resolvedByTieBreak = false;
      if (sameScore) {
        for (const key of tieBreakKeys) {
          const valPrev = getTieBreakValue(prev, key);
          const valCurr = getTieBreakValue(current, key);
          if (Math.abs(valPrev - valCurr) > 0.0001) {
            resolvedByTieBreak = true;
            break;
          }
        }
      }

      if (sameScore && !resolvedByTieBreak) {
        current.rank = prev.rank;
        current.tieStatus = 'TIED';
        prev.tieStatus = 'TIED';
      } else if (sameScore && resolvedByTieBreak) {
        current.rank = i + 1;
        current.tieStatus = 'BROKEN_BY_CRITERIA';
        prev.tieStatus = prev.tieStatus === 'TIED' ? 'BROKEN_BY_CRITERIA' : prev.tieStatus;
      } else {
        current.rank = i + 1;
        current.tieStatus = 'NONE';
      }
    } else {
      current.rank = 1;
      current.tieStatus = 'NONE';
    }
  }

  incompleteContestants.forEach(c => {
    c.rank = 0;
    c.tieStatus = 'INCOMPLETE';
  });

  return [...completeContestants, ...incompleteContestants];
}

function computeSegmentTabulationInMemory(segment, judges, criteria, allContestants, segmentScores) {
  const contestants = getEligibleContestantsForStage(allContestants, segment.round_stage);
  const totalCriteriaCount = criteria.length;
  const totalJudgesCount = judges.length;
  const sortedCriteria = [...criteria].sort((a, b) => b.weight_percent - a.weight_percent);

  const scoresByJudgeContestant = new Map();
  for (const s of segmentScores) {
    const key = `${s.judge_id}_${s.contestant_id}`;
    if (!scoresByJudgeContestant.has(key)) scoresByJudgeContestant.set(key, []);
    scoresByJudgeContestant.get(key).push(s);
  }

  const contestantResults = contestants.map(contestant => {
    const judgeBreakdowns = [];
    let sumJudgeTotals = 0;
    let completeJudgesCount = 0;

    const criterionAverages = {};
    criteria.forEach(c => {
      criterionAverages[c.id] = { criterionId: c.id, name: c.name, weight: c.weight_percent, sum: 0, count: 0, average: 0 };
    });

    judges.forEach(judge => {
      const scores = scoresByJudgeContestant.get(`${judge.judge_id}_${contestant.id}`) || [];
      const hasAllCriteria = (scores.length === totalCriteriaCount && totalCriteriaCount > 0);
      let judgeSegmentScore = 0;
      const criterionScores = {};

      scores.forEach(s => {
        const weightedPart = s.score * (s.weight_percent / 100.0);
        judgeSegmentScore += weightedPart;
        criterionScores[s.criterion_id] = {
          rawScore: s.score,
          weightedPart: parseFloat(weightedPart.toFixed(4)),
          weightPercent: s.weight_percent
        };
        if (criterionAverages[s.criterion_id]) {
          criterionAverages[s.criterion_id].sum += s.score;
          criterionAverages[s.criterion_id].count++;
        }
      });

      if (hasAllCriteria) {
        completeJudgesCount++;
        sumJudgeTotals += judgeSegmentScore;
      }

      judgeBreakdowns.push({
        judgeId: judge.judge_id,
        judgeName: judge.full_name,
        judgeTitle: judge.title,
        isComplete: hasAllCriteria,
        criterionScores,
        weightedTotal: parseFloat(judgeSegmentScore.toFixed(4))
      });
    });

    Object.keys(criterionAverages).forEach(cId => {
      const item = criterionAverages[cId];
      item.average = item.count > 0 ? parseFloat((item.sum / item.count).toFixed(4)) : 0;
    });

    const isComplete = (totalJudgesCount > 0 && completeJudgesCount === totalJudgesCount && totalCriteriaCount > 0);
    const segmentAggregateScore = isComplete && totalJudgesCount > 0
      ? parseFloat((sumJudgeTotals / totalJudgesCount).toFixed(4))
      : (completeJudgesCount > 0 ? parseFloat((sumJudgeTotals / completeJudgesCount).toFixed(4)) : 0.0);

    return {
      contestantId: contestant.id,
      candidateNumber: contestant.candidate_number,
      fullName: contestant.full_name,
      department: contestant.department,
      photoUrl: contestant.photo_url,
      isFinalist: contestant.is_finalist === 1,
      isComplete,
      completeJudgesCount,
      totalJudgesCount,
      judgeBreakdowns,
      criterionAverages,
      finalAggregateScore: segmentAggregateScore,
      weightedContribution: parseFloat((segmentAggregateScore * (segment.weight_percent / 100.0)).toFixed(4))
    };
  });

  const allRanked = sortAndRankContestants(
    contestantResults,
    sortedCriteria,
    (c, crit) => (c.criterionAverages[crit.id] ? c.criterionAverages[crit.id].average : 0)
  );

  const completeRanked = allRanked.filter(c => c.isComplete);

  return {
    segmentId: segment.id,
    segmentName: segment.name,
    description: segment.description,
    roundStage: segment.round_stage,
    weightPercent: segment.weight_percent,
    displayOrder: segment.display_order,
    isOpen: segment.is_open === 1,
    categoryId: segment.category_id,
    categoryName: segment.category_name,
    criteria,
    judges,
    rankings: allRanked,
    winner: completeRanked.length > 0 ? completeRanked[0] : null,
    allJudgesCompleted: totalJudgesCount > 0 && contestants.length > 0 && totalCriteriaCount > 0 && allRanked.every(c => c.isComplete),
    computedAt: new Date().toISOString()
  };
}

/**
 * Calculate live tabulation & rankings for a single Segment
 */
async function calculateSegmentTabulation(segmentId) {
  const segment = await db.get(
    `SELECT s.*, COALESCE(s.round_stage, 'coronation') as round_stage, cat.name as category_name
     FROM segments s
     JOIN categories cat ON s.category_id = cat.id
     WHERE s.id = ?`,
    segmentId
  );

  if (!segment) return null;

  const [judges, criteria, allContestants, segmentScores] = await Promise.all([
    getAssignedJudgesForCategory(segment.category_id),
    getCriteriaForSegment(segmentId),
    getContestantsForCategory(segment.category_id),
    db.all(
      `SELECT s.judge_id, s.contestant_id, s.criterion_id, s.score, c.weight_percent, c.name as criterion_name
       FROM scores s
       JOIN criteria c ON s.criterion_id = c.id
       WHERE c.segment_id = ?`,
      segmentId
    )
  ]);

  return computeSegmentTabulationInMemory(segment, judges, criteria, allContestants, segmentScores);
}

/**
 * Calculate weighted stage standings purely in memory from pre-fetched category data
 */
function calculateStageTabulationInMemory(stageName, roundStages, judges, allContestants, allSegments, allCriteria, allScores) {
  const segments = allSegments.filter(s => roundStages.includes(s.round_stage));
  const segmentIds = new Set(segments.map(s => s.id));
  const criteria = allCriteria.filter(c => segmentIds.has(c.segment_id));

  const isFinalFourStage = roundStages.length === 1 && roundStages[0] === 'final_four';
  const contestants = isFinalFourStage ? getEligibleContestantsForStage(allContestants, 'final_four') : allContestants;

  const totalCriteriaCount = criteria.length;
  const totalJudgesCount = judges.length;

  const criteriaBySegment = new Map();
  segments.forEach(s => criteriaBySegment.set(s.id, []));
  criteria.forEach(cr => {
    if (criteriaBySegment.has(cr.segment_id)) {
      criteriaBySegment.get(cr.segment_id).push(cr);
    }
  });

  const sortedSegments = [...segments].sort((a, b) => b.weight_percent - a.weight_percent || a.display_order - b.display_order);
  const sortedCriteria = [...criteria].sort((a, b) => {
    const effA = (a.segment_weight_percent || 0) * a.weight_percent;
    const effB = (b.segment_weight_percent || 0) * b.weight_percent;
    return effB - effA;
  });

  const stageScores = allScores.filter(s => segmentIds.has(s.segment_id));
  const scoresByJudgeContestant = new Map();
  for (const s of stageScores) {
    const key = `${s.judge_id}_${s.contestant_id}`;
    if (!scoresByJudgeContestant.has(key)) scoresByJudgeContestant.set(key, []);
    scoresByJudgeContestant.get(key).push(s);
  }

  const contestantResults = contestants.map(contestant => {
    const judgeBreakdowns = [];
    let sumJudgeWeightedTotals = 0;
    let completeJudgesCount = 0;

    const criterionAverages = {};
    criteria.forEach(c => {
      criterionAverages[c.id] = {
        criterionId: c.id, segmentId: c.segment_id, name: c.name, weight: c.weight_percent, sum: 0, count: 0, average: 0
      };
    });

    const segmentAverages = {};
    segments.forEach(seg => {
      segmentAverages[seg.id] = {
        segmentId: seg.id, segmentName: seg.name, roundStage: seg.round_stage,
        weightPercent: seg.weight_percent, sum: 0, count: 0, average: 0, weightedContribution: 0, isComplete: false
      };
    });

    judges.forEach(judge => {
      const scores = scoresByJudgeContestant.get(`${judge.judge_id}_${contestant.id}`) || [];
      const scoreByCriterion = new Map(scores.map(s => [s.criterion_id, s]));
      const hasAllCriteria = (scores.length === totalCriteriaCount && totalCriteriaCount > 0 && segments.length > 0);

      let judgeOverallWeightedScore = 0;
      const criterionScores = {};
      const judgeSegmentScores = {};

      segments.forEach(seg => {
        const segCrits = criteriaBySegment.get(seg.id) || [];
        let segScore = 0;
        let segScoredCount = 0;

        segCrits.forEach(cr => {
          const s = scoreByCriterion.get(cr.id);
          if (s) {
            segScoredCount++;
            const withinSegPart = s.score * (cr.weight_percent / 100.0);
            segScore += withinSegPart;
            criterionScores[cr.id] = {
              rawScore: s.score,
              weightedPart: parseFloat((withinSegPart * (seg.weight_percent / 100.0)).toFixed(4)),
              withinSegmentPart: parseFloat(withinSegPart.toFixed(4)),
              weightPercent: cr.weight_percent,
              segmentId: seg.id
            };
            if (criterionAverages[cr.id]) {
              criterionAverages[cr.id].sum += s.score;
              criterionAverages[cr.id].count++;
            }
          }
        });

        const segComplete = (segCrits.length > 0 && segScoredCount === segCrits.length);
        const segContribution = segScore * (seg.weight_percent / 100.0);
        judgeOverallWeightedScore += segContribution;

        judgeSegmentScores[seg.id] = {
          segmentId: seg.id,
          segmentName: seg.name,
          roundStage: seg.round_stage,
          isComplete: segComplete,
          segmentScore: parseFloat(segScore.toFixed(4)),
          weightedContribution: parseFloat(segContribution.toFixed(4))
        };

        if (segComplete && segmentAverages[seg.id]) {
          segmentAverages[seg.id].sum += segScore;
          segmentAverages[seg.id].count++;
        }
      });

      if (hasAllCriteria) {
        completeJudgesCount++;
        sumJudgeWeightedTotals += judgeOverallWeightedScore;
      }

      judgeBreakdowns.push({
        judgeId: judge.judge_id,
        judgeName: judge.full_name,
        judgeTitle: judge.title,
        isComplete: hasAllCriteria,
        segmentScores: judgeSegmentScores,
        criterionScores,
        weightedTotal: parseFloat(judgeOverallWeightedScore.toFixed(4))
      });
    });

    Object.keys(criterionAverages).forEach(cId => {
      const item = criterionAverages[cId];
      item.average = item.count > 0 ? parseFloat((item.sum / item.count).toFixed(4)) : 0;
    });

    let prePageantSubtotal = 0;
    let coronationSubtotal = 0;

    Object.keys(segmentAverages).forEach(sId => {
      const segItem = segmentAverages[sId];
      segItem.isComplete = (totalJudgesCount > 0 && segItem.count === totalJudgesCount);
      segItem.average = segItem.count > 0 ? parseFloat((segItem.sum / segItem.count).toFixed(4)) : 0;
      segItem.weightedContribution = parseFloat((segItem.average * (segItem.weightPercent / 100.0)).toFixed(4));
      if (segItem.isComplete) {
        if (segItem.roundStage === 'pre_pageant') prePageantSubtotal += segItem.weightedContribution;
        else if (segItem.roundStage === 'coronation') coronationSubtotal += segItem.weightedContribution;
      }
    });

    const isComplete = (totalJudgesCount > 0 && completeJudgesCount === totalJudgesCount && totalCriteriaCount > 0);
    const finalAggregateScore = isComplete && totalJudgesCount > 0
      ? parseFloat((sumJudgeWeightedTotals / totalJudgesCount).toFixed(4))
      : (completeJudgesCount > 0 ? parseFloat((sumJudgeWeightedTotals / completeJudgesCount).toFixed(4)) : 0.0);

    return {
      contestantId: contestant.id,
      candidateNumber: contestant.candidate_number,
      fullName: contestant.full_name,
      department: contestant.department,
      photoUrl: contestant.photo_url,
      isFinalist: contestant.is_finalist === 1,
      isComplete,
      completeJudgesCount,
      totalJudgesCount,
      prePageantSubtotal: parseFloat(prePageantSubtotal.toFixed(4)),
      coronationSubtotal: parseFloat(coronationSubtotal.toFixed(4)),
      judgeBreakdowns,
      segmentAverages,
      criterionAverages,
      finalAggregateScore
    };
  });

  const tieBreakKeys = [
    ...sortedSegments.map(s => ({ type: 'segment', id: s.id })),
    ...sortedCriteria.map(c => ({ type: 'criterion', id: c.id }))
  ];

  const allRanked = sortAndRankContestants(contestantResults, tieBreakKeys, (c, key) => {
    if (key.type === 'segment') return c.segmentAverages[key.id] ? c.segmentAverages[key.id].average : 0;
    return c.criterionAverages[key.id] ? c.criterionAverages[key.id].average : 0;
  });

  return {
    stageName,
    roundStages,
    segments,
    criteria,
    judges,
    rankings: allRanked,
    allJudgesCompleted: segments.length > 0 && totalJudgesCount > 0 && contestants.length > 0 && allRanked.every(c => c.isComplete)
  };
}

/**
 * Calculate full category tabulation in minimal DB round-trips
 */
async function calculateCategoryTabulation(categoryId) {
  const [categoryName, judges, segments, criteria, contestants, allScores, statusRow] = await Promise.all([
    db.pluckGet('SELECT name FROM categories WHERE id = ?', categoryId),
    getAssignedJudgesForCategory(categoryId),
    getSegmentsForCategory(categoryId),
    getCriteriaForCategory(categoryId),
    getContestantsForCategory(categoryId),
    db.all(
      `SELECT s.judge_id, s.contestant_id, s.criterion_id, s.score, c.segment_id, c.weight_percent, c.name as criterion_name
       FROM scores s
       JOIN criteria c ON s.criterion_id = c.id
       JOIN segments seg ON c.segment_id = seg.id
       WHERE c.category_id = ? AND seg.is_active = 1`,
      categoryId
    ),
    db.get(
      `SELECT ps.*, uv.full_name as verified_by_name, uf.full_name as finalized_by_name
       FROM pageant_status ps
       LEFT JOIN users uv ON ps.verified_by = uv.id
       LEFT JOIN users uf ON ps.finalized_by = uf.id
       WHERE ps.category_id = ?`,
      categoryId
    )
  ]);

  const segmentTabulations = segments.map(seg => {
    const segWithCat = { ...seg, category_name: categoryName };
    const segCrits = criteria.filter(cr => cr.segment_id === seg.id);
    const segScores = allScores.filter(s => s.segment_id === seg.id);
    return computeSegmentTabulationInMemory(segWithCat, judges, segCrits, contestants, segScores);
  });

  const prelimSegments = segments.filter(s => s.round_stage !== 'final_four');
  const finalFourSegments = segments.filter(s => s.round_stage === 'final_four');
  const hasFinalFour = finalFourSegments.length > 0;
  const hasFinalistsSelected = contestants.some(c => c.is_finalist === 1);

  const preliminary = calculateStageTabulationInMemory(
    'Preliminary Round (Pre-Pageant 50% + Coronation Night 50%)',
    ['pre_pageant', 'coronation'],
    judges,
    contestants,
    segments,
    criteria,
    allScores
  );

  const finalFour = hasFinalFour
    ? calculateStageTabulationInMemory(
        'Final Four Question & Answer (Reset to Zero)',
        ['final_four'],
        judges,
        contestants,
        segments,
        criteria,
        allScores
      )
    : null;

  const prelimById = new Map(preliminary.rankings.map(r => [r.contestantId, r]));
  const finalById = finalFour ? new Map(finalFour.rankings.map(r => [r.contestantId, r])) : new Map();

  const finalFourHasScores = finalFour && finalFour.rankings.some(r => r.isComplete || r.completeJudgesCount > 0);
  const useFinalFourOrder = hasFinalFour && finalFour.rankings.some(r => r.isComplete);

  let combinedRankings;
  if (useFinalFourOrder) {
    const completeFinalists = finalFour.rankings.filter(r => r.isComplete).map((fr) => {
      const pr = prelimById.get(fr.contestantId);
      return {
        ...fr,
        rank: fr.rank,
        stageLabel: 'Final Four (Q&A Reset to 0)',
        preliminaryScore: pr ? pr.finalAggregateScore : 0,
        preliminaryRank: pr ? pr.rank : 0,
        prePageantSubtotal: pr ? pr.prePageantSubtotal : 0,
        coronationSubtotal: pr ? pr.coronationSubtotal : 0,
        finalFourScore: fr.finalAggregateScore,
        segmentAverages: { ...(pr ? pr.segmentAverages : {}), ...fr.segmentAverages },
        criterionAverages: { ...(pr ? pr.criterionAverages : {}), ...fr.criterionAverages }
      };
    });

    const nonFinalists = preliminary.rankings
      .filter(pr => !completeFinalists.some(cf => cf.contestantId === pr.contestantId))
      .map((pr, idx) => ({
        ...pr,
        rank: pr.isComplete ? (completeFinalists.length + idx + 1) : 0,
        stageLabel: 'Preliminary Standing',
        preliminaryScore: pr.finalAggregateScore,
        preliminaryRank: pr.rank,
        finalFourScore: null
      }));

    combinedRankings = [...completeFinalists, ...nonFinalists];
  } else {
    combinedRankings = preliminary.rankings.map(pr => {
      const fr = finalById.get(pr.contestantId);
      return {
        ...pr,
        stageLabel: 'Preliminary (Pre-Pageant + Coronation)',
        preliminaryScore: pr.finalAggregateScore,
        preliminaryRank: pr.rank,
        finalFourScore: fr && fr.isComplete ? fr.finalAggregateScore : null,
        segmentAverages: { ...pr.segmentAverages, ...(fr ? fr.segmentAverages : {}) },
        criterionAverages: { ...pr.criterionAverages, ...(fr ? fr.criterionAverages : {}) }
      };
    });
  }

  const allJudgesCompleted = hasFinalFour
    ? (preliminary.allJudgesCompleted && hasFinalistsSelected && finalFour.allJudgesCompleted)
    : preliminary.allJudgesCompleted;

  return {
    categoryId,
    categoryName,
    segments,
    prelimSegmentsCount: prelimSegments.length,
    finalFourSegmentsCount: finalFourSegments.length,
    hasFinalFour,
    hasFinalistsSelected,
    finalFourHasScores,
    finalistsCount: contestants.filter(c => c.is_finalist === 1).length,
    segmentTabulations,
    preliminary,
    finalFour,
    criteria,
    judges,
    status: statusRow || {
      is_verified: 0,
      is_finalized: 0,
      verified_at: null,
      finalized_at: null
    },
    rankings: combinedRankings,
    allJudgesCompleted,
    computedAt: new Date().toISOString()
  };
}

/**
 * Recalculate and persist results into the `results` table
 */
async function recalculateAndStoreResults(categoryId) {
  const tabulation = await calculateCategoryTabulation(categoryId);
  const now = new Date().toISOString();

  await db.transaction(async (tx) => {
    for (const c of tabulation.rankings) {
      const integrityHash = computeResultHash(
        categoryId,
        c.contestantId,
        c.rank,
        c.finalAggregateScore,
        now
      );

      const breakdownJson = JSON.stringify({
        candidateNumber: c.candidateNumber,
        fullName: c.fullName,
        department: c.department,
        isFinalist: c.isFinalist,
        stageLabel: c.stageLabel,
        preliminaryScore: c.preliminaryScore,
        preliminaryRank: c.preliminaryRank,
        prePageantSubtotal: c.prePageantSubtotal,
        coronationSubtotal: c.coronationSubtotal,
        finalFourScore: c.finalFourScore,
        judgeBreakdowns: c.judgeBreakdowns,
        segmentAverages: c.segmentAverages,
        criterionAverages: c.criterionAverages
      });

      await tx.run(
        `INSERT INTO results (
           category_id, contestant_id, final_aggregate_score, rank,
           tie_status, is_complete, breakdown_json, integrity_hash, computed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(category_id, contestant_id) DO UPDATE SET
           final_aggregate_score = excluded.final_aggregate_score,
           rank = excluded.rank,
           tie_status = excluded.tie_status,
           is_complete = excluded.is_complete,
           breakdown_json = excluded.breakdown_json,
           integrity_hash = excluded.integrity_hash,
           computed_at = excluded.computed_at`,
        categoryId,
        c.contestantId,
        c.finalAggregateScore,
        c.rank,
        c.tieStatus,
        c.isComplete ? 1 : 0,
        breakdownJson,
        integrityHash,
        now
      );
    }
  });

  return tabulation;
}

module.exports = {
  getAssignedJudgesForCategory,
  getSegmentsForCategory,
  getCriteriaForSegment,
  getCriteriaForCategory,
  getContestantsForCategory,
  getSubmissionMatrix,
  calculateSegmentTabulation,
  calculateCategoryTabulation,
  recalculateAndStoreResults
};
