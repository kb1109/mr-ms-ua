const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { body } = require('express-validator');
const rateLimit = require('express-rate-limit');
const db = require('../config/db');
const { authenticateToken, generateToken } = require('../middleware/auth');
const { handleValidationErrors } = require('../middleware/validate');
const { logAudit } = require('../middleware/auditLogger');

const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 50,
  skipSuccessfulRequests: true,
  message: {
    success: false,
    message: 'Too many failed login attempts from this network. Please try again after 15 minutes.'
  },
  standardHeaders: true,
  legacyHeaders: false
});

/**
 * POST /api/auth/login
 */
router.post(
  '/login',
  loginRateLimiter,
  [
    body('username').trim().notEmpty().withMessage('Username is required'),
    body('password').notEmpty().withMessage('Password is required'),
    handleValidationErrors
  ],
  async (req, res) => {
    const { username, password } = req.body;
    const clientIp = req.ip || (req.connection && req.connection.remoteAddress) || '127.0.0.1';

    try {
      const user = await db.get(
        `SELECT id, username, password_hash, full_name, role, is_active, failed_login_attempts, locked_until
         FROM users
         WHERE username = ?`,
        username
      );

      if (!user) {
        await logAudit(null, username, 'LOGIN_FAILED', 'User not found', clientIp);
        return res.status(401).json({ success: false, message: 'Invalid username or password.' });
      }

      if (!user.is_active) {
        await logAudit(user.id, user.username, 'LOGIN_BLOCKED', 'Account inactive', clientIp);
        return res.status(403).json({
          success: false,
          message: 'Account has been deactivated. Please contact the administrator.'
        });
      }

      if (user.locked_until) {
        const lockoutTime = new Date(user.locked_until);
        if (lockoutTime > new Date()) {
          const remainingMinutes = Math.ceil((lockoutTime - new Date()) / 60000);
          await logAudit(user.id, user.username, 'LOGIN_LOCKED', `Attempt while locked. Remaining: ${remainingMinutes}m`, clientIp);
          return res.status(403).json({
            success: false,
            message: `Account is locked due to multiple failed attempts. Try again in ${remainingMinutes} minute(s).`
          });
        } else {
          await db.run('UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ?', user.id);
          user.failed_login_attempts = 0;
          user.locked_until = null;
        }
      }

      const isMatch = await bcrypt.compare(password, user.password_hash);

      if (!isMatch) {
        const newFailedAttempts = (user.failed_login_attempts || 0) + 1;
        const maxAttempts = parseInt(process.env.ACCOUNT_LOCKOUT_MAX_ATTEMPTS || '5', 10);
        const lockDuration = parseInt(process.env.ACCOUNT_LOCKOUT_MINUTES || '15', 10);

        if (newFailedAttempts >= maxAttempts) {
          const lockedUntil = new Date(Date.now() + lockDuration * 60000).toISOString();
          await db.run(
            'UPDATE users SET failed_login_attempts = ?, locked_until = ? WHERE id = ?',
            newFailedAttempts,
            lockedUntil,
            user.id
          );
          await logAudit(user.id, user.username, 'ACCOUNT_LOCKED', `Locked for ${lockDuration} mins after ${newFailedAttempts} failed attempts`, clientIp);

          return res.status(403).json({
            success: false,
            message: `Account has been locked for ${lockDuration} minutes due to ${maxAttempts} consecutive failed login attempts.`
          });
        } else {
          await db.run('UPDATE users SET failed_login_attempts = ? WHERE id = ?', newFailedAttempts, user.id);
          await logAudit(user.id, user.username, 'LOGIN_FAILED', `Invalid password (Attempt ${newFailedAttempts}/${maxAttempts})`, clientIp);

          return res.status(401).json({
            success: false,
            message: `Invalid username or password. (${maxAttempts - newFailedAttempts} attempt(s) remaining before account lockout)`
          });
        }
      }

      await db.run(
        "UPDATE users SET failed_login_attempts = 0, locked_until = NULL, updated_at = datetime('now') WHERE id = ?",
        user.id
      );

      const token = generateToken(user, '4h');

      res.cookie('token', token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: 4 * 60 * 60 * 1000
      });

      await logAudit(user.id, user.username, 'LOGIN_SUCCESS', `Role: ${user.role}`, clientIp);

      let redirectUrl = '/pages/admin.html';
      if (user.role === 'judge') redirectUrl = '/pages/judge.html';
      else if (user.role === 'tabulator') redirectUrl = '/pages/tabulator.html';

      let judgeInfo = null;
      if (user.role === 'judge') {
        judgeInfo = await db.get('SELECT id, title, bio FROM judges WHERE user_id = ?', user.id);
      }

      res.json({
        success: true,
        message: 'Login successful.',
        token,
        user: {
          id: user.id,
          username: user.username,
          fullName: user.full_name,
          role: user.role,
          judgeId: judgeInfo ? judgeInfo.id : null,
          title: judgeInfo ? judgeInfo.title : null
        },
        redirectUrl
      });
    } catch (err) {
      console.error('Login error:', err);
      res.status(500).json({ success: false, message: 'Internal server error during authentication.' });
    }
  }
);

/**
 * POST /api/auth/logout
 */
router.post('/logout', async (req, res) => {
  const clientIp = req.ip || (req.connection && req.connection.remoteAddress) || '127.0.0.1';
  let userId = null;
  let username = 'ANONYMOUS';

  try {
    const authHeader = req.headers['authorization'];
    const token = (authHeader && authHeader.startsWith('Bearer ')) ? authHeader.split(' ')[1] : (req.cookies && req.cookies.token);
    if (token) {
      const decoded = jwt.decode(token);
      if (decoded) {
        userId = decoded.id;
        username = decoded.username;
      }
    }
  } catch (_) {}

  await logAudit(userId, username, 'LOGOUT', 'User logged out', clientIp);

  res.clearCookie('token');
  res.json({ success: true, message: 'Logged out successfully.' });
});

/**
 * GET /api/auth/me
 */
router.get('/me', authenticateToken, async (req, res, next) => {
  try {
    let judgeInfo = null;
    if (req.user.role === 'judge') {
      judgeInfo = await db.get('SELECT id, title, bio FROM judges WHERE user_id = ?', req.user.id);
    }

    res.json({
      success: true,
      user: {
        id: req.user.id,
        username: req.user.username,
        fullName: req.user.full_name,
        role: req.user.role,
        judgeId: judgeInfo ? judgeInfo.id : null,
        title: judgeInfo ? judgeInfo.title : null
      }
    });
  } catch (err) {
    next(err);
  }
});

/**
 * POST /api/auth/change-password
 */
router.post(
  '/change-password',
  authenticateToken,
  [
    body('currentPassword').notEmpty().withMessage('Current password is required'),
    body('newPassword').isLength({ min: 8 }).withMessage('New password must be at least 8 characters long'),
    handleValidationErrors
  ],
  async (req, res, next) => {
    try {
      const { currentPassword, newPassword } = req.body;
      const userRow = await db.get('SELECT password_hash FROM users WHERE id = ?', req.user.id);

      const match = await bcrypt.compare(currentPassword, userRow.password_hash);
      if (!match) {
        return res.status(400).json({ success: false, message: 'Current password is incorrect.' });
      }

      const newHash = await bcrypt.hash(newPassword, 12);
      await db.run("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?", newHash, req.user.id);

      req.auditLog('PASSWORD_CHANGED', 'User updated personal password');
      res.json({ success: true, message: 'Password changed successfully.' });
    } catch (err) {
      next(err);
    }
  }
);

module.exports = router;
