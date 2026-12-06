const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { body } = require('express-validator');
const db = require('../config/db');
const { authenticateToken } = require('../middleware/auth');
const { requireRole } = require('../middleware/rbac');
const { handleValidationErrors } = require('../middleware/validate');
const { computeScoreHash } = require('../services/crypto');

async function syncEncodedPrePageantScoresForJudge(tx, judgeId, categoryId) {
  const encodedRows = await tx.all(
    `SELECT s.contestant_id, s.criterion_id, AVG(s.score) as avg_score, MAX(s.encrypted_notes) as notes
     FROM scores s
     JOIN criteria c ON s.criterion_id = c.id
     JOIN segments seg ON c.segment_id = seg.id
     WHERE c.category_id = ? AND seg.is_active = 1 AND COALESCE(seg.round_stage, 'coronation') = 'pre_pageant' AND COALESCE(s.is_encoded, 0) = 1
     GROUP BY s.contestant_id, s.criterion_id`,
    categoryId
  );

  if (encodedRows.length === 0) return;

  const now = new Date().toISOString();
  for (const row of encodedRows) {
    const hash = computeScoreHash(judgeId, row.contestant_id, row.criterion_id, row.avg_score, now);
    await tx.run(
      `INSERT INTO scores (judge_id, contestant_id, criterion_id, score, encrypted_notes, is_locked, is_encoded, integrity_hash, submitted_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?, ?)
       ON CONFLICT(judge_id, contestant_id, criterion_id) DO NOTHING`,
      judgeId, row.contestant_id, row.criterion_id, row.avg_score, row.notes, hash, now, now
    );
  }
}

router.use(authenticateToken, requireRole('admin'));

/**
 * GET /api/users
 */
