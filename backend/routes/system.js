const express = require('express');
const router = express.Router();
const db = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');
const { createEncryptedBackup, listBackups } = require('../services/backup');
const { verifyScoreIntegrity } = require('../services/crypto');

router.use(authenticateToken, requireRole('admin'));

/**
 * POST /api/system/backup
 */
router.post('/backup', async (req, res) => {
  try {
    const backupResult = await createEncryptedBackup();
    req.auditLog('BACKUP_CREATED', `Created encrypted database backup: ${backupResult.filename}`);

    res.json({
      success: true,
      message: 'Encrypted database backup created successfully.',
      backup: backupResult
    });
  } catch (err) {
    console.error('Backup error:', err);
    res.status(500).json({ success: false, message: err.message });
  }
});

/**
 * GET /api/system/backups
 */
router.get('/backups', async (req, res) => {
  try {
    const backups = await listBackups();
    res.json({ success: true, backups });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Failed to list backups: ' + err.message });
  }
});

/**
 * GET /api/system/verify-integrity
 */
router.get('/verify-integrity', async (req, res, next) => {
  try {
    const scores = await db.all('SELECT * FROM scores');
    let verifiedCount = 0;
    const tamperedScores = [];

    scores.forEach(row => {
      if (verifyScoreIntegrity(row)) {
        verifiedCount++;
      } else {
        tamperedScores.push({
          scoreId: row.id,
          judgeId: row.judge_id,
          contestantId: row.contestant_id,
          criterionId: row.criterion_id,
          score: row.score,
          storedHash: row.integrity_hash
        });
      }
    });

    const isIntact = tamperedScores.length === 0;
    req.auditLog('INTEGRITY_CHECK', `Database score integrity verified. Status: ${isIntact ? 'CLEAN' : 'TAMPERED DETECTED'}`);

    res.json({
      success: true,
      totalScoresChecked: scores.length,
      verifiedCount,
      isTampered: !isIntact,
      tamperedScores,
      message: isIntact
        ? 'All score records matched their cryptographic SHA-256 signatures. Database integrity confirmed.'
        : `Tampering detected in ${tamperedScores.length} score record(s)!`
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
