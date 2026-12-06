/**
 * Role-Based Access Control (RBAC) Middleware
 * Restricts access based on user role: 'admin', 'judge', 'tabulator'
 */
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required prior to authorization check.'
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: `Forbidden. Role '${req.user.role}' does not have sufficient permissions for this operation.`
      });
    }

    next();
  };
}

module.exports = {
  requireRole
};
