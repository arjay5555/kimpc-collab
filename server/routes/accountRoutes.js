const { fingerprint, integrationApprovalServerUrl } = require("../services/integrationApproval");
const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const mongoose = require("mongoose");
const { withTransaction } = require("../utils/transaction");
const router = express.Router();

const Account = require("../models/Account");
const Application = require("../models/Application");
const AuditLog = require("../models/AuditLog");
const SystemSetting = require("../models/SystemSetting");
const { getSystemSetting, setSystemSetting } = SystemSetting;

const { sendDeleteOtpEmail, sendDeveloperIntegrationAuthEmail } = require("../services/mailer");
const { sendAccountActivation } = require("../services/accountActivation");
const { logAudit, logSystemEvent, deriveModule, deriveAffectedRecord } = require("../services/auditLogger");
const authenticate = require("../middleware/authenticate");
const authorizeRoles = require("../middleware/authorizeRoles");
const {
  ROLES,
  PROFILE_FIELDS,
  clean,
  cleanEmail,
  fail,
  generateUserToken,
  requireAdmin,
  nextCooperativeId,
} = require("./routeHelpers");
const { assertVersion, saveVersioned, rethrowConcurrency } = require("../utils/concurrency");

// ---------- Access guards ----------
// Never trust actor/admin identity sent by the client: overwrite it with the authenticated user.
function bindActorIdentity(req, res, next) {
  const me = cleanEmail(req.user.email);
  if (!req.body || typeof req.body !== "object") req.body = {};
  req.body.adminEmail = me;
  req.body.actorEmail = me;
  req.headers["x-actor-email"] = me;
  req.headers["x-admin-email"] = me;
  next();
}
const adminOnly = [authenticate, authorizeRoles("admin"), bindActorIdentity];

// Allow the account owner, or one of the given staff roles, through.
function selfOrRoles(...roles) {
  return (req, res, next) => {
    const isSelf = cleanEmail(req.params.email) === cleanEmail(req.user.email);
    if (isSelf || roles.includes(String(req.user.role || "").toLowerCase())) return next();
    return fail(res, 403, "You can only access your own account.");
  };
}

const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
const { validatePhone } = require("../utils/phone");

// Temporary in-memory stores for multi-factor admin deletion flow
const deleteOtpStore = new Map(); // adminEmail -> { code, targetEmail, expiresAt, attempts }
const authorizedDeletions = new Map(); // token -> { adminEmail, targetEmail, expiresAt }

// ---------- Account & admin directory: authentication required (C1) ----------
// Members may read only their own record; everything else is admin-only.
router.use("/cooperative-id", authenticate, requireAdmin);
router.use("/accounts", authenticate, (req, res, next) => {
  const role = String(req.user?.role || "").toLowerCase();
  if (role === "admin") return next();
  const email = cleanEmail(req.params?.email);
  if (req.method === "GET" && email && email === cleanEmail(req.user?.email)) return next();
  return fail(res, 403, "Access denied. Administrator privileges required.");
});
router.use("/audit-logs", authenticate, requireAdmin);
router.use("/admin", authenticate, requireAdmin);

// ---------- Sequential Cooperative ID ----------
router.get("/cooperative-id/next", async (req, res) => {
  try {
    res.json({ cooperativeId: await nextCooperativeId() });
  } catch (error) {
    console.error("Error fetching next cooperative ID:", error);
    res.status(500).json({ error: "Failed to generate next cooperative ID." });
  }
});

// ---------- Accounts (admin directory + member profile) ----------

router.get("/accounts", ...adminOnly, async (req, res) => {
  try {
    res.json(await Account.find().sort({ createdAt: 1 }));
  } catch (error) {
    console.error("Error fetching accounts:", error);
    res.status(500).json({ error: "Failed to fetch accounts." });
  }
});

// GET /api/accounts/:email - Retrieve one account by email address.
router.get("/accounts/:email", authenticate, selfOrRoles("admin", "manager"), async (req, res) => {
  try {
    const account = await Account.findOne({ email: cleanEmail(req.params.email) });
    if (!account) return fail(res, 404, "Account not found.");
    res.json(account);
  } catch (error) {
    console.error("Error fetching account:", error);
    res.status(500).json({ error: "Failed to fetch account." });
  }
});

// Account created by an administrator (Staff or Member, pre-verified)
router.post("/accounts", ...adminOnly, async (req, res) => {
  try {
    const fullName = clean(req.body.fullName);
    const email = cleanEmail(req.body.email);
    const password = String(req.body.password ?? "");
    const role = clean(req.body.role);
    const adminActor = cleanEmail(req.user?.email);

    if (!fullName || !email) return fail(res, 400, "Full name and email are required.");
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(res, 400, "Enter a valid email address.");
    if (!ROLES.includes(role)) return fail(res, 400, "Please select a valid role (Member, Staff/Manager, or Admin).");
    if (password.length < 6) return fail(res, 400, "Password must be at least 6 characters.");
    if (await Account.exists({ email })) return fail(res, 409, "An account already exists for this email address.");

    let cooperativeId = clean(req.body.cooperativeId);
    if (!cooperativeId && (role === "member" || role === "manager")) {
      cooperativeId = await nextCooperativeId();
    }
    if (cooperativeId) {
      const existingCoop = await Account.findOne({
        $or: [
          { cooperativeId },
          { cooperativeId: cooperativeId.toUpperCase() },
        ],
      });
      if (existingCoop) {
        return fail(res, 409, `Cooperative ID "${cooperativeId}" is already assigned to another account (${existingCoop.fullName}).`);
      }
    }

    let adminPinHash = null;
    let mustChangePin = false;
    let assignedOneTimePin = null;

    if (role === "admin") {
      let pinInput = req.body.adminPin ? String(req.body.adminPin).trim() : "";
      if (!pinInput) {
        // Automatically generate a 6-digit one-time PIN if left blank
        pinInput = String(Math.floor(100000 + Math.random() * 900000));
      }
      if (!/^\d{6}$/.test(pinInput)) {
        return fail(res, 400, "One-time admin PIN must be exactly 6 digits.");
      }
      assignedOneTimePin = pinInput;
      adminPinHash = await bcrypt.hash(pinInput, 10);
      mustChangePin = true;
    }

    const phoneCheck = validatePhone(req.body.phone);
    if (!phoneCheck.ok) return fail(res, 400, phoneCheck.error);
    const phone = phoneCheck.value;
    const account = await Account.create({
      fullName,
      email,
      phone,
      cooperativeId: cooperativeId || undefined,
      passwordHash: await bcrypt.hash(password, 10),
      role,
      emailVerified: false,
      verificationStatus: "pending",
      activateAfterEmailVerification: true,
      adminPinHash,
      mustChangePin,
      mustChangePassword: Boolean(req.body.mustChangePassword),
    });

    await logAudit({
      action: "ACCOUNT_CREATED",
      actorEmail: adminActor,
      actorRole: "admin",
      targetEmail: email,
      targetName: fullName,
      targetRole: role,
      details: `Admin created a ${role} account pending email activation.`,
      req,
    });

    const responseJson = account.toJSON ? account.toJSON() : account;
    responseJson.activationEmailSent = await sendAccountActivation(account);
    res.set("Cache-Control", "no-store");
    if (assignedOneTimePin) {
      responseJson.oneTimePin = assignedOneTimePin;
    }

    res.status(201).json(responseJson);
  } catch (error) {
    console.error("Error creating account:", error);
    res.status(500).json({ error: error.message || "Failed to create account." });
  }
});

