const db = require('../config/db');

/**
 * Log an event to the audit_logs table (fire-and-forget safe across SQLite & Postgres)
 */
async function logAudit(userId, username, action, details, ipAddress = '127.0.0.1') {
  try {
    const detailsStr = typeof details === 'object' ? JSON.stringify(details) : String(details || '');
    await db.run(
      `INSERT INTO audit_logs (user_id, username, action, details, ip_address, timestamp)
       VALUES (?, ?, ?, ?, ?, ?)`,
      userId || null,
      username || 'SYSTEM',
      action,
      detailsStr,
      ipAddress,
      new Date().toISOString()
    );
  } catch (err) {
    console.error('Audit log write error:', err.message);
  }
}

/**
 * Express middleware to attach helper to req
 */
function auditMiddleware(req, res, next) {
  req.auditLog = (action, details) => {
    const userId = req.user ? req.user.id : null;
    const username = req.user ? req.user.username : 'ANONYMOUS';
    const ipAddress = req.ip || (req.connection && req.connection.remoteAddress) || '127.0.0.1';
    logAudit(userId, username, action, details, ipAddress).catch(() => {});
  };
  next();
}

module.exports = {
  logAudit,
  auditMiddleware
};
