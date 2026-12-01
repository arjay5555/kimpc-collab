/**
 * Role-based authorization middleware factory.
 * Verifies that the authenticated user's role matches one of the allowed roles.
 *
 * Example usage:
 *   router.get("/admin-only", authenticate, authorizeRoles("admin"), handler);
 *   router.get("/staff-only", authenticate, authorizeRoles("manager", "admin"), handler);
 */
const { logAccessDenied } = require("../services/auditLogger");

function authorizeRoles(...allowedRoles) {
  const normalized = allowedRoles.flat().map((r) => String(r).toLowerCase());

  return (req, res, next) => {
    if (!req.user) {
      logAccessDenied(req, { status: 401, reason: "Authentication required before role verification." });
      return res.status(401).json({ error: "Authentication required before role verification." });
    }

    const userRole = (req.user.role || "").toLowerCase();
    if (!normalized.includes(userRole)) {
      logAccessDenied(req, { status: 403, reason: "Insufficient role", actor: req.user });
      return res.status(403).json({
        error: `Access denied. Privileges required: ${allowedRoles.join(" or ")}.`,
      });
    }

    return next();
  };
}

module.exports = authorizeRoles;