// Admin edits an account (fullName, email, password, role)
router.patch("/accounts/:email", ...adminOnly, async (req, res) => {
  try {
    const currentEmail = cleanEmail(req.params.email);
    const adminActor = cleanEmail(req.body.actorEmail || req.headers["x-actor-email"] || "admin");
    const account = await Account.findOne({ email: currentEmail }).select("+emailActivationToken +emailActivationExpiresAt");
    if (!account) return fail(res, 404, "Account not found.");
    assertVersion(account, req.body.version);

    const oldName = account.fullName;
    const oldRole = account.role;
    const newFullName = clean(req.body.fullName);
    const newEmail = req.body.email ? cleanEmail(req.body.email) : null;
    const newPassword = req.body.password ? String(req.body.password).trim() : null;
    const newRole = req.body.role ? clean(req.body.role) : null;
    let temporaryPassword = null;

    if (newFullName) account.fullName = newFullName;
    if (req.body.fullName !== undefined && !newFullName) return fail(res, 400, "Full name is required.");
    if (req.body.email !== undefined && !newEmail) return fail(res, 400, "Email is required.");
    if (req.body.username !== undefined) {
      const username = clean(req.body.username).toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{3,29}$/.test(username)) {
        return fail(res, 400, "Username must be 4–30 characters and use letters, numbers, dots, underscores, or hyphens.");
      }
      if (username !== account.username && await Account.exists({ username })) {
        return fail(res, 409, "This username is already taken.");
      }
      account.username = username;
    }
    if (req.body.cooperativeId !== undefined) {
      const cooperativeId = clean(req.body.cooperativeId);
      if (!/^[A-Za-z0-9][A-Za-z0-9-]{0,39}$/.test(cooperativeId)) {
        return fail(res, 400, "Enter a valid cooperative ID.");
      }
      if (cooperativeId !== account.cooperativeId && await Account.exists({ cooperativeId })) {
        return fail(res, 409, "This cooperative ID is already in use.");
      }
      account.cooperativeId = cooperativeId;
    }
    if (req.body.defaultFarmLocation !== undefined) {
      if (typeof req.body.defaultFarmLocation !== "string" || req.body.defaultFarmLocation.length > 500) {
        return fail(res, 400, "Default farm location must be text of at most 500 characters.");
      }
      const farmLocation = clean(req.body.defaultFarmLocation);
      if (farmLocation !== account.memberSettings?.defaultFarmLocation) {
        account.set("memberSettings.defaultFarmLocation", farmLocation);
        account.set("memberSettings.defaultFarmCoordinates", { lat: null, lng: null });
      }
    }
    for (const field of ["address", "address2", "city", "region", "postalCode", "country"]) {
      if (req.body[field] === undefined) continue;
      if (typeof req.body[field] !== "string" || req.body[field].length > 500) {
        return fail(res, 400, "Each address field must be text of at most 500 characters.");
      }
      account[field] = clean(req.body[field]);
    }

    if (req.body.phone !== undefined) {
      const phoneCheck = validatePhone(req.body.phone);
      if (!phoneCheck.ok) return fail(res, 400, phoneCheck.error);
      account.phone = phoneCheck.value;
    }

    if (newEmail && newEmail !== currentEmail) {
      if (newEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newEmail)) {
        return fail(res, 400, "Enter a valid email address.");
      }
      if (await Account.exists({ email: newEmail })) {
        return fail(res, 409, "An account already exists for that email address.");
      }
      account.email = newEmail;
      account.emailActivationToken = undefined;
      account.emailActivationExpiresAt = undefined;
      account.resetPasswordToken = null;
      account.resetPasswordExpires = null;
      account.adminPasswordRequested = false;
      account.pendingUpdate = null;
      account.tokenVersion = (account.tokenVersion || 0) + 1;
    }

    if (req.body.issueRecoveryPassword === true || req.body.oneTimePassword) {
      if (!account.adminPasswordRequested) {
        return fail(res, 400, "Cannot issue a One-Time Password. This account has not requested a one-time password on the login page.");
      }
      if (account.isSuspended || account.isArchived || !account.emailVerified || account.verificationStatus !== "verified") {
        return fail(res, 400, "Only active, verified accounts can receive a temporary password.");
      }
      const otpStr = req.body.issueRecoveryPassword === true
        ? crypto.randomBytes(12).toString("base64url")
        : String(req.body.oneTimePassword).trim();
      if (otpStr.length < 6 || Buffer.byteLength(otpStr) > 72) {
        return fail(res, 400, "Temporary passwords must be at least 6 characters and at most 72 bytes.");
      }
      if (req.body.issueRecoveryPassword === true) temporaryPassword = otpStr;
      account.passwordHash = await bcrypt.hash(otpStr, 10);
      account.mustChangePassword = true;
      account.adminPasswordRequested = false;
      account.oneTimePasswordSetAt = new Date();
      account.oneTimePasswordUsedAt = null;
      account.failedLoginAttempts = 0;
      account.lockoutUntil = null;
      account.tokenVersion = (account.tokenVersion || 0) + 1;
    }

    if (newRole) {
      if (!ROLES.includes(newRole)) return fail(res, 400, "Invalid role specified.");
      account.role = newRole;
    }

    if (req.body.adminPin && (account.role === "admin" || newRole === "admin")) {
      const pinStr = String(req.body.adminPin).trim();
      if (!/^\d{6}$/.test(pinStr)) {
        return fail(res, 400, "Admin Security PIN must be exactly 6 digits.");
      }
      account.adminPinHash = await bcrypt.hash(pinStr, 10);
      account.mustChangePin = false;
      account.pinSetAt = new Date();
    }

    if (typeof req.body.emailVerified === "boolean" && req.body.emailVerified !== account.emailVerified) {
      return fail(res, 409, "The account holder must verify their email using the activation link.");
    }

    await withTransaction(async (session) => {
      await saveVersioned(account, { session });

      if ((newEmail && newEmail !== currentEmail) || newFullName) {
        await Application.updateMany(
          { memberEmail: currentEmail },
          { memberEmail: account.email, memberName: account.fullName },
          { session }
        );
      }
    });

    if (newEmail && newEmail !== currentEmail && !account.emailVerified) await sendAccountActivation(account);

    if (temporaryPassword || req.body.oneTimePassword) {
      await logAudit({
        action: "ONE_TIME_PASSWORD_ISSUED",
        actorEmail: adminActor,
        actorRole: "admin",
        targetEmail: account.email,
        targetName: account.fullName,
        targetRole: account.role,
        details: `Administrator issued temporary One-Time Password (OTP) for account "${account.fullName}" (${account.email}) after member requested password recovery on login page.`,
        req,
      });
    }

    await logAudit({
      action: "ACCOUNT_UPDATED",
      actorEmail: adminActor,
      actorRole: "admin",
      targetEmail: account.email,
      targetName: account.fullName,
      targetRole: account.role,
      details: `Admin updated account "${oldName}" (${oldRole}) -> Name: "${account.fullName}", Role: ${account.role}${newPassword ? ", Password: reset" : ""}${newEmail && newEmail !== currentEmail ? `, Email changed from ${currentEmail}` : ""}`,
      req,
    });

    if (temporaryPassword) {
      res.set("Cache-Control", "no-store");
      return res.json({ account: account.toJSON(), temporaryPassword });
    }
    res.json(account);
  } catch (error) {
    rethrowConcurrency(error);
    if (error.code === 11000) return fail(res, 409, "The email, username, or cooperative ID is already in use.");
    console.error("Error updating account:", error);
    res.status(500).json({ error: "Failed to update account." });
  }
});