router.get('/', async (req, res, next) => {
  try {
    const users = await db.all(`
      SELECT id, username, full_name, role, is_active, failed_login_attempts, locked_until, created_at, updated_at
      FROM users
      ORDER BY role ASC, full_name ASC
    `);

    const enrichedUsers = [];
    for (const u of users) {
      if (u.role === 'judge') {
        const judge = await db.get('SELECT id, title, bio FROM judges WHERE user_id = ?', u.id);
        if (judge) {
          const assignedCategories = await db.all(
            `SELECT c.id, c.code, c.name
             FROM judge_category_assignments jca
             JOIN categories c ON jca.category_id = c.id
             WHERE jca.judge_id = ?`,
            judge.id
          );
          enrichedUsers.push({
            ...u,
            judgeDetails: {
              ...judge,
              assignedCategories
            }
          });
          continue;
        }
      }
      enrichedUsers.push(u);
    }

    res.json({ success: true, users: enrichedUsers });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/users
 */
router.post(
  '/',
  [
    body('username').trim().isLength({ min: 3, max: 30 }).withMessage('Username must be 3-30 characters'),
    body('password').isLength({ min: 8 }).withMessage('Password must be at least 8 characters'),
    body('fullName').trim().notEmpty().withMessage('Full name is required'),
    body('role').isIn(['admin', 'judge', 'tabulator']).withMessage('Role must be admin, judge, or tabulator'),
    handleValidationErrors
  ],
  async (req, res) => {
    const { username, password, fullName, role, title, bio, categoryIds } = req.body;

    try {
      const existing = await db.get('SELECT id FROM users WHERE username = ?', username);
      if (existing) {
        return res.status(400).json({ success: false, message: 'Username is already taken.' });
      }

      const passwordHash = await bcrypt.hash(password, 12);

      const newUserId = await db.transaction(async (tx) => {
        const result = await tx.run(
          `INSERT INTO users (username, password_hash, full_name, role, is_active)
           VALUES (?, ?, ?, ?, 1)`,
          username, passwordHash, fullName, role
        );

        const userId = result.lastInsertRowid;

        if (role === 'judge') {
          const judgeRes = await tx.run(
            'INSERT INTO judges (user_id, title, bio) VALUES (?, ?, ?)',
            userId, title || '', bio || ''
          );
          const newJudgeId = judgeRes.lastInsertRowid;

          if (Array.isArray(categoryIds) && categoryIds.length > 0) {
            for (const catId of categoryIds) {
              await tx.run('INSERT INTO judge_category_assignments (judge_id, category_id) VALUES (?, ?)', newJudgeId, catId);
              await syncEncodedPrePageantScoresForJudge(tx, newJudgeId, catId);
            }
          }
        }

        return userId;
      });

      req.auditLog('USER_CREATED', `Created user ${username} with role ${role}`);

      res.status(201).json({
        success: true,
        message: `User '${username}' created successfully.`,
        userId: newUserId
      });
    } catch (err) {
      console.error('Error creating user:', err);
      res.status(500).json({ success: false, message: 'Failed to create user: ' + err.message });
    }
  }
);

/**
 * PUT /api/users/:id
 */
router.put(
  '/:id',
  [
    body('fullName').optional().trim().notEmpty(),
    body('role').optional().isIn(['admin', 'judge', 'tabulator']),
    body('isActive').optional().isBoolean(),
    handleValidationErrors
  ],
  async (req, res) => {
    const userId = parseInt(req.params.id, 10);
    const { fullName, role, isActive, title, bio, categoryIds } = req.body;

    try {
      const user = await db.get('SELECT * FROM users WHERE id = ?', userId);
      if (!user) {
        return res.status(404).json({ success: false, message: 'User not found.' });
      }

      await db.transaction(async (tx) => {
        const newFullName = fullName !== undefined ? fullName : user.full_name;
        const newRole = role !== undefined ? role : user.role;
        const newIsActive = isActive !== undefined ? (isActive ? 1 : 0) : user.is_active;

        await tx.run(
          "UPDATE users SET full_name = ?, role = ?, is_active = ?, updated_at = datetime('now') WHERE id = ?",
          newFullName, newRole, newIsActive, userId
        );

        if (newRole === 'judge') {
          let judge = await tx.get('SELECT id FROM judges WHERE user_id = ?', userId);
          let judgeId;
          if (!judge) {
            const jRes = await tx.run('INSERT INTO judges (user_id, title, bio) VALUES (?, ?, ?)', userId, title || '', bio || '');
            judgeId = jRes.lastInsertRowid;
          } else {
            judgeId = judge.id;
            if (title !== undefined || bio !== undefined) {
              await tx.run('UPDATE judges SET title = ?, bio = ? WHERE id = ?', title || '', bio || '', judgeId);
            }
          }

          if (Array.isArray(categoryIds)) {
            await tx.run('DELETE FROM judge_category_assignments WHERE judge_id = ?', judgeId);
            for (const catId of categoryIds) {
              await tx.run('INSERT INTO judge_category_assignments (judge_id, category_id) VALUES (?, ?)', judgeId, catId);
              await syncEncodedPrePageantScoresForJudge(tx, judgeId, catId);
            }
          }
        }
      });

      req.auditLog('USER_UPDATED', `Updated user ID ${userId} (${user.username})`);
      res.json({ success: true, message: 'User updated successfully.' });
    } catch (err) {
      res.status(500).json({ success: false, message: 'Failed to update user: ' + err.message });
    }
  }
);

/**
 * POST /api/users/:id/reset-password
 */
router.post(
  '/:id/reset-password',
  [
    body('newPassword').isLength({ min: 8 }).withMessage('Password must be at least 8 characters long'),
    handleValidationErrors
  ],
  async (req, res, next) => {
    try {
      const userId = parseInt(req.params.id, 10);
      const { newPassword } = req.body;

      const user = await db.get('SELECT username FROM users WHERE id = ?', userId);
      if (!user) return res.status(404).json({ success: false, message: 'User not found.' });

      const newHash = await bcrypt.hash(newPassword, 12);
      await db.run("UPDATE users SET password_hash = ?, failed_login_attempts = 0, locked_until = NULL, updated_at = datetime('now') WHERE id = ?", newHash, userId);

      req.auditLog('PASSWORD_RESET_ADMIN', `Reset password for user ${user.username}`);
      res.json({ success: true, message: `Password reset successfully for ${user.username}.` });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/users/:id/unlock
 */
router.post('/:id/unlock', async (req, res, next) => {
  try {
    const userId = parseInt(req.params.id, 10);
    const user = await db.get('SELECT username FROM users WHERE id = ?', userId);
    if (!user) return res.status(404).json({ success: false, message: 'User not found.' });

    await db.run('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?', userId);
    req.auditLog('USER_UNLOCKED', `Admin unlocked user account ${user.username}`);

    res.json({ success: true, message: `User ${user.username} has been unlocked.` });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
