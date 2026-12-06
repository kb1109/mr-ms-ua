const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');
const { calculateCategoryTabulation, calculateSegmentTabulation } = require('../services/tabulation');
const { computeDataHash } = require('../services/crypto');

router.use(authenticateToken, requireRole('admin', 'tabulator'));

/**
 * GET /api/reports/csv/:categoryId
 */
router.get('/csv/:categoryId', async (req, res, next) => {
  try {
    const categoryId = parseInt(req.params.categoryId, 10);
    const segmentId = req.query.segmentId ? parseInt(req.query.segmentId, 10) : null;
    const stage = req.query.stage || null;

    const category = await db.get('SELECT name, code FROM categories WHERE id = ?', categoryId);
    if (!category) return res.status(404).send('Category not found.');

    let headers;
    const rows = [];
    let scopeLabel = `${category.name} (${category.code}) - Overall`;
    let fileSuffix = 'Overall';

    if (segmentId) {
      const segTab = await calculateSegmentTabulation(segmentId);
      if (!segTab || segTab.categoryId !== categoryId) {
        return res.status(404).send('Segment not found for this category.');
      }
      scopeLabel = `${category.name} (${category.code}) - Segment: ${segTab.segmentName} (${segTab.weightPercent}%)`;
      fileSuffix = `Segment_${segTab.segmentName.replace(/[^a-zA-Z0-9]+/g, '_')}`;

      headers = [
        'Rank', 'Candidate #', 'Contestant Name', 'Department', 'Status',
        'Segment Average (100pt)', `Weighted Contribution (${segTab.weightPercent}%)`
      ];

      segTab.judges.forEach((judge, idx) => {
        headers.push(`Judge ${idx + 1} (${judge.full_name})`);
      });
      rows.push(headers.join(','));

      segTab.rankings.forEach(contestant => {
        const row = [
          contestant.rank > 0 ? (contestant.tieStatus === 'TIED' ? `T-${contestant.rank}` : contestant.rank) : 'Incomplete',
          `#${contestant.candidateNumber}`,
          `"${contestant.fullName.replace(/"/g, '""')}"`,
          `"${contestant.department.replace(/"/g, '""')}"`,
          contestant.isComplete ? 'Complete' : 'Incomplete',
          contestant.isComplete ? contestant.finalAggregateScore.toFixed(4) : 'N/A',
          contestant.isComplete ? contestant.weightedContribution.toFixed(4) : 'N/A'
        ];
        contestant.judgeBreakdowns.forEach(jb => {
          row.push(jb.isComplete ? jb.weightedTotal.toFixed(4) : 'Pending');
        });
        rows.push(row.join(','));
      });

      const rawCsvData = rows.join('\r\n');
      const exportHash = computeDataHash(rawCsvData);
      const timestamp = new Date().toISOString();
      const fileContent = [
        `# UNIVERSITY OF THE ASSUMPTION - MR. & MS. UA 2027 SEGMENT TABULATION SHEET`,
        `# Scope: ${scopeLabel}`,
        `# Exported By: ${req.user.full_name} (${req.user.role.toUpperCase()})`,
        `# Export Timestamp: ${timestamp}`,
        `# SHA-256 Integrity Hash: ${exportHash}`,
        `# ------------------------------------------------------------------------`,
        rawCsvData
      ].join('\r\n');

      req.auditLog('REPORT_EXPORTED_CSV', `Exported segment CSV report (${segTab.segmentName}) for Category ID ${categoryId}`);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="UA2027_${category.code}_${fileSuffix}_${Date.now()}.csv"`);
      res.setHeader('X-Integrity-SHA256', exportHash);
      return res.send(fileContent);
    }

    const fullTab = await calculateCategoryTabulation(categoryId);
    let targetTab = fullTab;
    let targetSegments = fullTab.segments || [];

    if (stage === 'preliminary' && fullTab.preliminary) {
      targetTab = { ...fullTab.preliminary, status: fullTab.status };
      targetSegments = fullTab.preliminary.segments || [];
      scopeLabel = `${category.name} (${category.code}) - Preliminary (Pre-Pageant 50% + Coronation 50%)`;
      fileSuffix = 'Preliminary';
    } else if (stage === 'final_four' && fullTab.finalFour) {
      targetTab = { ...fullTab.finalFour, status: fullTab.status };
      targetSegments = fullTab.finalFour.segments || [];
      scopeLabel = `${category.name} (${category.code}) - Final Four Q&A (Reset to Zero)`;
      fileSuffix = 'FinalFour';
    }

    headers = [
      'Rank', 'Candidate #', 'Contestant Name', 'Department', 'Status',
      stage === 'final_four' ? 'Final Four Q&A Score' : (stage === 'preliminary' ? 'Preliminary Score (100%)' : 'Official Score')
    ];

    targetSegments.forEach(seg => {
      headers.push(`Segment: ${seg.name} (${seg.weight_percent}%)`);
    });

    (targetTab.judges || []).forEach((judge, idx) => {
      headers.push(`Judge ${idx + 1} (${judge.full_name}) Weighted Total`);
    });

    rows.push(headers.join(','));

    (targetTab.rankings || []).forEach(contestant => {
      const row = [
        contestant.rank > 0 ? (contestant.tieStatus === 'TIED' ? `T-${contestant.rank}` : contestant.rank) : 'Incomplete',
        `#${contestant.candidateNumber}`,
        `"${contestant.fullName.replace(/"/g, '""')}"`,
        `"${contestant.department.replace(/"/g, '""')}"`,
        contestant.isComplete ? 'Complete' : 'Incomplete',
        contestant.isComplete ? contestant.finalAggregateScore.toFixed(4) : 'N/A'
      ];

      targetSegments.forEach(seg => {
        const segAvg = contestant.segmentAverages ? contestant.segmentAverages[seg.id] : null;
        row.push(segAvg && segAvg.isComplete ? segAvg.average.toFixed(4) : 'Pending');
      });

      (contestant.judgeBreakdowns || []).forEach(jb => {
        row.push(jb.isComplete ? jb.weightedTotal.toFixed(4) : 'Pending');
      });

      rows.push(row.join(','));
    });

    const rawCsvData = rows.join('\r\n');
    const exportHash = computeDataHash(rawCsvData);
    const timestamp = new Date().toISOString();
    const fileContent = [
      `# UNIVERSITY OF THE ASSUMPTION - MR. & MS. UA 2027 OFFICIAL TABULATION SHEET`,
      `# Category: ${scopeLabel}`,
      `# Exported By: ${req.user.full_name} (${req.user.role.toUpperCase()})`,
      `# Export Timestamp: ${timestamp}`,
      `# SHA-256 Integrity Hash: ${exportHash}`,
      `# Verification Status: ${fullTab.status.is_verified ? 'VERIFIED' : 'UNVERIFIED'} | Publication Status: ${fullTab.status.is_finalized ? 'FINALIZED' : 'UNFINALIZED'}`,
      `# ------------------------------------------------------------------------`,
      rawCsvData
    ].join('\r\n');

    req.auditLog('REPORT_EXPORTED_CSV', `Exported ${fileSuffix} CSV report for Category ID ${categoryId} with SHA-256 hash ${exportHash.slice(0, 16)}...`);

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="UA2027_${category.code}_${fileSuffix}_${Date.now()}.csv"`);
    res.setHeader('X-Integrity-SHA256', exportHash);
    res.send(fileContent);
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/reports/printable/:categoryId
 */
router.get('/printable/:categoryId', async (req, res, next) => {
  try {
    const categoryId = parseInt(req.params.categoryId, 10);
    const segmentId = req.query.segmentId ? parseInt(req.query.segmentId, 10) : null;
    const stage = req.query.stage || null;

    if (segmentId) {
      const segTab = await calculateSegmentTabulation(segmentId);
      if (!segTab || segTab.categoryId !== categoryId) {
        return res.status(404).json({ success: false, message: 'Segment not found for this category.' });
      }
      const reportHash = computeDataHash(JSON.stringify({
        categoryId, segmentId, rankings: segTab.rankings, judges: segTab.judges, computedAt: segTab.computedAt
      }));

      return res.json({
        success: true,
        isSegmentReport: true,
        stage: null,
        tabulation: segTab,
        generatedBy: req.user.full_name,
        generatedAt: new Date().toISOString(),
        sha256IntegrityHash: reportHash
      });
    }

    const fullTab = await calculateCategoryTabulation(categoryId);
    let outputTab = fullTab;

    if (stage === 'preliminary' && fullTab.preliminary) {
      outputTab = {
        ...fullTab.preliminary,
        categoryId: fullTab.categoryId,
        categoryName: `${fullTab.categoryName} — Preliminary Round (Pre-Pageant 50% + Coronation 50%)`,
        status: fullTab.status,
        computedAt: fullTab.computedAt
      };
    } else if (stage === 'final_four' && fullTab.finalFour) {
      outputTab = {
        ...fullTab.finalFour,
        categoryId: fullTab.categoryId,
        categoryName: `${fullTab.categoryName} — Final Four Q&A (Reset to Zero)`,
        status: fullTab.status,
        computedAt: fullTab.computedAt
      };
    }

    const reportHash = computeDataHash(JSON.stringify({
      categoryId, stage, rankings: outputTab.rankings, judges: outputTab.judges, computedAt: outputTab.computedAt
    }));

    res.json({
      success: true,
      isSegmentReport: false,
      stage,
      tabulation: outputTab,
      generatedBy: req.user.full_name,
      generatedAt: new Date().toISOString(),
      sha256IntegrityHash: reportHash
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