// Admin suspends / unsuspends an account
router.patch("/accounts/:email/suspend", ...adminOnly, async (req, res) => {
  try {
    const targetEmail = cleanEmail(req.params.email);
    const adminActor = cleanEmail(req.user?.email);
    const isSuspended = req.body.isSuspended === true;
    const reason = clean(req.body.reason || "");

    if (targetEmail === adminActor) {
      return fail(res, 400, "You cannot suspend your own administrator account.");
    }

    const account = await Account.findOne({ email: targetEmail });
    if (!account) return fail(res, 404, "Account not found.");

    if (!account.emailVerified) return fail(res, 409, "The account holder must activate their email before the status can be changed.");
    account.isSuspended = isSuspended;
    account.suspendedAt = isSuspended ? new Date() : null;
    account.suspensionReason = isSuspended ? (reason || "Suspended by administrator") : "";

    await saveVersioned(account);

    await logAudit({
      action: isSuspended ? "ACCOUNT_SUSPENDED" : "ACCOUNT_ACTIVATED",
      actorEmail: adminActor,
      actorRole: "admin",
      targetEmail: account.email,
      targetName: account.fullName,
      targetRole: account.role,
      details: isSuspended
        ? `Administrator suspended ${account.role} account "${account.fullName}" (${account.email}). Reason: ${account.suspensionReason}`
        : `Administrator restored/unsuspended ${account.role} account "${account.fullName}" (${account.email}).`,
      req,
    });

    res.json(account);
  } catch (error) {
    rethrowConcurrency(error);
    console.error("Error toggling account suspension:", error);
    res.status(500).json({ error: "Failed to update account suspension." });
  }
});

// Admin archives / unarchives (restores) an account
router.patch("/accounts/:email/archive", ...adminOnly, async (req, res) => {
  try {
    const targetEmail = cleanEmail(req.params.email);
    const adminActor = cleanEmail(req.user?.email);
    const isArchived = req.body.isArchived === true;

    if (targetEmail === adminActor) {
      return fail(res, 400, "You cannot archive your own administrator account.");
    }

    const account = await Account.findOne({ email: targetEmail });
    if (!account) return fail(res, 404, "Account not found.");

    if (!account.emailVerified) return fail(res, 409, "The account holder must activate their email before the status can be changed.");
    account.isArchived = isArchived;
    account.archivedAt = isArchived ? new Date() : null;

    await saveVersioned(account);

    await logAudit({
      action: isArchived ? "ACCOUNT_ARCHIVED" : "ACCOUNT_RESTORED",
      actorEmail: adminActor,
      actorRole: "admin",
      targetEmail: account.email,
      targetName: account.fullName,
      targetRole: account.role,
      details: isArchived
        ? `Administrator moved ${account.role} account "${account.fullName}" (${account.email}) to the archive folder.`
        : `Administrator restored archived ${account.role} account "${account.fullName}" (${account.email}) back to active status.`,
      req,
    });

    res.json(account);
  } catch (error) {
    rethrowConcurrency(error);
    console.error("Error toggling account archive:", error);
    res.status(500).json({ error: "Failed to update account archive status." });
  }
});

// ---------- 6-DIGIT ADMIN ACTION SECURITY PIN SYSTEM ----------

// 1. Get current PIN status for an admin
router.get("/admin/pin-status", ...adminOnly, async (req, res) => {
  try {
    const email = cleanEmail(req.user.email);
    if (!email) return fail(res, 400, "Admin email required.");

    const admin = await Account.findOne({ email });
    if (!admin || admin.role !== "admin") return fail(res, 403, "Administrator privileges required.");

    res.json({
      ok: true,
      hasPin: Boolean(admin.adminPinHash),
      mustChangePin: Boolean(admin.mustChangePin),
    });
  } catch (error) {
    console.error("Error fetching PIN status:", error);
    res.status(500).json({ error: "Failed to fetch PIN status." });
  }
});

// 2. Set initial 6-digit PIN (for 1st admin or Google admins without a PIN)
router.post("/admin/set-initial-pin", ...adminOnly, async (req, res) => {
  try {
    const email = cleanEmail(req.user.email);
    const newPin = String(req.body.newPin ?? "").trim();
    const confirmPin = String(req.body.confirmPin ?? "").trim();

    if (!email) return fail(res, 400, "Admin email required.");
    const admin = await Account.findOne({ email });
    if (!admin || admin.role !== "admin") return fail(res, 403, "Administrator privileges required.");

    if (admin.adminPinHash && !admin.mustChangePin) {
      return fail(res, 400, "Admin PIN has already been set. Use Change PIN instead.");
    }

    if (!/^\d{6}$/.test(newPin)) {
      return fail(res, 400, "Security PIN must be exactly 6 digits.");
    }

    if (newPin !== confirmPin) {
      return fail(res, 400, "PIN confirmation does not match.");
    }

    admin.adminPinHash = await bcrypt.hash(newPin, 10);
    admin.mustChangePin = false;
    admin.pinSetAt = new Date();
    await admin.save();

    await logAudit({
      action: "ADMIN_PIN_INITIALIZED",
      actorEmail: email,
      actorRole: "admin",
      details: "Administrator initialized permanent 6-digit security PIN",
      req,
    });

    res.json({ ok: true, message: "6-digit admin security PIN has been set successfully." });
  } catch (error) {
    console.error("Error setting initial PIN:", error);
    res.status(500).json({ error: "Failed to set security PIN." });
  }
});

// 3. Change One-Time Temporary PIN or update PIN
router.post("/admin/change-pin", ...adminOnly, async (req, res) => {
  try {
    const email = cleanEmail(req.user.email);
    const currentPin = String(req.body.currentPin ?? "").trim();
    const newPin = String(req.body.newPin ?? "").trim();
    const confirmPin = String(req.body.confirmPin ?? "").trim();

    if (!email) return fail(res, 400, "Admin email required.");
    const admin = await Account.findOne({ email });
    if (!admin || admin.role !== "admin") return fail(res, 403, "Administrator privileges required.");

    if (!admin.adminPinHash) {
      return fail(res, 409, "No PIN has been set yet. Please set your initial PIN first.");
    } else {
      const pinStatus = await checkAdminPin(admin, currentPin);
      if (pinStatus !== 200) {
        await logAudit({
          action: "ADMIN_PIN_CHANGE_FAILED",
          actorEmail: email,
          actorRole: "admin",
          details: "Attempted PIN change with invalid current PIN",
          status: "Failed",
          req,
        });
        return fail(res, pinStatus, pinStatus === 429 ? "PIN verification is temporarily locked." : "Current PIN is incorrect.");
      }
    }

    if (!/^\d{6}$/.test(newPin)) {
      return fail(res, 400, "New security PIN must be exactly 6 digits.");
    }

    if (newPin !== confirmPin) {
      return fail(res, 400, "New PIN confirmation does not match.");
    }

    if (newPin === currentPin) {
      return fail(res, 400, "New PIN must be different from current PIN.");
    }

    admin.adminPinHash = await bcrypt.hash(newPin, 10);
    admin.mustChangePin = false;
    admin.pinSetAt = new Date();
    await admin.save();

    await logAudit({
      action: "ADMIN_PIN_CHANGED",
      actorEmail: email,
      actorRole: "admin",
      details: "Administrator successfully updated 6-digit security PIN",
      req,
    });

    res.json({ ok: true, message: "Admin security PIN updated successfully." });
  } catch (error) {
    console.error("Error changing admin PIN:", error);
    res.status(500).json({ error: "Failed to update security PIN." });
  }
});

// In-memory rate limiting and lockout store for Admin PIN attempts

const MAX_PIN_ATTEMPTS = 5;

async function checkAdminPin(admin, pin) {
  const key = `admin_pin_attempts:${admin.id}`;
  return withTransaction(async () => {
    const attempt = (await SystemSetting.findOne({ key }).lean())?.value || { count: 0, lockedUntil: 0 };
    const now = Date.now();
    if (attempt.lockedUntil > now) return 429;
    if (await bcrypt.compare(pin, admin.adminPinHash)) {
      if (attempt.count) await SystemSetting.deleteOne({ key });
      return 200;
    }
    const count = (attempt.lockedUntil ? 0 : attempt.count) + 1;
    const lockedUntil = count >= MAX_PIN_ATTEMPTS ? now + PIN_LOCKOUT_MS : 0;
    await setSystemSetting(key, { count, lockedUntil });
    return lockedUntil ? 429 : 400;
  });
}
const PIN_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes

// 4. Verify 6-digit PIN for destructive actions
router.post("/admin/verify-pin", ...adminOnly, async (req, res) => {
  try {
    const adminEmail = cleanEmail(req.body.adminEmail);
    const pin = String(req.body.pin ?? "").trim();
    const targetEmail = cleanEmail(req.body.targetEmail);

    if (!adminEmail || !pin) return fail(res, 400, "Admin email and 6-digit PIN are required.");

    const admin = await Account.findOne({ email: adminEmail });
    if (!admin || admin.role !== "admin") {
      await logAudit({
        action: "ADMIN_AUTH_FAILED",
        actorEmail: adminEmail,
        actorRole: "unknown",
        details: "Admin PIN verification denied: user is not an administrator",
        status: "Denied",
        req,
      });
      return fail(res, 403, "Administrator privileges required.");
    }

    if (!admin.adminPinHash) return fail(res, 409, "Set up your administrator PIN first.");
    const pinStatus = await checkAdminPin(admin, pin);
    if (pinStatus !== 200) {
      await logAudit({
        action: pinStatus === 429 ? "ADMIN_PIN_LOCKED" : "ADMIN_PIN_FAILED",
        actorEmail: adminEmail, actorRole: "admin", status: "Failed",
        details: "Administrator PIN verification failed.", req,
      });
      return fail(res, pinStatus, pinStatus === 429 ? "PIN verification is temporarily locked." : "Incorrect administrator PIN.");
    }

    const targetAccount = targetEmail ? await Account.findOne({ email: targetEmail }) : null;

    // Generate single-use authorization token
    const deleteToken = crypto.randomUUID();
    authorizedDeletions.set(deleteToken, {
      adminEmail,
      targetEmail,
      purpose: targetEmail ? "account-archive" : "integration-pin",
      tokenVersion: req.user.tokenVersion || 0,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });

    const actionLabel = req.body.actionDescription || req.body.action || (targetEmail ? `action on account (${targetEmail})` : "administrative action");
    await logAudit({
      action: "ADMIN_PIN_VERIFIED",
      actorEmail: adminEmail,
      actorRole: "admin",
      targetEmail: targetEmail || "System Integrations",
      details: `Admin 6-digit PIN verified to authorize ${actionLabel}`,
      req,
    });

    res.json({
      ok: true,
      deleteToken,
      target: targetAccount ? {
        email: targetAccount.email,
        fullName: targetAccount.fullName,
        role: targetAccount.role,
      } : null,
      message: "Admin 6-digit security PIN verified.",
    });
  } catch (error) {
    console.error("Error verifying admin PIN:", error);
    res.status(500).json({ error: "Failed to verify admin PIN." });
  }
});

// ---------- SYSTEM DEVELOPER DUAL-CONTROL INTEGRATION AUTHORIZATION ----------

// Dual-control authorization store (in-memory cache + MongoDB SystemSetting persistence)
// requestId -> { requestId, token, otpCode, adminEmail, adminName, actionDescription, devEmail, status, expiresAt, createdAt }
const developerAuthStore = new Map();
const developerTokenIndex = new Map();

async function saveDevAuthRecord(record) {
  developerAuthStore.set(record.requestId, record);
  if (record.token) {
    developerTokenIndex.set(record.token, record.requestId);
  }
  // Request record + token index commit together. Operations inside one transaction must run
  // sequentially (a session does not allow parallel operations).
  await withTransaction(async () => {
    await setSystemSetting(`dev_auth_req:${record.requestId}`, record, "Developer dual-control auth request", record.adminEmail);
    if (record.token) {
      await setSystemSetting(`dev_auth_tok:${record.token}`, record.requestId, "Developer dual-control auth token index", record.adminEmail);
    }
  });
}

async function getDevAuthRecordByRequestId(requestId) {
  const fromDb = await getSystemSetting(`dev_auth_req:${requestId}`, null);
  if (fromDb && typeof fromDb === "object") {
    developerAuthStore.set(requestId, fromDb);
    if (fromDb.token) developerTokenIndex.set(fromDb.token, requestId);
    return fromDb;
  }
  return developerAuthStore.get(requestId) || null;
}

async function getDevAuthRecordByToken(token) {
  if (!token) return null;
  let requestId = developerTokenIndex.get(token);
  if (!requestId) {
    requestId = await getSystemSetting(`dev_auth_tok:${token}`, null);
  }
  if (!requestId) return null;
  return await getDevAuthRecordByRequestId(requestId);
}

function maskDevEmail(email) {
  if (!email || !email.includes("@")) return "dev••••@••••.com";
  const [local, domain] = email.split("@");
  const visible = local.slice(0, 2);
  return `${visible}${"•".repeat(Math.max(4, local.length - 2))}@${domain}`;
}

function renderDevAuthResultPage({ success, title, message }) {
  const bgBadge = success ? "#dcfce7" : "#fee2e2";
  const textBadge = success ? "#15803d" : "#991b1b";
  const icon = success ? "✓" : "✕";

  return `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>${title} - KIMPC Security</title>
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 24px; min-height: 100vh; display: flex; align-items: center; justify-content: center; }
        .card { max-width: 460px; width: 100%; background: #1e293b; border-radius: 16px; border: 1px solid #334155; padding: 36px 30px; text-align: center; box-shadow: 0 20px 25px -5px rgba(0,0,0,0.5); }
        .icon-circle { width: 64px; height: 64px; border-radius: 50%; background: ${bgBadge}; color: ${textBadge}; font-size: 28px; font-weight: 900; display: flex; align-items: center; justify-content: center; margin: 0 auto 20px; }
        h1 { font-size: 1.35rem; margin: 0 0 12px; color: #f8fafc; font-weight: 800; }
        p { font-size: 0.92rem; color: #94a3b8; line-height: 1.6; margin: 0 0 24px; }
        .status-pill { display: inline-block; padding: 6px 14px; background: rgba(255,255,255,0.06); border-radius: 20px; font-size: 0.78rem; font-weight: 600; color: #cbd5e1; }
        .footer { font-size: 0.74rem; color: #64748b; margin-top: 24px; border-top: 1px solid #334155; padding-top: 16px; }
      </style>
    </head>
    <body>
      <div class="card">
        <div class="icon-circle">${icon}</div>
        <h1>${title}</h1>
        <p>${message}</p>
        <div class="status-pill">KIMPC Security Shield Protocol</div>
        <div class="footer">You may safely close this browser window.</div>
      </div>
    </body>
    </html>
  `;
}

