const jwt = require("jsonwebtoken");
const mongoose = require("mongoose");
const Account = require("../models/Account");

const JWT_SECRET = require("../config/jwtSecret");
const { logAccessDenied } = require("../services/auditLogger");

// Every 401/403 from authentication is a security event.
function deny(req, res, status, body, actor) {
  logAccessDenied(req, { status, reason: body.error, actor });
  return res.status(status).json(body);
}
const { resolveCoverAccess } = require("../config/managerCoverAccess");
const { verifyToken } = require("../config/jwt");

/**
 * Middleware to authenticate requests via Bearer JWT token.
 * Populates req.user with the authenticated Mongoose account document.
 */
async function authenticate(req, res, next) {
  let token = "";
  const authorization = req.headers.authorization || "";
  if (authorization.startsWith("Bearer ")) {
    token = authorization.slice("Bearer ".length).trim();
  }

  if (!token) {
    return deny(req, res, 401, { error: "Authentication required. Missing Bearer token." });
  }

  try {
    const payload = verifyToken(token);
    if (!payload.id && !payload.email) {
      return deny(req, res, 401, { error: "Invalid or expired authentication token." });
    }

    let account = null;
    if (payload.id && mongoose.Types.ObjectId.isValid(payload.id)) {
      account = await Account.findById(payload.id).select(
        "_id email fullName role isSuspended isArchived cooperativeId suspensionReason memberSettings tokenVersion managerCover mustChangePassword"
      );
    }
    if (!account && payload.email) {
      account = await Account.findOne({ email: String(payload.email).trim().toLowerCase() }).select(
        "_id email fullName role isSuspended isArchived cooperativeId suspensionReason memberSettings tokenVersion managerCover mustChangePassword"
      );
    }

    if (!account) {
      return deny(req, res, 401, { error: "Account not found. Please sign in again." });
    }

    if (account.isSuspended) {
      return deny(req, res, 403, { error: "Your account has been suspended.", reason: account.suspensionReason });
    }

    if (account.isArchived) {
      return deny(req, res, 403, { error: "Your account is archived. Contact administrator." });
    }

    if ((Number(payload.tokenVersion) || 0) !== (Number(account.tokenVersion) || 0)) {
      return deny(req, res, 401, { error: "Your session has expired due to a security update. Please sign in again." });
    }

    const passwordChangeOnly = payload.passwordChangeOnly === true;
    if ((passwordChangeOnly || account.mustChangePassword) &&
        (!passwordChangeOnly || req.method !== "POST" || !/^\/api\/me\/password-changes\/?$/.test(req.originalUrl.split("?")[0]))) {
      return deny(req, res, 403, { error: "Change your temporary password before opening the portal." });
    }

    // Manager cover granted, changed, revoked or expired since sign-in: force a fresh login so the portal matches.
    const covering = Account.hasActiveManagerCover(account);
    const coverAt = covering ? new Date(account.managerCover.assignedAt).getTime() || 0 : undefined;
    if ((payload.role && payload.role !== Account.effectiveRole(account)) || (covering && Number(payload.coverAt) !== coverAt)) {
      return deny(req, res, 401, { error: "Your access level has changed. Please sign in again." });
    }
    if (covering) {
      const path = req.originalUrl.split("?")[0].replace(/^\/api(?=\/)/, "");
      const access = resolveCoverAccess(account.managerCover.permissions, req.method, path);
      if (access.deny) return deny(req, res, 403, { error: access.deny });
      if (access.role) {
        account.role = access.role;
        account.unmarkModified("role"); // in-memory only; a later req.user.save() must not persist it
      }
    }

    req.user = account;
    req.auth = {
      coverPermissions: covering ? account.managerCover.permissions : null,
      isImpersonated: Boolean(payload.isImpersonated),
      impersonatedBy: payload.impersonatedBy || "",
      passwordChangeOnly,
    };
    return next();
  } catch (error) {
    if (error.name === "JsonWebTokenError" || error.name === "TokenExpiredError") {
      return deny(req, res, 401, { error: "Invalid or expired authentication token. Please sign in again." });
    }
    return next(error);
  }
}

module.exports = authenticate;