// 1. Dispatch Developer Authorization Request via Email
router.post("/admin/integrations/dev-auth/request", ...adminOnly, async (req, res) => {
  try {
    const adminEmail = cleanEmail(req.body.adminEmail || req.user?.email);

    if (!adminEmail) return fail(res, 400, "Admin email is required.");
    const admin = await Account.findOne({ email: adminEmail });
    if (!admin || admin.role !== "admin") return fail(res, 403, "Administrator access required.");

    const action = fingerprint(req.body.endpoint, req.body.change);
    if (!action) return fail(res, 400, "Choose an integration change to approve.");
    const proof = authorizedDeletions.get(req.body.pinProof);
    if (!proof || proof.purpose !== "integration-pin" || proof.adminEmail !== adminEmail ||
        proof.tokenVersion !== (req.user.tokenVersion || 0) || proof.expiresAt <= Date.now()) {
      return fail(res, 403, "Verify your PIN before requesting developer approval.");
    }
    authorizedDeletions.delete(req.body.pinProof);

    const devEmail = cleanEmail(process.env.SYSTEM_DEVELOPER_EMAIL);
    if (!devEmail) return fail(res, 503, "Developer approval email is not configured.");
    if (devEmail === adminEmail) return fail(res, 403, "Approval requires a separate developer email address.");
    const actionDescription = req.body.endpoint.startsWith("/admin/settings/")
      ? (req.body.change.enabled ? "Enable " : "Disable ") + req.body.endpoint.split("/").pop()
      : req.body.endpoint.split("/").slice(-2).reverse().join(" — ");
    const requestId = crypto.randomUUID();
    const token = crypto.randomBytes(32).toString("hex");
    const otpCode = String(crypto.randomInt(100000, 1000000));
    const expiresAt = Date.now() + 15 * 60 * 1000; // 15 minutes

    const record = {
      requestId,
      token,
      otpCode,
      adminEmail: admin.email,
      adminName: admin.fullName || "System Admin",
      actionDescription,
      action,
      tokenVersion: req.user.tokenVersion || 0,
      devEmail,
      status: "PENDING",
      expiresAt,
      createdAt: Date.now(),
    };

    await saveDevAuthRecord(record);

    const serverBaseUrl = integrationApprovalServerUrl();
    const authorizeUrl = `${serverBaseUrl}/api/admin/integrations/dev-auth/authorize?token=${token}`;
    const denyUrl = `${serverBaseUrl}/api/admin/integrations/dev-auth/deny?token=${token}`;

    const delivery = await sendDeveloperIntegrationAuthEmail({
      toEmail: devEmail,
      adminEmail: admin.email,
      adminName: admin.fullName,
      actionDescription,
      authorizeUrl,
      denyUrl,
      otpCode,
      expiryMinutes: 15,
    });
    if (!delivery?.sent) return fail(res, 502, "Could not deliver the developer approval email. Verify your PIN to try again.");

    await logAudit({
      action: "DEV_AUTH_REQUESTED",
      actorEmail: admin.email,
      actorRole: "admin",
      targetEmail: devEmail,
      details: `Dispatched dual-control authorization request to System Developer (${devEmail}) for action: ${actionDescription}`,
      req,
    });

    res.json({
      ok: true,
      requestId,
      devEmailMasked: maskDevEmail(devEmail),
      expiresAt,
      message: "Authorization request sent to the System Developer.",
    });
  } catch (err) {
    console.error("Developer auth request error:", err);
    res.status(500).json({ error: "Failed to dispatch developer authorization request." });
  }
});

// 2. Poll Status of Developer Authorization Request
router.get("/admin/integrations/dev-auth/status/:requestId", ...adminOnly, async (req, res) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");

  const { requestId } = req.params;
  const record = await getDevAuthRecordByRequestId(requestId);
  if (!record || record.adminEmail !== req.user.email) {
    return res.json({ ok: false, status: "NOT_FOUND", error: "Request not found or expired." });
  }

  if (Date.now() > record.expiresAt && record.status === "PENDING") {
    record.status = "EXPIRED";
  }

  res.json({
    ok: true,
    requestId: record.requestId,
    status: record.status, // "PENDING" | "APPROVED" | "DENIED" | "EXPIRED"
    actionDescription: record.actionDescription,
    expiresAt: record.expiresAt,
  });
});

// 3. Verify Developer OTP Code (Direct fallback for phone/in-person authorization)
router.post("/admin/integrations/dev-auth/verify-otp", ...adminOnly, async (req, res) => {
  try {
    const requestId = String(req.body.requestId || "").trim();
    const otpCode = String(req.body.otpCode || "").trim();

    if (!requestId || !otpCode) {
      return fail(res, 400, "Request ID and 6-digit developer OTP are required.");
    }

    const record = await getDevAuthRecordByRequestId(requestId);
    if (!record) {
      return fail(res, 404, "Authorization request expired or not found. Please initiate a new request.");
    }

    if (Date.now() > record.expiresAt) {
      record.status = "EXPIRED";
      return fail(res, 410, "Developer authorization request has expired. Please initiate a new request.");
    }

    if (record.status === "DENIED") {
      return fail(res, 403, "This request was denied by the System Developer.");
    }

    if (cleanEmail(record.adminEmail) !== cleanEmail(req.user.email)) {
      return fail(res, 403, "This authorization request belongs to another administrator.");
    }

    if (record.status === "APPROVED") {
      return res.json({ ok: true, message: "System Developer authorization already confirmed." });
    }

    record.otpAttempts = (record.otpAttempts || 0) + 1;
    const expectedOtp = Buffer.from(String(record.otpCode || ""));
    const givenOtp = Buffer.from(otpCode);
    const otpOk = expectedOtp.length === givenOtp.length && crypto.timingSafeEqual(expectedOtp, givenOtp);
    if (!otpOk) {
      const exhausted = record.otpAttempts >= 5;
      if (exhausted) {
        record.status = "EXPIRED";
        record.expiresAt = Date.now() - 1;
      }
      await SystemSetting.updateOne({
        key: "dev_auth_req:" + requestId, "value.status": "PENDING",
        "value.expiresAt": { $gt: Date.now() },
      }, [{ $set: {
        "value.otpAttempts": { $add: [{ $ifNull: ["$value.otpAttempts", 0] }, 1] },
        "value.status": { $cond: [{ $gte: [{ $ifNull: ["$value.otpAttempts", 0] }, 4] }, "EXPIRED", "PENDING"] },
      } }], { updatePipeline: true });
      return fail(res, 401, exhausted
        ? "Too many invalid attempts. Please initiate a new authorization request."
        : "Invalid 6-digit Developer OTP code.");
    }

    const result = await SystemSetting.updateOne({
      key: "dev_auth_req:" + requestId, "value.status": "PENDING",
      "value.expiresAt": { $gt: Date.now() },
    }, { $set: { "value.status": "APPROVED" } });
    if (!result.modifiedCount) return fail(res, 409, "This request is no longer pending.");

    await logAudit({
      action: "DEV_AUTH_APPROVED",
      actorEmail: record.adminEmail,
      actorRole: "admin",
      targetEmail: record.devEmail,
      details: `Developer authorization verified via 6-digit OTP code for action: ${record.actionDescription}`,
      req,
    });

    res.json({
      ok: true,
      status: "APPROVED",
      message: "System Developer authorization confirmed successfully.",
    });
  } catch (err) {
    console.error("Developer OTP verify error:", err);
    res.status(500).json({ error: "Failed to verify developer OTP." });
  }
});

// 4. Developer Single-Click Authorize Link (From Email)
router.get("/admin/integrations/dev-auth/authorize", async (req, res) => {
  const token = String(req.query.token || "");
  if (!/^[a-f0-9]{64}$/.test(token)) return res.sendStatus(410);
  const record = await getDevAuthRecordByToken(token);
  if (!record || record.status !== "PENDING" || record.expiresAt <= Date.now()) return res.sendStatus(410);
  res.set("Referrer-Policy", "no-referrer");
  return res.send(`<html lang="en"><title>Integration approval</title><h1>Confirm approval</h1><p>${escapeHtml(record.adminEmail)} requested ${escapeHtml(record.actionDescription)}.</p><form method="post" action="/api/admin/integrations/dev-auth/authorize"><input type="hidden" name="token" value="${token}"><button>Confirm approval</button></form></html>`);
});

router.post("/admin/integrations/dev-auth/authorize", async (req, res) => {
  const token = String(req.body?.token || "").trim();
  const record = await getDevAuthRecordByToken(token);

  if (!record || Date.now() > record.expiresAt) {
    return res.status(410).send(renderDevAuthResultPage({
      success: false,
      title: "Authorization Link Expired or Invalid",
      message: "This authorization request has expired or has already been used.",
    }));
  }

  const result = await SystemSetting.updateOne({
    key: "dev_auth_req:" + record.requestId, "value.status": "PENDING", "value.expiresAt": { $gt: Date.now() },
  }, { $set: { "value.status": "APPROVED" } });
  if (!result.modifiedCount) return res.status(409).send("This request has already been decided.");

  await logAudit({
    action: "DEV_AUTH_APPROVED",
    actorEmail: record.adminEmail,
    actorRole: "admin",
    targetEmail: record.devEmail,
    details: `System Developer (${record.devEmail}) clicked Authorize link for action: ${record.actionDescription}`,
    req,
  });

  return res.send(renderDevAuthResultPage({
    success: true,
    title: "Action Successfully Authorized",
    message: `You have authorized Admin <strong>${escapeHtml(record.adminName)}</strong> (${escapeHtml(record.adminEmail)}) to modify <strong>${escapeHtml(record.actionDescription)}</strong>. The administrator portal has automatically unlocked.`,
  }));
});

// 5. Developer Single-Click Deny Link (From Email)
router.get("/admin/integrations/dev-auth/deny", async (req, res) => {
  const token = String(req.query.token || "");
  if (!/^[a-f0-9]{64}$/.test(token)) return res.sendStatus(410);
  const record = await getDevAuthRecordByToken(token);
  if (!record || record.status !== "PENDING" || record.expiresAt <= Date.now()) return res.sendStatus(410);
  res.set("Referrer-Policy", "no-referrer");
  return res.send(`<html lang="en"><title>Integration approval</title><h1>Confirm denial</h1><p>${escapeHtml(record.adminEmail)} requested ${escapeHtml(record.actionDescription)}.</p><form method="post" action="/api/admin/integrations/dev-auth/deny"><input type="hidden" name="token" value="${token}"><button>Confirm denial</button></form></html>`);
});

router.post("/admin/integrations/dev-auth/deny", async (req, res) => {
  const token = String(req.body?.token || "").trim();
  const record = await getDevAuthRecordByToken(token);

  if (!record || Date.now() > record.expiresAt) {
    return res.status(410).send(renderDevAuthResultPage({
      success: false,
      title: "Request Expired or Invalid",
      message: "This request has expired or is no longer valid.",
    }));
  }

  const result = await SystemSetting.updateOne({
    key: "dev_auth_req:" + record.requestId, "value.status": "PENDING", "value.expiresAt": { $gt: Date.now() },
  }, { $set: { "value.status": "DENIED" } });
  if (!result.modifiedCount) return res.status(409).send("This request has already been decided.");

  await logAudit({
    action: "DEV_AUTH_DENIED",
    actorEmail: record.adminEmail,
    actorRole: "admin",
    targetEmail: record.devEmail,
    details: `System Developer (${record.devEmail}) clicked Deny link for action: ${record.actionDescription}`,
    req,
  });

  return res.send(renderDevAuthResultPage({
    success: false,
    title: "Integration Modification Denied",
    message: `You have blocked the request by Admin <strong>${escapeHtml(record.adminName)}</strong> to modify <strong>${escapeHtml(record.actionDescription)}</strong>. The action has been blocked.`,
  }));
});

// ---------- MULTI-FACTOR ACCOUNT DELETION VERIFICATION FLOW ----------

// Step 2 Verification: Re-authenticate Admin (Accepts either 6-digit PIN or password)
router.post("/admin/verify-password", ...adminOnly, async (req, res) => {
  try {
    const adminEmail = cleanEmail(req.body.adminEmail);
    const passwordOrPin = String(req.body.pin || req.body.password || "").trim();

    if (!adminEmail || !passwordOrPin) return fail(res, 400, "Admin email and security PIN/password are required.");

    const admin = await Account.findOne({ email: adminEmail });
    if (!admin || admin.role !== "admin") {
      await logAudit({
        action: "ADMIN_AUTH_FAILED",
        actorEmail: adminEmail,
        actorRole: "unknown",
        details: "Admin re-verification denied: user is not an administrator",
        status: "Denied",
        req,
      });
      return fail(res, 403, "Administrator privileges required.");
    }

    let match = false;
    if (admin.adminPinHash) {
      match = await bcrypt.compare(passwordOrPin, admin.adminPinHash);
    }
    if (!match && admin.passwordHash) {
      match = await bcrypt.compare(passwordOrPin, admin.passwordHash);
    }

    if (!match) {
      await logAudit({
        action: "ADMIN_AUTH_FAILED",
        actorEmail: adminEmail,
        actorRole: "admin",
        details: "Admin verification failed: incorrect PIN or password",
        status: "Failed",
        req,
      });
      return fail(res, 400, "Incorrect 6-digit admin PIN or password.");
    }

    const targetEmail = cleanEmail(req.body.targetEmail);
    const targetAccount = targetEmail ? await Account.findOne({ email: targetEmail }) : null;

    const deleteToken = crypto.randomUUID();
    authorizedDeletions.set(deleteToken, {
      adminEmail,
      targetEmail,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });

    await logAudit({
      action: "ADMIN_PASSWORD_VERIFIED",
      actorEmail: adminEmail,
      actorRole: "admin",
      targetEmail,
      details: `Admin password verified to authorize deletion of account (${targetEmail})`,
      req,
    });

    res.json({
      ok: true,
      deleteToken,
      target: targetAccount ? {
        email: targetAccount.email,
        fullName: targetAccount.fullName,
        role: targetAccount.role,
      } : null,
      message: "Admin password verified.",
    });
  } catch (error) {
    console.error("Error verifying password/PIN:", error);
    res.status(500).json({ error: "Failed to verify admin password." });
  }
});

// Step 3 Verification: Generate and send OTP to Admin Email
router.post("/admin/request-delete-otp", ...adminOnly, async (req, res) => {
  try {
    const adminEmail = cleanEmail(req.body.adminEmail);
    const targetEmail = cleanEmail(req.body.targetEmail);

    if (!adminEmail || !targetEmail) return fail(res, 400, "Admin email and target email are required.");
    if (adminEmail === targetEmail) return fail(res, 400, "You cannot delete your own admin account.");

    const admin = await Account.findOne({ email: adminEmail });
    if (!admin || admin.role !== "admin") return fail(res, 403, "Administrator privileges required.");

    const target = await Account.findOne({ email: targetEmail });
    if (!target) return fail(res, 404, "Target account does not exist.");

    const otpCode = String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = Date.now() + 5 * 60 * 1000; // 5 minutes validity

    deleteOtpStore.set(adminEmail, {
      code: otpCode,
      targetEmail,
      expiresAt,
      attempts: 0,
    });

    const emailResult = await sendDeleteOtpEmail({
      toEmail: adminEmail,
      otpCode,
      targetName: target.fullName,
      targetRole: target.role,
      targetEmail: target.email,
    });

    await logAudit({
      action: "DELETE_OTP_SENT",
      actorEmail: adminEmail,
      actorRole: "admin",
      targetEmail: target.email,
      targetName: target.fullName,
      targetRole: target.role,
      details: `Dispatched 6-digit deletion OTP to admin email (${adminEmail}) for account "${target.fullName}" (${target.role}) [Method: ${emailResult.sent ? "Real SMTP Email" : "Local Simulator"}]`,
      req,
    });

    res.json({
      ok: true,
      emailSent: Boolean(emailResult.sent),
      message: emailResult.sent
        ? `A 6-digit verification code has been delivered to ${adminEmail}.`
        : `A 6-digit verification code was generated for ${adminEmail}.`,
      demoOtp: null,
    });
  } catch (error) {
    console.error("Error requesting delete OTP:", error);
    res.status(500).json({ error: "Failed to send delete verification code." });
  }
});

// Step 3 Verification (part b): Verify OTP sent to Admin Email
router.post("/admin/verify-delete-otp", ...adminOnly, async (req, res) => {
  try {
    const adminEmail = cleanEmail(req.body.adminEmail);
    const targetEmail = cleanEmail(req.body.targetEmail);
    const enteredOtp = clean(req.body.otp);

    if (!adminEmail || !targetEmail || !enteredOtp) {
      return fail(res, 400, "Admin email, target email, and 6-digit OTP code are required.");
    }

    const session = deleteOtpStore.get(adminEmail);
    if (!session) {
      return fail(res, 400, "No active OTP request found. Please request a new verification code.");
    }

    if (Date.now() > session.expiresAt) {
      deleteOtpStore.delete(adminEmail);
      return fail(res, 400, "The verification code has expired. Please request a new one.");
    }

    if (session.targetEmail !== targetEmail) {
      return fail(res, 400, "Target mismatch for this OTP verification session.");
    }

    session.attempts = (session.attempts || 0) + 1;
    if (session.attempts > 5) {
      deleteOtpStore.delete(adminEmail);
      return fail(res, 400, "Too many failed attempts. Security session terminated.");
    }

    if (session.code !== enteredOtp) {
      await logAudit({
        action: "DELETE_OTP_FAILED",
        actorEmail: adminEmail,
        actorRole: "admin",
        targetEmail,
        details: "Invalid OTP code entered during account deletion authorization",
        status: "Failed",
        req,
      });
      return fail(res, 400, "Invalid 6-digit OTP code. Please check your email and try again.");
    }

    deleteOtpStore.delete(adminEmail);

    const deleteToken = crypto.randomUUID();
    authorizedDeletions.set(deleteToken, {
      adminEmail,
      targetEmail,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });

    const target = await Account.findOne({ email: targetEmail });
    if (!target) return fail(res, 404, "Target account does not exist.");

    await logAudit({
      action: "DELETE_OTP_VERIFIED",
      actorEmail: adminEmail,
      actorRole: "admin",
      targetEmail: target.email,
      targetName: target.fullName,
      targetRole: target.role,
      details: `Admin successfully confirmed email OTP for deleting account "${target.fullName}" (${target.role})`,
      req,
    });

    res.json({
      ok: true,
      deleteToken,
      target: {
        fullName: target.fullName,
        email: target.email,
        role: target.role,
        cooperativeId: target.cooperativeId || "",
      },
    });
  } catch (error) {
    console.error("Error verifying delete OTP:", error);
    res.status(500).json({ error: "Failed to verify delete OTP." });
  }
});

// Final Step: Complete Account Deletion (with verified token)
router.delete("/accounts/:email", ...adminOnly, async (req, res) => {
  try {
    const targetEmail = cleanEmail(req.params.email);
    const deleteToken = req.body?.deleteToken || req.headers["x-delete-token"];
    const adminActor = cleanEmail(req.user?.email);

    if (!deleteToken || !authorizedDeletions.has(deleteToken)) {
      return fail(res, 403, "Deletion authorization token missing or invalid. Complete admin verification first.");
    }

    const authData = authorizedDeletions.get(deleteToken);
    if (authData.adminEmail !== req.user.email) return fail(res, 403, "This approval belongs to another administrator.");

    if (authData.targetEmail !== targetEmail) {
      return fail(res, 403, "Authorization token target does not match the account being deleted.");
    }

    if (Date.now() > authData.expiresAt) {
      return fail(res, 403, "Authorization token has expired. Please repeat the verification process.");
    }

    const account = await Account.findOne({ email: targetEmail });
    if (!account) return fail(res, 404, "Account not found in MongoDB.");

    const fullName = account.fullName;
    const role = account.role;

    if (account.role === "admin") return fail(res, 403, "Administrator accounts cannot be archived here.");
    authorizedDeletions.delete(deleteToken);
    account.isArchived = true;
    account.archivedAt = new Date();
    account.tokenVersion = (account.tokenVersion || 0) + 1;
    await saveVersioned(account);

    await logAudit({
      action: "ACCOUNT_ARCHIVED",
      actorEmail: authData.adminEmail || adminActor,
      actorRole: "admin",
      targetEmail,
      targetName: fullName,
      targetRole: role,
      details: `Archived ${role} account "${fullName}" (${targetEmail}) following administrator password verification and final confirmation.`,
      req,
    });

    res.json({
      ok: true,
      deleted: targetEmail,
      fullName,
      role,
      message: `Account for ${fullName} (${role}) has been archived.`,
    });
  } catch (error) {
    console.error("Error deleting account:", error);
    res.status(500).json({ error: "Failed to delete account." });
  }
});

// Step 1 of a profile edit: store the changes as "pending".
router.post("/accounts/:email/profile-update", authenticate, selfOrRoles("admin"), async (req, res) => {
  try {
    const ownerEmail = cleanEmail(req.params.email);
    if (req.user.role !== "admin" && cleanEmail(req.user.email) !== ownerEmail) {
      return fail(res, 403, "You can only update your own profile.");
    }
    const account = await Account.findOne({ email: ownerEmail });
    if (!account) return fail(res, 404, "Account not found.");

    const pending = Object.fromEntries(PROFILE_FIELDS.map((field) => [field, clean(req.body[field])]));
    pending.email = pending.email.toLowerCase();
    if (!pending.fullName || !pending.email) return fail(res, 400, "Name and email are required.");
    if (pending.email !== ownerEmail && (await Account.exists({ email: pending.email }))) {
      return fail(res, 409, "An account already exists for this email address.");
    }
    account.pendingUpdate = pending;
    account.markModified("pendingUpdate");
    await account.save();

    await logAudit({
      action: "PROFILE_UPDATE_REQUESTED",
      module: "Accounts & Roles",
      actorEmail: account.email,
      actorName: account.fullName || "",
      actorRole: account.role || "member",
      actorId: account._id,
      targetEmail: account.email,
      targetName: pending.fullName || account.fullName,
      details: { pendingEmail: pending.email, fullName: pending.fullName },
      status: "Success",
      req,
    });

    res.json(account);
  } catch (error) {
    console.error("Error staging profile update:", error);
    res.status(500).json({ error: "Failed to stage profile update." });
  }
});

// Step 2: the member confirms, so the pending changes are applied.
router.post("/accounts/:email/profile-confirm", authenticate, selfOrRoles("admin"), async (req, res) => {
  try {
    const ownerEmail = cleanEmail(req.params.email);
    if (req.user.role !== "admin" && cleanEmail(req.user.email) !== ownerEmail) {
      return fail(res, 403, "You can only confirm your own profile update.");
    }
    const account = await Account.findOne({ email: ownerEmail });
    if (!account) return fail(res, 404, "Account not found.");
    const pending = account.pendingUpdate;
    if (!pending) return fail(res, 400, "There is no pending profile update.");
    if (pending.email !== ownerEmail && (await Account.exists({ email: pending.email }))) {
      return fail(res, 409, "An account already exists for this email address.");
    }

    PROFILE_FIELDS.forEach((field) => {
      account[field] = pending[field];
    });
    if (cleanEmail(pending.email) !== ownerEmail) account.emailVerified = false;
    account.pendingUpdate = null;
    await withTransaction(async (session) => {
      await saveVersioned(account, { session });
      await Application.updateMany(
        { memberEmail: ownerEmail },
        { memberEmail: account.email, memberName: account.fullName },
        { session }
      );
    });

    await logAudit({
      action: "PROFILE_UPDATED",
      actorEmail: account.email,
      actorRole: account.role,
      targetEmail: account.email,
      targetName: account.fullName,
      details: "Member confirmed profile details update",
      req,
    });

    res.json(account);
  } catch (error) {
    rethrowConcurrency(error);
    console.error("Error confirming profile update:", error);
    res.status(500).json({ error: "Failed to confirm profile update." });
  }
});

// ---------- AUDIT LOGS ENDPOINTS ----------

router.get("/audit-logs", ...adminOnly, async (req, res) => {
  try {
    const search = clean(req.query.search);
    const action = clean(req.query.action);
    const limit = Math.min(Number(req.query.limit) || 200, 500);
    const includeStats = req.query.stats === "true";

    const query = { isArchived: { $ne: true } };
    if (action && action !== "ALL") query.action = action;
    if (search) {
      query.$or = [
        { actorEmail: { $regex: String(search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } },
        { targetEmail: { $regex: String(search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } },
        { targetName: { $regex: String(search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } },
        { action: { $regex: String(search).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } },
      ];
    }

    const rawLogs = await AuditLog.find(query).sort({ createdAt: -1 }).limit(limit).lean();

    const logs = rawLogs.map((log) => {
      const resolvedModule = log.module && log.module !== "General" && log.module !== "System"
        ? log.module
        : deriveModule(log.action);

      const resolvedAffected = log.affectedRecord && log.affectedRecord !== "—"
        ? log.affectedRecord
        : deriveAffectedRecord(log);

      const actorEmail = log.actorEmail || log.actor?.email || "system@kimpc.coop";
      const actorName = log.actorName || log.actor?.fullName || (actorEmail.includes("@") ? actorEmail.split("@")[0] : "System");
      const actorRole = log.actorRole || log.actor?.role || "admin";

      let detailsText = "";
      if (typeof log.details === "object" && log.details !== null) {
        try {
          detailsText = Object.entries(log.details)
            .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`)
            .join(" • ");
        } catch (e) {
          detailsText = JSON.stringify(log.details);
        }
      } else {
        detailsText = String(log.details || "—");
      }

      return {
        _id: String(log._id),
        id: String(log._id),
        createdAt: log.createdAt,
        timestamp: log.createdAt,
        date: log.createdAt
          ? new Date(log.createdAt).toLocaleString("en-US", {
              month: "short",
              day: "numeric",
              year: "numeric",
              hour: "2-digit",
              minute: "2-digit",
            })
          : "Recently",
        performedBy: {
          name: actorName,
          email: actorEmail,
          role: actorRole,
        },
        actorEmail,
        actorName,
        actorRole,
        module: resolvedModule,
        action: log.action,
        affectedRecord: resolvedAffected,
        result: log.status || "Success",
        status: log.status || "Success",
        details: detailsText,
        rawDetails: log.details,
        ip: log.ip || "",
      };
    });

    if (includeStats) {
      const allActive = await AuditLog.countDocuments({ isArchived: { $ne: true } });
      const deletions = await AuditLog.countDocuments({ isArchived: { $ne: true }, action: /DELETED/ });
      const modifications = await AuditLog.countDocuments({ isArchived: { $ne: true }, action: /UPDATED|SUSPENDED|ARCHIVED|RESTORED|ACTIVATED/ });
      const logins = await AuditLog.countDocuments({ isArchived: { $ne: true }, action: /LOGIN/ });
      const bookings = await AuditLog.countDocuments({ isArchived: { $ne: true }, action: /BOOKING/ });
      return res.json({ logs, stats: { total: allActive, deletions, modifications, logins, bookings } });
    }

    res.json({ ok: true, logs, total: logs.length });
  } catch (error) {
    console.error("Error fetching audit logs:", error);
    res.status(500).json({ error: "Failed to fetch audit logs." });
  }
});

// DELETE /api/audit-logs - Archive audit logs and record the archive event.
router.delete("/audit-logs", ...adminOnly, async (req, res) => {
  try {
    const adminEmail = cleanEmail(req.body?.adminEmail || req.headers["x-admin-email"] || "admin");
    await AuditLog.updateMany({ isArchived: { $ne: true } }, { $set: { isArchived: true, archivedAt: new Date() } });
    await logAudit({
      action: "AUDIT_LOGS_ARCHIVED",
      actorEmail: adminEmail,
      actorRole: "admin",
      details: "All administrative audit log entries were archived by administrator",
      req,
    });
    res.json({ ok: true, message: "Audit logs archived." });
  } catch (error) {
    console.error("Error archiving audit logs:", error);
    res.status(500).json({ error: "Failed to archive audit logs." });
  }
});

// ---------- USER IMPERSONATION SYSTEM (ADMIN ONLY) ----------

// POST /api/admin/impersonate/end - Record the end of an administrator impersonation session.
router.post("/admin/impersonate/end", authenticate, async (req, res) => {
  try {
    const adminEmail = cleanEmail(req.auth?.impersonatedBy || req.user?.email || "admin");
    const targetEmail = cleanEmail(req.body?.targetEmail);
    const targetAccountId = req.body?.targetAccountId || "";

    await logSystemEvent({
      action: "IMPERSONATION_END",
      actorEmail: adminEmail,
      actorRole: "admin",
      targetEmail: targetEmail || "session",
      targetAccount: targetAccountId || targetEmail || "session",
      details: {
        message: "Admin exited user impersonation and returned to administrator dashboard",
        targetEmail,
        adminEmail,
      },
      status: "Success",
      req,
    });

    res.json({ ok: true, message: "Impersonation session ended." });
  } catch (error) {
    console.error("Error ending impersonation:", error);
    res.status(500).json({ error: "Failed to end impersonation session." });
  }
});

router.post("/admin/impersonate/:userId", requireAdmin, async (req, res) => {
  try {
    const { userId } = req.params;
    const admin = req.admin;

    let targetUser = null;
    if (mongoose.Types.ObjectId.isValid(userId)) {
      targetUser = await Account.findById(userId);
    }
    if (!targetUser) {
      targetUser = await Account.findOne({
        $or: [
          { cooperativeId: userId },
          { email: cleanEmail(userId) },
        ],
      });
    }

    if (!targetUser) {
      return fail(res, 404, "Target user not found.");
    }

    if (targetUser.email === admin.email) {
      return fail(res, 400, "You cannot impersonate your own administrator account.");
    }

    if (targetUser.role === "admin") {
      return fail(res, 403, "Administrator accounts cannot be impersonated.");
    }

    const token = generateUserToken(targetUser, {
      isImpersonated: true,
      impersonatedBy: admin.email,
      adminId: String(admin._id || admin.id),
    }, { expiresIn: "30m" });

    await logSystemEvent({
      action: "IMPERSONATION_START",
      actorEmail: admin.email,
      actorRole: "admin",
      actorId: admin.id || admin._id,
      targetEmail: targetUser.email,
      targetName: targetUser.fullName,
      targetRole: targetUser.role,
      targetAccount: String(targetUser._id || targetUser.id),
      details: {
        message: "Admin initiated user impersonation session",
        targetAccountId: String(targetUser._id || targetUser.id),
        targetCooperativeId: targetUser.cooperativeId,
        targetRole: targetUser.role,
        targetEmail: targetUser.email,
        adminEmail: admin.email,
      },
      status: "Success",
      req,
    });

    res.json({
      ok: true,
      token,
      user: {
        id: String(targetUser._id || targetUser.id),
        email: targetUser.email,
        role: targetUser.role,
        fullName: targetUser.fullName,
        cooperativeId: targetUser.cooperativeId,
      },
      message: `Impersonation session started for ${targetUser.fullName}`,
    });
  } catch (error) {
    console.error("Impersonation error:", error);
    res.status(500).json({ error: "Failed to create impersonation session." });
  }
});


module.exports = router;
