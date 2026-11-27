const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const Account = require("../models/Account");
const SystemSetting = require("../models/SystemSetting");
const authenticate = require("../middleware/authenticate");
const { logAudit } = require("../services/auditLogger");
const { withTransaction } = require("../utils/transaction");
const {
  sendPasswordResetEmail,
  sendPasswordChangedNotificationEmail,
  sendAccountLockoutSecurityEmail,
} = require("../services/mailer");
const {
  getEffectiveGoogleKeys,
  getAcceptedGoogleClientIds,
  getEffectiveFacebookKeys,
  getAcceptedFacebookApps,
  getEffectiveRecaptchaKeys,
  getEffectiveOneSignalKeys,
} = require("../services/apiKeyManager");
const {
  clean,
  cleanEmail,
  fail,
  getSystemSetting,
  setSystemSetting,
  generateUserToken,
  requireAdmin,
  verifyRecaptcha,
} = require("./routeHelpers");

const router = express.Router();

// Helper to calculate sequential Cooperative ID.
// `skip` moves past IDs that were taken concurrently (used by the register retry loop).
async function nextCooperativeId(skip = 0) {
  const year = String(new Date().getFullYear()).slice(-2);
  const prefix = `M${year}`;
  const regex = new RegExp(`^${prefix}(\\d{4})$`, "i");
  const accounts = await Account.find({ cooperativeId: regex }).select("cooperativeId").lean();
  const highest = accounts.reduce((max, a) => {
    const seq = parseInt(String(a.cooperativeId || "").slice(3), 10);
    return isNaN(seq) ? max : Math.max(max, seq);
  }, 0);
  return `${prefix}${String(highest + 1 + Math.max(0, Number(skip) || 0)).padStart(4, "0")}`;
}

// ---------- Registration & Verification ----------

router.post("/register", async (req, res) => {
  let fullName = clean(req.body.fullName);
  let firstName = clean(req.body.firstName);
  let middleName = clean(req.body.middleName || "");
  let lastName = clean(req.body.lastName);

  if (!fullName && (firstName || lastName)) {
    fullName = [firstName, middleName, lastName].filter(Boolean).join(" ");
  }

  if (fullName && (!firstName && !lastName)) {
    const parts = fullName.split(/\s+/);
    firstName = parts[0] || "";
    lastName = parts.slice(1).join(" ") || "";
  }

  const email = cleanEmail(req.body.email);
  const password = String(req.body.password ?? "");
  // NOTE: req.body.cooperativeId is intentionally ignored. The Cooperative No. ID (Member ID)
  // is always generated server-side so members cannot pick, guess, or collide with existing IDs.
  const username = clean(req.body.username).toLowerCase();
  const phone = clean(req.body.phone);
  const address = clean(req.body.address);

  if (!fullName || !email) return fail(res, 400, "Full name and email are required.");
  if (!username) return fail(res, 400, "Username is required.");
  if (!/^[a-z0-9][a-z0-9._-]{3,29}$/.test(username)) {
    return fail(res, 400, "Username must be 4-30 characters: letters, numbers, dot, dash or underscore, starting with a letter or number.");
  }
  const nameRe = /^\p{L}[\p{L}\s.'-]{1,39}$/u;
  if (!nameRe.test(firstName) || !nameRe.test(lastName)) {
    return fail(res, 400, "First and last name must be 2-40 letters (spaces, apostrophes, dots and dashes allowed).");
  }
  const phoneCompact = phone.replace(/[\s()-]/g, "");
  if (!/^(09\d{9}|\+639\d{9})$/.test(phoneCompact)) {
    return fail(res, 400, "Enter a valid PH mobile number, e.g. 09171234567.");
  }
  if (address.length < 10 || address.length > 150) {
    return fail(res, 400, "Address must be 10-150 characters.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 120) {
    return fail(res, 400, "Enter a valid email address.");
  }
  if (req.body.acceptTerms !== true) {
    return fail(res, 400, "You must agree to the By-laws and Rental Policies.");
  }
  if (password.length < 8 || password.length > 72 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return fail(res, 400, "Password must be 8-72 characters with at least one letter and one number.");
  }
  if (await Account.exists({ email })) return fail(res, 409, "An account already exists for this email address.");
  if (await Account.exists({ username })) return fail(res, 409, "This username is already taken.");

  try {
    if (await Account.exists({ email })) {
      return fail(res, 409, "An account already exists for this email address. Please sign in or use Forgot Password.");
    }

    const passwordHash = await bcrypt.hash(password, 10);
    let account = null;
    let coopId = "";
    const MAX_ID_ATTEMPTS = 6;

    for (let attempt = 0; attempt < MAX_ID_ATTEMPTS && !account; attempt++) {
      // Concurrent registrations can compute the same "next" ID; the unique index rejects the
      // loser, so step past the collision and retry with the following sequence number.
      coopId = await nextCooperativeId(attempt);
      try {
        account = await Account.create({
          firstName: firstName || "",
          middleName: middleName || "",
          lastName: lastName || "",
          fullName,
          email,
          username,
          phone: phoneCompact,
          address,
          termsAcceptedAt: new Date(),
          passwordHash,
          role: "member",
          cooperativeId: coopId,
          emailVerified: false,
          verificationStatus: "pending",
        });
      } catch (createErr) {
        if (createErr && createErr.code === 11000) {
          const dupField = Object.keys(createErr.keyPattern || createErr.keyValue || {})[0] || "";
          if (dupField === "email") {
            return fail(res, 409, "An account already exists for this email address. Please sign in or use Forgot Password.");
          }
          if (dupField === "username") {
            return fail(res, 409, "This username is already taken.");
          }
          if (dupField === "cooperativeId") continue;
        }
        throw createErr;
      }
    }

    if (!account) {
      return fail(res, 503, "We could not assign a Cooperative No. ID right now. Please try again in a moment.");
    }

    await logAudit({
      action: "USER_REGISTERED",
      actorEmail: email,
      actorRole: "member",
      targetEmail: email,
      targetName: fullName,
      targetRole: "member",
      details: `New member account created with ID ${coopId}`,
      req,
    });

    return res.status(201).json(account);
  } catch (err) {
    console.error("[Register] Failed to create member account:", err);
    if (err && err.name === "ValidationError") {
      const details = Object.values(err.errors || {}).map((e) => e.message).join(", ");
      return fail(res, 400, details || "Some registration details are invalid.");
    }
    return fail(res, 500, "We could not create your account because of a server problem. Please try again in a moment.");
  }
});

router.post("/verify", async (req, res) => {
  return fail(res, 403, "waiting for verification");
});

// ---------- System Settings & Public Config ----------

router.get(["/config", "/auth/settings", "/settings/public"], async (req, res) => {
  const googleLoginEnabled = await getSystemSetting("googleLoginEnabled", true);
  const facebookLoginEnabled = await getSystemSetting("facebookLoginEnabled", true);
  const recaptchaEnabled = await getSystemSetting("recaptchaEnabled", process.env.RECAPTCHA_ENABLED !== "false");
  const weatherEnabled = await getSystemSetting("weatherEnabled", true);
  const oneSignalEnabled = await getSystemSetting("oneSignalEnabled", true);
  const cloudinaryEnabled = await getSystemSetting("cloudinaryEnabled", true);
  const emailResetEnabled = await getSystemSetting("emailResetEnabled", true);
  const googleCalendarEnabled = await getSystemSetting("googleCalendarEnabled", true);
  const orsEnabled = await getSystemSetting("orsEnabled", true);
  const ocrSpaceEnabled = await getSystemSetting("ocrSpaceEnabled", true);

  const { clientId: googleClientId } = await getEffectiveGoogleKeys();
  const { appId: facebookAppId } = await getEffectiveFacebookKeys();
  const { siteKey: recaptchaSiteKey } = await getEffectiveRecaptchaKeys();
  const { appId: oneSignalAppId } = await getEffectiveOneSignalKeys();

  res.json({
    recaptchaSiteKey,
    recaptchaEnabled: Boolean(recaptchaEnabled),
    googleClientId,
    googleLoginEnabled: Boolean(googleLoginEnabled),
    facebookAppId,
    facebookLoginEnabled: Boolean(facebookLoginEnabled),
    weatherEnabled: Boolean(weatherEnabled),
    supportEmail: (process.env.SUPPORT_EMAIL || "").trim(),
    supportPhone: (process.env.SUPPORT_PHONE || "").trim(),
    oneSignalEnabled: Boolean(oneSignalEnabled),
    cloudinaryEnabled: Boolean(cloudinaryEnabled),
    emailResetEnabled: Boolean(emailResetEnabled),
    googleCalendarEnabled: Boolean(googleCalendarEnabled),
    orsEnabled: Boolean(orsEnabled),
    ocrSpaceEnabled: Boolean(ocrSpaceEnabled),
    oneSignalAppId: oneSignalAppId || "fc811113-559c-40c3-ba59-e703db896839",
  });
});

router.get("/admin/settings", requireAdmin, async (req, res) => {
  try {
    const googleLoginEnabled = await getSystemSetting("googleLoginEnabled", true);
    const facebookLoginEnabled = await getSystemSetting("facebookLoginEnabled", true);
    const recaptchaEnabled = await getSystemSetting("recaptchaEnabled", process.env.RECAPTCHA_ENABLED !== "false");
    const weatherEnabled = await getSystemSetting("weatherEnabled", true);
    const oneSignalEnabled = await getSystemSetting("oneSignalEnabled", true);
    const cloudinaryEnabled = await getSystemSetting("cloudinaryEnabled", true);
    const emailResetEnabled = await getSystemSetting("emailResetEnabled", true);
    const googleCalendarEnabled = await getSystemSetting("googleCalendarEnabled", true);
    const orsEnabled = await getSystemSetting("orsEnabled", true);
    const ocrSpaceEnabled = await getSystemSetting("ocrSpaceEnabled", true);
    res.json({
      googleLoginEnabled: Boolean(googleLoginEnabled),
      facebookLoginEnabled: Boolean(facebookLoginEnabled),
      recaptchaEnabled: Boolean(recaptchaEnabled),
      weatherEnabled: Boolean(weatherEnabled),
      oneSignalEnabled: Boolean(oneSignalEnabled),
      cloudinaryEnabled: Boolean(cloudinaryEnabled),
      emailResetEnabled: Boolean(emailResetEnabled),
      googleCalendarEnabled: Boolean(googleCalendarEnabled),
      orsEnabled: Boolean(orsEnabled),
      ocrSpaceEnabled: Boolean(ocrSpaceEnabled),
    });
  } catch (err) {
    console.error("Error retrieving admin settings:", err);
    fail(res, 500, "Could not load settings.");
  }
});

router.put("/admin/settings", requireAdmin, async (req, res) => {
  try {
    const updatedBy = req.admin?.email || "admin";
    const allowedKeys = [
      "googleLoginEnabled",
      "facebookLoginEnabled",
      "recaptchaEnabled",
      "weatherEnabled",
      "oneSignalEnabled",
      "cloudinaryEnabled",
      "emailResetEnabled",
      "googleCalendarEnabled",
      "orsEnabled",
      "ocrSpaceEnabled",
    ];

    // All toggles in one request commit together (snapshot transaction); audit entries are
    // written only after the commit.
    const changed = await withTransaction(async () => {
      const applied = [];
      for (const key of allowedKeys) {
        if (req.body[key] !== undefined) {
          const val = Boolean(req.body[key]);
          await setSystemSetting(key, val, `Administrator updated ${key}`, updatedBy);
          applied.push([key, val]);
        }
      }
      return applied;
    });

    for (const [key, val] of changed) {
      await logAudit({
        action: "SETTINGS_UPDATED",
        actorEmail: updatedBy,
        actorRole: req.admin?.role || "admin",
        details: `Administrator toggled ${key} to ${val ? "enabled" : "disabled"}`,
        status: "Success",
        req,
      });
    }

    const googleLoginEnabled = await getSystemSetting("googleLoginEnabled", true);
    const facebookLoginEnabled = await getSystemSetting("facebookLoginEnabled", true);
    const recaptchaEnabled = await getSystemSetting("recaptchaEnabled", process.env.RECAPTCHA_ENABLED !== "false");
    const weatherEnabled = await getSystemSetting("weatherEnabled", true);
    const oneSignalEnabled = await getSystemSetting("oneSignalEnabled", true);
    const cloudinaryEnabled = await getSystemSetting("cloudinaryEnabled", true);
    const emailResetEnabled = await getSystemSetting("emailResetEnabled", true);
    const googleCalendarEnabled = await getSystemSetting("googleCalendarEnabled", true);
    const orsEnabled = await getSystemSetting("orsEnabled", true);
    const ocrSpaceEnabled = await getSystemSetting("ocrSpaceEnabled", true);

    res.json({
      ok: true,
      googleLoginEnabled: Boolean(googleLoginEnabled),
      facebookLoginEnabled: Boolean(facebookLoginEnabled),
      recaptchaEnabled: Boolean(recaptchaEnabled),
      weatherEnabled: Boolean(weatherEnabled),
      oneSignalEnabled: Boolean(oneSignalEnabled),
      cloudinaryEnabled: Boolean(cloudinaryEnabled),
      emailResetEnabled: Boolean(emailResetEnabled),
      googleCalendarEnabled: Boolean(googleCalendarEnabled),
      orsEnabled: Boolean(orsEnabled),
      ocrSpaceEnabled: Boolean(ocrSpaceEnabled),
      message: "Integration settings updated successfully.",
    });
  } catch (err) {
    console.error("Error updating admin settings:", err);
    fail(res, 500, "Failed to update settings.");
  }
});

router.post("/admin/settings/google-login", requireAdmin, async (req, res) => {
  try {
    const enabled = Boolean(req.body.enabled);
    const updatedBy = req.admin?.email || "admin";
    await setSystemSetting(
      "googleLoginEnabled",
      enabled,
      "Allow members and staff to authenticate using Google Sign-In",
      updatedBy
    );

    await logAudit({
      action: "SETTINGS_UPDATED",
      actorEmail: updatedBy,
      actorRole: req.admin?.role || "admin",
      details: `Administrator ${enabled ? "enabled" : "disabled"} Log in with Google`,
      status: "Success",
      req,
    });

    res.json({
      ok: true,
      googleLoginEnabled: enabled,
      message: `Log in with Google has been ${enabled ? "enabled" : "disabled"} successfully.`,
    });
  } catch (err) {
    console.error("Error saving Google login setting:", err);
    fail(res, 500, "Failed to update setting.");
  }
});

router.post("/admin/settings/facebook-login", requireAdmin, async (req, res) => {
  try {
    const enabled = Boolean(req.body.enabled);
    const updatedBy = req.admin?.email || "admin";
    await setSystemSetting(
      "facebookLoginEnabled",
      enabled,
      "Allow members and staff to authenticate using Facebook Sign-In",
      updatedBy
    );

    await logAudit({
      action: "SETTINGS_UPDATED",
      actorEmail: updatedBy,
      actorRole: req.admin?.role || "admin",
      details: `Administrator ${enabled ? "enabled" : "disabled"} Log in with Facebook`,
      status: "Success",
      req,
    });

    res.json({
      ok: true,
      facebookLoginEnabled: enabled,
      message: `Log in with Facebook has been ${enabled ? "enabled" : "disabled"} successfully.`,
    });
  } catch (err) {
    console.error("Error saving Facebook login setting:", err);
    fail(res, 500, "Failed to update setting.");
  }
});

router.post("/admin/settings/recaptcha", requireAdmin, async (req, res) => {
  try {
    const enabled = Boolean(req.body.enabled);
    const updatedBy = req.admin?.email || "admin";
    await setSystemSetting(
      "recaptchaEnabled",
      enabled,
      "Require Google reCAPTCHA verification on login and registration",
      updatedBy
    );

    await logAudit({
      action: "SETTINGS_UPDATED",
      actorEmail: updatedBy,
      actorRole: req.admin?.role || "admin",
      details: `Administrator ${enabled ? "enabled" : "disabled"} reCAPTCHA security verification`,
      status: "Success",
      req,
    });

    res.json({
      ok: true,
      recaptchaEnabled: enabled,
      message: `reCAPTCHA verification has been ${enabled ? "enabled" : "disabled"} successfully.`,
    });
  } catch (err) {
    console.error("Error saving reCAPTCHA setting:", err);
    fail(res, 500, "Failed to update setting.");
  }
});

router.post("/admin/settings/weather", requireAdmin, async (req, res) => {
  try {
    const enabled = Boolean(req.body.enabled);
    const updatedBy = req.admin?.email || "admin";
    await setSystemSetting(
      "weatherEnabled",
      enabled,
      "Allow manager calendar to fetch 3-day Kalilangan weather forecast",
      updatedBy
    );

    await logAudit({
      action: "SETTINGS_UPDATED",
      actorEmail: updatedBy,
      actorRole: req.admin?.role || "admin",
      details: `Administrator ${enabled ? "enabled" : "disabled"} Kalilangan Weather Forecast API integration`,
      status: "Success",
      req,
    });

    res.json({
      ok: true,
      weatherEnabled: enabled,
      message: `Weather forecast integration has been ${enabled ? "enabled" : "disabled"} successfully.`,
    });
  } catch (err) {
    console.error("Error saving weather setting:", err);
    fail(res, 500, "Failed to update setting.");
  }
});

router.post("/admin/settings/ors", requireAdmin, async (req, res) => {
  try {
    const enabled = Boolean(req.body.enabled);
    const updatedBy = req.admin?.email || "admin";
    await setSystemSetting(
      "orsEnabled",
      enabled,
      "Allow OpenRouteService farm distance, driving ETA, and dispatch routing",
      updatedBy
    );

    await logAudit({
      action: "SETTINGS_UPDATED",
      actorEmail: updatedBy,
      actorRole: req.admin?.role || "admin",
      details: `Administrator ${enabled ? "enabled" : "disabled"} OpenRouteService Maps & Routing integration`,
      status: "Success",
      req,
    });

    res.json({
      ok: true,
      orsEnabled: enabled,
      message: `OpenRouteService routing integration has been ${enabled ? "enabled" : "disabled"} successfully.`,
    });
  } catch (err) {
    console.error("Error saving ORS setting:", err);
    fail(res, 500, "Failed to update setting.");
  }
});

router.post("/admin/settings/ocr-space", requireAdmin, async (req, res) => {
  try {
    const enabled = Boolean(req.body.enabled);
    const updatedBy = req.admin?.email || "admin";
    await setSystemSetting(
      "ocrSpaceEnabled",
      enabled,
      "Allow automatic GCash receipt text & reference extraction via OCR.space",
      updatedBy
    );

    await logAudit({
      action: "SETTINGS_UPDATED",
      actorEmail: updatedBy,
      actorRole: req.admin?.role || "admin",
      details: `Administrator ${enabled ? "enabled" : "disabled"} OCR.space GCash Receipt Scanner integration`,
      status: "Success",
      req,
    });

    res.json({
      ok: true,
      ocrSpaceEnabled: enabled,
      message: `OCR.space Receipt Scanner has been ${enabled ? "enabled" : "disabled"} successfully.`,
    });
  } catch (err) {
    console.error("Error saving OCR.space setting:", err);
    fail(res, 500, "Failed to update setting.");
  }
});

router.post("/admin/settings/onesignal", requireAdmin, async (req, res) => {
  try {
    const enabled = Boolean(req.body.enabled);
    const updatedBy = req.admin?.email || "admin";
    await setSystemSetting(
      "oneSignalEnabled",
      enabled,
      "Allow web push notifications via OneSignal for booking updates",
      updatedBy
    );

    await logAudit({
      action: "SETTINGS_UPDATED",
      actorEmail: updatedBy,
      actorRole: req.admin?.role || "admin",
      details: `Administrator ${enabled ? "enabled" : "disabled"} OneSignal Web Push service`,
      status: "Success",
      req,
    });

    res.json({
      ok: true,
      oneSignalEnabled: enabled,
      message: `OneSignal Web Push has been ${enabled ? "enabled" : "disabled"} successfully.`,
    });
  } catch (err) {
    console.error("Error saving OneSignal setting:", err);
    fail(res, 500, "Failed to update setting.");
  }
});

router.post("/admin/settings/cloudinary", requireAdmin, async (req, res) => {
  try {
    const enabled = Boolean(req.body.enabled);
    const updatedBy = req.admin?.email || "admin";
    await setSystemSetting(
      "cloudinaryEnabled",
      enabled,
      "Store uploaded profile and machinery photos on Cloudinary cloud storage",
      updatedBy
    );

    await logAudit({
      action: "SETTINGS_UPDATED",
      actorEmail: updatedBy,
      actorRole: req.admin?.role || "admin",
      details: `Administrator ${enabled ? "enabled" : "disabled"} Cloudinary media storage (fallback to local disk when disabled)`,
      status: "Success",
      req,
    });

    res.json({
      ok: true,
      cloudinaryEnabled: enabled,
      message: `Cloudinary media storage has been ${enabled ? "enabled" : "disabled"} successfully.`,
    });
  } catch (err) {
    console.error("Error saving Cloudinary setting:", err);
    fail(res, 500, "Failed to update setting.");
  }
});

router.post("/admin/settings/email-reset", requireAdmin, async (req, res) => {
  try {
    const enabled = Boolean(req.body.enabled);
    const updatedBy = req.admin?.email || "admin";
    await setSystemSetting(
      "emailResetEnabled",
      enabled,
      "Allow members and staff to receive password reset and verification emails",
      updatedBy
    );

    await logAudit({
      action: "SETTINGS_UPDATED",
      actorEmail: updatedBy,
      actorRole: req.admin?.role || "admin",
      details: `Administrator ${enabled ? "enabled" : "disabled"} Gmail SMTP Password Reset email service`,
      status: "Success",
      req,
    });

    res.json({
      ok: true,
      emailResetEnabled: enabled,
      message: `Gmail password reset service has been ${enabled ? "enabled" : "disabled"} successfully.`,
    });
  } catch (err) {
    console.error("Error saving email reset setting:", err);
    fail(res, 500, "Failed to update setting.");
  }
});

router.post("/admin/settings/google-calendar", requireAdmin, async (req, res) => {
  try {
    const enabled = Boolean(req.body.enabled);
    const updatedBy = req.admin?.email || "admin";
    await setSystemSetting(
      "googleCalendarEnabled",
      enabled,
      "Allow managers to connect and sync bookings to Google Calendar",
      updatedBy
    );

    await logAudit({
      action: "SETTINGS_UPDATED",
      actorEmail: updatedBy,
      actorRole: req.admin?.role || "admin",
      details: `Administrator ${enabled ? "enabled" : "disabled"} Google Calendar integration`,
      status: "Success",
      req,
    });

    res.json({
      ok: true,
      googleCalendarEnabled: enabled,
      message: `Google Calendar integration has been ${enabled ? "enabled" : "disabled"} successfully.`,
    });
  } catch (err) {
    console.error("Error saving Google Calendar setting:", err);
    fail(res, 500, "Failed to update setting.");
  }
});

// Custom integration credentials are managed by routes/integrationRoutes.js (Test & Save).

// ---------- Core Login & Password Recovery ----------

// Server-side reCAPTCHA gate for password sign-in. When reCAPTCHA is enabled, a request without a
// real token is rejected regardless of what the client does. The development shortcut tokens
// ("test"/"bypass") are only honoured when explicitly opted in via RECAPTCHA_ALLOW_TEST_TOKENS=true,
// so a browser cannot skip verification simply by sending a magic string.
const RECAPTCHA_TEST_TOKENS = new Set(["test", "bypass"]);
async function verifyLoginRecaptcha(rawToken) {
  const token = typeof rawToken === "string" ? rawToken.trim() : "";
  if (process.env.RECAPTCHA_ENABLED === "false") return { ok: true };
  const enabled = await getSystemSetting("recaptchaEnabled", true);
  if (enabled === false) return { ok: true };
  if (!token) {
    return { ok: false, error: "Please complete the 'I'm not a robot' reCAPTCHA verification before signing in." };
  }
  if (RECAPTCHA_TEST_TOKENS.has(token)) {
    const allowTest = process.env.NODE_ENV !== "production" && process.env.RECAPTCHA_ALLOW_TEST_TOKENS === "true";
    if (!allowTest) {
      return { ok: false, error: "reCAPTCHA verification failed. Please check the 'I'm not a robot' box." };
    }
    return { ok: true };
  }
  const isHuman = await verifyRecaptcha(token);
  return isHuman
    ? { ok: true }
    : { ok: false, error: "reCAPTCHA verification failed or expired. Please check the 'I'm not a robot' box again." };
}

router.post("/login", async (req, res) => {
  const captcha = await verifyLoginRecaptcha(req.body.recaptchaToken);
  if (!captcha.ok) return fail(res, 400, captcha.error);

  const identifier = clean(req.body.email || req.body.identifier);
  const password = String(req.body.password ?? "");
  const account = await Account.findOne({
    $or: [
      { email: cleanEmail(identifier) },
      { username: identifier.toLowerCase() },
      { cooperativeId: identifier },
      { cooperativeId: identifier.toUpperCase() },
      { cooperativeId: { $regex: new RegExp(`^${identifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") } },
    ],
  });

  if (!account) {
    await logAudit({
      action: "LOGIN_FAILED",
      actorEmail: identifier,
      actorRole: "guest",
      details: "Sign-in rejected: account not found in database",
      status: "Failed",
      req,
    });
    return fail(res, 401, "No account was found for this Member ID or email.");
  }

  const email = account.email;

  // 1. Check if account is temporarily locked due to brute force login attempts
  if (account.lockoutUntil && account.lockoutUntil > new Date()) {
    const remainingMinutes = Math.ceil((account.lockoutUntil.getTime() - Date.now()) / 60000);
    return fail(
      res,
      429,
      `Too many failed login attempts. Your account has been temporarily locked for ${remainingMinutes} more minute${remainingMinutes > 1 ? "s" : ""} for security. A security alert was sent to ${email}.`
    );
  }

  if (!account.emailVerified || account.verificationStatus === "pending") {
    const isDeclined = account.verificationStatus === "declined";
    await logAudit({
      action: "LOGIN_FAILED",
      actorEmail: email,
      actorRole: account.role,
      details: isDeclined
        ? "Sign-in rejected: account registration was declined by administrator"
        : "Sign-in rejected: waiting for verification",
      status: "Denied",
      req,
    });
    return fail(
      res,
      403,
      isDeclined
        ? "Your account registration was declined by the cooperative administrator. Please contact the KIMPC office for assistance."
        : "waiting for verification"
    );
  }

  if (account.isSuspended) {
    await logAudit({
      action: "LOGIN_FAILED",
      actorEmail: email,
      actorRole: account.role,
      targetEmail: email,
      targetName: account.fullName,
      details: `Sign-in rejected: account has been deactivated (${account.suspensionReason || "Administrative deactivation"})`,
      status: "Denied",
      req,
    });
    return fail(
      res,
      403,
      `This account has been deactivated by the administrator.${account.suspensionReason ? ` Reason: ${account.suspensionReason}` : " Please contact the administrator."}`
    );
  }

  if (account.isArchived) {
    await logAudit({
      action: "LOGIN_FAILED",
      actorEmail: email,
      actorRole: account.role,
      targetEmail: email,
      targetName: account.fullName,
      details: "Sign-in rejected: account is in archive folder",
      status: "Denied",
      req,
    });
    return fail(res, 403, "This account is currently archived and inactive. Please contact the administrator.");
  }

  const passwordValid = await bcrypt.compare(password, account.passwordHash);
  if (!passwordValid) {
    const MAX_LOGIN_ATTEMPTS = 5;
    const LOCKOUT_MINUTES = 15;
    const nextAttempts = (account.failedLoginAttempts || 0) + 1;
    account.failedLoginAttempts = nextAttempts;

    if (nextAttempts >= MAX_LOGIN_ATTEMPTS) {
      account.lockoutUntil = new Date(Date.now() + LOCKOUT_MINUTES * 60 * 1000);
      account.failedLoginAttempts = 0; // reset counter once locked
      await account.save();

      const ipAddress = req.ip || req.headers["x-forwarded-for"] || req.connection?.remoteAddress || "";
      const userAgent = req.headers["user-agent"] || "";
      const clientUrl = process.env.APP_BASE_URL || "http://localhost:5173";
      const resetPasswordUrl = `${clientUrl}/forgot-password`;

      await logAudit({
        action: "ACCOUNT_LOCKED",
        actorEmail: email,
        actorRole: account.role,
        targetEmail: email,
        targetName: account.fullName,
        details: `Account temporarily locked for ${LOCKOUT_MINUTES} minutes after ${MAX_LOGIN_ATTEMPTS} consecutive failed sign-in attempts. Security notification email dispatched.`,
        status: "Locked",
        req,
      });

      // Dispatch security alert email to account owner (member, manager, or admin)
      try {
        await sendAccountLockoutSecurityEmail({
          toEmail: email,
          fullName: account.fullName,
          role: account.role,
          attempts: MAX_LOGIN_ATTEMPTS,
          lockoutMinutes: LOCKOUT_MINUTES,
          ipAddress,
          userAgent,
          resetPasswordUrl,
        });
      } catch (mailErr) {
        console.error("[Login Security] Failed to dispatch account lockout email:", mailErr);
      }

      return fail(
        res,
        429,
        `Too many failed login attempts. Your account has been temporarily locked for ${LOCKOUT_MINUTES} minutes for security. A security alert email has been sent to your registered email address.`
      );
    }

    await account.save();
    const attemptsLeft = MAX_LOGIN_ATTEMPTS - nextAttempts;

    await logAudit({
      action: "LOGIN_FAILED",
      actorEmail: email,
      actorRole: account.role,
      details: `Sign-in rejected: invalid password entered (${nextAttempts}/${MAX_LOGIN_ATTEMPTS} attempts)`,
      status: "Failed",
      req,
    });
    return fail(
      res,
      401,
      `The email or password is incorrect. (${attemptsLeft} attempt${attemptsLeft > 1 ? "s" : ""} remaining before temporary lock)`
    );
  }

  // Password correct: reset failed login attempts & clear any lockout
  if (account.failedLoginAttempts || account.lockoutUntil) {
    account.failedLoginAttempts = 0;
    account.lockoutUntil = null;
    await account.save();
  }

  await logAudit({
    action: "USER_LOGIN",
    actorEmail: email,
    actorRole: account.role,
    targetEmail: email,
    targetName: account.fullName,
    details: `User signed in successfully to ${account.role} portal`,
    req,
  });

  const rememberMe = Boolean(req.body.rememberMe);
  const responseData = account.toJSON ? account.toJSON() : (account.toObject ? account.toObject() : account);
  responseData.role = Account.effectiveRole(account);
  responseData.token = generateUserToken(account, {}, { expiresIn: rememberMe ? "30d" : "8h" });
  responseData.rememberMe = rememberMe;
  res.json(responseData);
});


// ---------- Email-Based Password Reset Recovery ----------

// In-memory rate limiting map (IP: max 5 requests / 15m; Email: max 3 requests / 15m)
const resetRateLimits = new Map();
function checkResetRateLimit(key, maxLimit, windowMs = 15 * 60 * 1000) {
  const now = Date.now();
  const record = resetRateLimits.get(key) || { count: 0, resetAt: now + windowMs };
  if (now > record.resetAt) {
    record.count = 0;
    record.resetAt = now + windowMs;
  }
  record.count += 1;
  resetRateLimits.set(key, record);
  return record.count <= maxLimit;
}

// Periodically clean up expired rate limit entries
setInterval(() => {
  const now = Date.now();
  for (const [key, record] of resetRateLimits.entries()) {
    if (now > record.resetAt) resetRateLimits.delete(key);
  }
}, 10 * 60 * 1000).unref();

const FORGOT_GENERIC_MESSAGE =
  "If an account exists for that Cooperative No. ID or email, password reset instructions have been sent to its registered email address.";

/**
 * POST /api/auth/forgot-password & /api/forgot-password
 * Initiates email-based password reset. Generates random token, stores SHA-256 hash, and emails reset link.
 */
router.post(
  ["/auth/forgot-password", "/forgot-password", "/auth/forgot-password-request"],
  async (req, res) => {
  const startTime = Date.now();
  const MIN_DELAY_MS = 380; // Mitigate timing-based email enumeration

  try {
    const rawIdentifier = clean(req.body.email || req.body.identifier);

    if (!rawIdentifier) {
      return fail(res, 400, "Please enter your Cooperative No. ID or registered email.");
    }

    const emailResetEnabled = await getSystemSetting("emailResetEnabled", true);
    if (emailResetEnabled === false) {
      return fail(res, 403, "Password reset email delivery is currently disabled by administrator. Please contact your cooperative manager.");
    }

    // Rate limiting checks by IP and Identifier
    const clientIp = (req.ip || req.headers["x-forwarded-for"] || "127.0.0.1")
      .split(",")[0]
      .trim();

    const ipAllowed = checkResetRateLimit(`ip:${clientIp}`, 8, 15 * 60 * 1000);
    const idAllowed = checkResetRateLimit(`id:${rawIdentifier.toLowerCase()}`, 5, 15 * 60 * 1000);

    if (!ipAllowed || !idAllowed) {
      return fail(res, 429, "Too many password reset requests. Please try again in 15 minutes.");
    }

    const emailCandidate = cleanEmail(rawIdentifier);
    const coopUpper = rawIdentifier.toUpperCase();

    // Locate account matching either email OR Cooperative No. ID (case-insensitive)
    const account = await Account.findOne({
      $or: [
        { email: emailCandidate },
        { username: rawIdentifier.toLowerCase() },
        { cooperativeId: rawIdentifier },
        { cooperativeId: coopUpper },
        { cooperativeId: { $regex: new RegExp(`^${rawIdentifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") } },
      ],
    });

    // Enforce account eligibility rules
    const isEligible =
      account &&
      !account.isSuspended &&
      !account.isArchived &&
      account.emailVerified !== false &&
      account.verificationStatus !== "declined";

    if (isEligible) {
      // Generate unguessable 256-bit cryptographically secure token
      const rawToken = crypto.randomBytes(32).toString("hex");
      const hashedToken = crypto.createHash("sha256").update(rawToken).digest("hex");

      const expiryMinutes = Math.max(1, Number(process.env.PASSWORD_RESET_EXPIRY_MINUTES) || 5);
      const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000);

      // Store SHA-256 hash and expiry, replacing any previous token
      account.resetPasswordToken = hashedToken;
      account.resetPasswordExpires = expiresAt;
      account.forgotPasswordRequested = true;
      await account.save();

      // Build trusted reset link from server configuration only (Origin/Host headers are attacker-controlled)
      const appBaseUrl = String(process.env.APP_BASE_URL || "http://localhost:5173").trim().replace(/\/+$/, "");

      const resetLink = `${appBaseUrl}/reset-password?token=${rawToken}`;

      console.log(`\n============================================================`);
      console.log(`🔑 [PASSWORD RESET LINK GENERATED]`);
      console.log(`   Account: ${account.fullName}`);
      console.log(`   Cooperative ID: ${account.cooperativeId || 'N/A'}`);
      console.log(`   Registered Email: ${account.email}`);
      if (process.env.LOG_RESET_LINKS === "true") console.log(`   Reset URL: ${resetLink}`);
      console.log(`============================================================\n`);

      // Dispatch email through configured service (Resend or SMTP)
      await sendPasswordResetEmail({
        toEmail: account.email,
        resetLink,
        fullName: account.fullName,
        expiryMinutes,
      });

      await logAudit({
        action: "PASSWORD_RESET_REQUESTED",
        actorEmail: account.email,
        actorRole: account.role,
        targetEmail: account.email,
        targetName: account.fullName,
        details: `Password reset link dispatched via email (valid for ${expiryMinutes} minutes).`,
        status: "Success",
        req,
      });
    } else {
      // Audit log attempt for non-existent / ineligible identifier without leaking to client
      await logAudit({
        action: "PASSWORD_RESET_REQUESTED",
        actorEmail: rawIdentifier,
        actorRole: "guest",
        targetEmail: rawIdentifier,
        details: "Password reset requested for unknown or ineligible account (generic response returned).",
        status: "Success",
        req,
      });
    }

    // Constant-time artificial delay to prevent latency-based enumeration
    const elapsed = Date.now() - startTime;
    if (elapsed < MIN_DELAY_MS) {
      await new Promise((resolve) => setTimeout(resolve, MIN_DELAY_MS - elapsed));
    }

    // Always return generic success message
    return res.json({
      ok: true,
      message: FORGOT_GENERIC_MESSAGE,
    });
  } catch (error) {
    console.error("Forgot password error:", error);
    const elapsed = Date.now() - startTime;
    if (elapsed < MIN_DELAY_MS) {
      await new Promise((resolve) => setTimeout(resolve, MIN_DELAY_MS - elapsed));
    }
    return fail(res, 500, "We couldn't process your password reset request because of a server problem. Please try again in a few minutes.");
  }
});

/**
 * GET /api/auth/verify-reset-token & /api/verify-reset-token
 * Validates reset token status before showing input form.
 */
router.get(["/auth/verify-reset-token", "/verify-reset-token"], async (req, res) => {
  const rawToken = String(req.query.token || "").trim();
  if (!rawToken) {
    return fail(res, 400, "Password reset token is missing.");
  }

  const hashedToken = crypto.createHash("sha256").update(rawToken).digest("hex");
  const account = await Account.findOne({
    resetPasswordToken: hashedToken,
    resetPasswordExpires: { $gt: new Date() },
    isArchived: { $ne: true },
    isSuspended: { $ne: true },
  }).select("_id email fullName role");

  if (!account) {
    return fail(res, 400, "This password reset link is invalid, expired, or has already been used.");
  }

  return res.json({
    ok: true,
    valid: true,
    email: account.email,
    fullName: account.fullName,
  });
});

/**
 * POST /api/auth/reset-password & /api/reset-password
 * Verifies token, validates password policy, updates password atomically, invalidates sessions, and sends notification.
 */
router.post(["/auth/reset-password", "/reset-password"], async (req, res) => {
  try {
    const rawToken = String(req.body.token || "").trim();
    const newPassword = String(req.body.newPassword || "").trim();
    const confirmPassword = String(req.body.confirmPassword || "").trim();

    if (!rawToken) {
      return fail(res, 400, "Password reset token is required.");
    }

    if (!newPassword || !confirmPassword) {
      return fail(res, 400, "New password and password confirmation are required.");
    }

    if (newPassword !== confirmPassword) {
      return fail(res, 400, "Confirmation password does not match.");
    }

    // Enforce existing password policy: at least 6 characters
    if (newPassword.length < 6) {
      return fail(res, 400, "Password must be at least 6 characters.");
    }

    const hashedToken = crypto.createHash("sha256").update(rawToken).digest("hex");
    const newPasswordHash = await bcrypt.hash(newPassword, 10);

    // Atomically find account with valid token, update password, unset token & expiry, and bump tokenVersion.
    // Using atomic findOneAndUpdate prevents race conditions and simultaneous reuse of the same token.
    const updatedAccount = await Account.findOneAndUpdate(
      {
        resetPasswordToken: hashedToken,
        resetPasswordExpires: { $gt: new Date() },
        isArchived: { $ne: true },
        isSuspended: { $ne: true },
      },
      {
        $set: {
          passwordHash: newPasswordHash,
          mustChangePassword: false,
          forgotPasswordRequested: false,
          oneTimePasswordSetAt: null,
        },
        $unset: {
          resetPasswordToken: 1,
          resetPasswordExpires: 1,
        },
        $inc: {
          tokenVersion: 1, // Invalidates all existing active JWTs and sessions across devices
        },
      },
      { new: true }
    );

    if (!updatedAccount) {
      // Check if token exists in DB but expired or already consumed
      const existingTokenAcc = await Account.findOne({ resetPasswordToken: hashedToken });
      if (existingTokenAcc) {
        return fail(res, 400, "This password reset link has expired or has already been used. Please request a new one.");
      }
      return fail(res, 400, "This password reset link is invalid or has expired. Please request a new link.");
    }

    // Dispatch confirmation email
    sendPasswordChangedNotificationEmail({
      toEmail: updatedAccount.email,
      fullName: updatedAccount.fullName,
    }).catch((err) => console.error("Could not send password change confirmation email:", err));

    // Audit log without passwords or tokens
    await logAudit({
      action: "PASSWORD_RESET_SUCCESS",
      actorEmail: updatedAccount.email,
      actorRole: updatedAccount.role,
      targetEmail: updatedAccount.email,
      targetName: updatedAccount.fullName,
      details: "Password was reset successfully via email verification token. Active sessions invalidated.",
      status: "Success",
      req,
    });

    return res.json({
      ok: true,
      message: "Your password has been successfully reset! You can now log in with your new password.",
    });
  } catch (error) {
    console.error("Reset password error:", error);
    return fail(res, 500, "Could not reset password. Please try again later.");
  }
});



// ---------- Social Authentication (Google & Facebook) ----------

async function verifyGoogleIdentity({ credential, accessToken }) {
  // Active client ID, plus the previous one briefly after a switch so in-flight sign-ins finish.
  const acceptedClientIds = await getAcceptedGoogleClientIds();
  if (!acceptedClientIds.length) return null;

  if (typeof credential === "string" && credential) {
    try {
      const { google } = require("googleapis");
      const ticket = await new google.auth.OAuth2(acceptedClientIds[0]).verifyIdToken({ idToken: credential, audience: acceptedClientIds });
      const p = ticket.getPayload() || {};
      if (!p.email || p.email_verified === false) return null;
      return { email: cleanEmail(p.email), fullName: clean(p.name || p.given_name || "Google Member") };
    } catch (err) {
      console.warn("Google ID token verification failed:", err.message);
      return null;
    }
  }

  if (typeof accessToken === "string" && accessToken) {
    try {
      const infoRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`);
      if (!infoRes.ok) return null;
      const info = await infoRes.json();
      // The token must have been issued to OUR client, for a verified email.
      if (!acceptedClientIds.includes(info.aud) && !acceptedClientIds.includes(info.azp)) return null;
      if (!info.email || String(info.email_verified) !== "true") return null;
      let fullName = "Google Member";
      try {
        const profileRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (profileRes.ok) {
          const profile = await profileRes.json();
          fullName = clean(profile.name || profile.given_name || fullName);
        }
      } catch {
        // name is optional
      }
      return { email: cleanEmail(info.email), fullName };
    } catch (err) {
      console.warn("Google access token verification failed:", err.message);
      return null;
    }
  }
  return null;
}

router.post("/auth/google", async (req, res) => {
  try {
    // Never trust a client-supplied email: identity must come from a token Google signed for us.
    const verified = await verifyGoogleIdentity({ credential: req.body.credential, accessToken: req.body.accessToken });
    if (!verified) {
      return fail(res, 401, "Could not verify your Google sign-in. Please try again.");
    }
    const email = verified.email;
    const fullName = verified.fullName;

    const googleLoginEnabled = await getSystemSetting("googleLoginEnabled", true);
    if (!googleLoginEnabled) {
      await logAudit({
        action: "LOGIN_FAILED",
        actorEmail: email || "unknown@google.com",
        actorRole: "guest",
        details: "Google Sign-In rejected: Log in with Google has been disabled by the system administrator.",
        status: "Denied",
        req,
      });
      return fail(res, 403, "Log in with Google is currently disabled by the system administrator.");
    }

    if (!email) {
      return fail(res, 400, "Google account email is required.");
    }

    let account = await Account.findOne({ email });

    if (account) {
      if (account.isSuspended) {
        await logAudit({
          action: "LOGIN_FAILED",
          actorEmail: email,
          actorRole: account.role,
          targetEmail: email,
          targetName: account.fullName,
          details: `Google sign-in rejected: account has been suspended (${account.suspensionReason || "Administrative restriction"})`,
          status: "Denied",
          req,
        });
        return fail(
          res,
          403,
          `This account has been suspended by the administrator.${account.suspensionReason ? ` Reason: ${account.suspensionReason}` : " Please contact the administrator."}`
        );
      }

      if (account.isArchived) {
        await logAudit({
          action: "LOGIN_FAILED",
          actorEmail: email,
          actorRole: account.role,
          targetEmail: email,
          targetName: account.fullName,
          details: "Google sign-in rejected: account is currently in the archive folder",
          status: "Denied",
          req,
        });
        return fail(res, 403, "This account is currently archived. Please contact the administrator.");
      }

      if (!account.emailVerified || account.verificationStatus === "pending") {
        const isDeclined = account.verificationStatus === "declined";
        return fail(
          res,
          403,
          isDeclined
            ? "Your account registration was declined by the cooperative administrator."
            : "waiting for verification"
        );
      }
    } else {
      const cooperativeId = await nextCooperativeId();
      const randomPassword = crypto.randomBytes(16).toString("hex");
      account = await Account.create({
        fullName: fullName || "Google Member",
        email,
        passwordHash: await bcrypt.hash(randomPassword, 10),
        role: "member",
        cooperativeId,
        emailVerified: false,
        verificationStatus: "pending",
      });

      await logAudit({
        action: "ACCOUNT_CREATED",
        actorEmail: email,
        actorRole: "member",
        targetEmail: email,
        targetName: account.fullName,
        targetRole: "member",
        details: `New member registered via Google sign-in (assigned ID: ${cooperativeId}), waiting for admin verification`,
        req,
      });

      return fail(res, 403, "waiting for verification");
    }

    await logAudit({
      action: "USER_LOGIN",
      actorEmail: email,
      actorRole: account.role,
      targetEmail: email,
      targetName: account.fullName,
      details: `User signed in successfully with Google to ${account.role} portal`,
      req,
    });

    const responseData = account.toJSON ? account.toJSON() : (account.toObject ? account.toObject() : account);
    responseData.role = Account.effectiveRole(account);
    responseData.token = generateUserToken(account);
    res.json(responseData);
  } catch (error) {
    console.error("Google authentication error:", error);
    res.status(500).json({ error: "Google authentication failed. Please try again." });
  }
});

router.post("/auth/facebook", async (req, res) => {
  try {
    const facebookLoginEnabled = await getSystemSetting("facebookLoginEnabled", true);
    if (!facebookLoginEnabled) {
      await logAudit({
        action: "LOGIN_FAILED",
        actorEmail: "facebook-user",
        actorRole: "guest",
        details: "Facebook Sign-In rejected: Log in with Facebook has been disabled by the system administrator.",
        status: "Denied",
        req,
      });
      return fail(res, 403, "Log in with Facebook is currently disabled by the system administrator.");
    }

    const accessToken = typeof req.body.accessToken === "string" ? req.body.accessToken : "";
    if (!accessToken) {
      return fail(res, 401, "Facebook access token is required.");
    }

    let email = "";
    let fullName = "";
    let fbId = "";
    try {
      // 1. Confirm the token is valid and was issued to OUR app (prevents token substitution).
      //    The previous app is accepted briefly after a switch so in-flight sign-ins finish.
      let debugData = null;
      for (const { appId, appSecret } of await getAcceptedFacebookApps()) {
        const debugUrl = `https://graph.facebook.com/debug_token?input_token=${encodeURIComponent(accessToken)}&access_token=${encodeURIComponent(`${appId}|${appSecret}`)}`;
        const debugRes = await fetch(debugUrl);
        const data = debugRes.ok ? (await debugRes.json()).data : null;
        if (data?.is_valid && String(data.app_id) === String(appId)) {
          debugData = data;
          break;
        }
      }
      if (!debugData) {
        return fail(res, 401, "Could not verify your Facebook sign-in. Please try again.");
      }
      // 2. Identity comes only from the Graph API.
      const fbResponse = await fetch(`https://graph.facebook.com/me?fields=id,name,email&access_token=${encodeURIComponent(accessToken)}`);
      if (!fbResponse.ok) {
        return fail(res, 401, "Could not verify your Facebook sign-in. Please try again.");
      }
      const fbData = await fbResponse.json();
      fbId = clean(fbData.id);
      fullName = clean(fbData.name);
      email = cleanEmail(fbData.email);
      if (!fbId || String(debugData.user_id) !== fbId) {
        return fail(res, 401, "Could not verify your Facebook sign-in. Please try again.");
      }
    } catch (err) {
      console.warn("Could not reach Facebook Graph API:", err.message);
      return fail(res, 502, "Facebook verification is temporarily unavailable. Please try again.");
    }

    if (!email && fbId) {
      email = `fb_${fbId}@facebook.member.minders`;
    }

    if (!email) {
      return fail(res, 400, "Facebook account email or user ID is required.");
    }

    let account = await Account.findOne({
      $or: [{ email }, ...(fbId ? [{ email: `fb_${fbId}@facebook.member.minders` }] : [])],
    });

    if (account) {
      if (account.isSuspended) {
        await logAudit({
          action: "LOGIN_FAILED",
          actorEmail: email,
          actorRole: account.role,
          targetEmail: email,
          targetName: account.fullName,
          details: `Facebook sign-in rejected: account has been suspended (${account.suspensionReason || "Administrative restriction"})`,
          status: "Denied",
          req,
        });
        return fail(
          res,
          403,
          `This account has been suspended by the administrator.${account.suspensionReason ? ` Reason: ${account.suspensionReason}` : " Please contact the administrator."}`
        );
      }

      if (account.isArchived) {
        await logAudit({
          action: "LOGIN_FAILED",
          actorEmail: email,
          actorRole: account.role,
          targetEmail: email,
          targetName: account.fullName,
          details: "Facebook sign-in rejected: account is currently in the archive folder",
          status: "Denied",
          req,
        });
        return fail(res, 403, "This account is currently archived. Please contact the administrator.");
      }

      if (!account.emailVerified || account.verificationStatus === "pending") {
        const isDeclined = account.verificationStatus === "declined";
        return fail(
          res,
          403,
          isDeclined
            ? "Your account registration was declined by the cooperative administrator."
            : "waiting for verification"
        );
      }
    } else {
      const cooperativeId = await nextCooperativeId();
      const randomPassword = crypto.randomBytes(16).toString("hex");
      account = await Account.create({
        fullName: fullName || "Facebook Member",
        email,
        passwordHash: await bcrypt.hash(randomPassword, 10),
        role: "member",
        cooperativeId,
        emailVerified: false,
        verificationStatus: "pending",
      });

      await logAudit({
        action: "ACCOUNT_CREATED",
        actorEmail: email,
        actorRole: "member",
        targetEmail: email,
        targetName: account.fullName,
        targetRole: "member",
        details: `New member registered via Facebook sign-in (assigned ID: ${cooperativeId}), waiting for admin verification`,
        req,
      });

      return fail(res, 403, "waiting for verification");
    }

    await logAudit({
      action: "USER_LOGIN",
      actorEmail: email,
      actorRole: account.role,
      targetEmail: email,
      targetName: account.fullName,
      details: `User signed in successfully with Facebook to ${account.role} portal`,
      req,
    });

    const responseData = account.toJSON ? account.toJSON() : (account.toObject ? account.toObject() : account);
    responseData.role = Account.effectiveRole(account);
    responseData.token = generateUserToken(account);
    res.json(responseData);
  } catch (error) {
    console.error("Facebook authentication error:", error);
    res.status(500).json({ error: "Facebook authentication failed. Please try again." });
  }
});

// ---------- Authenticated User Profile & Password Management (Admin, Manager, Member) ----------

// Get current authenticated user's profile information
router.get("/auth/me", authenticate, async (req, res) => {
  try {
    const account = await Account.findById(req.user._id);
    if (!account) return fail(res, 404, "Account not found.");
    res.json(account.toJSON());
  } catch (error) {
    console.error("Fetch current profile error:", error);
    res.status(500).json({ error: "Failed to fetch profile information." });
  }
});

// Authenticated user changes their own password
router.post("/auth/change-password", authenticate, async (req, res) => {
  try {
    const currentPassword = String(req.body.currentPassword || "").trim();
    const newPassword = String(req.body.newPassword || "").trim();
    const confirmPassword = String(req.body.confirmPassword || "").trim();

    if (!currentPassword || !newPassword) {
      return fail(res, 400, "Current and new passwords are required.");
    }
    if (newPassword.length < 6) {
      return fail(res, 400, "New password must be at least 6 characters.");
    }
    if (confirmPassword && newPassword !== confirmPassword) {
      return fail(res, 400, "New passwords do not match.");
    }

    const account = await Account.findById(req.user._id).select("+passwordHash");
    if (!account) return fail(res, 404, "Account not found.");

    const match = await bcrypt.compare(currentPassword, account.passwordHash);
    if (!match) {
      return fail(res, 400, "Current password is incorrect.");
    }

    account.passwordHash = await bcrypt.hash(newPassword, 10);
    account.mustChangePassword = false;
    await account.save();

    await logAudit({
      action: "PASSWORD_CHANGED",
      actorEmail: account.email,
      actorRole: account.role,
      targetEmail: account.email,
      targetName: account.fullName,
      details: `${account.role} ${account.fullName} updated their account password`,
      req,
    });

    return res.json({ ok: true, message: "Password updated successfully." });
  } catch (error) {
    console.error("Change password error:", error);
    return res.status(500).json({ error: "Failed to update password." });
  }
});

// Authenticated user updates their own profile details
router.patch("/auth/profile", authenticate, async (req, res) => {
  try {
    const account = await Account.findById(req.user._id);
    if (!account) return fail(res, 404, "Account not found.");

    if (req.body.fullName) account.fullName = clean(req.body.fullName);
    if (req.body.phone !== undefined) {
      const phoneCheck = require("../utils/phone").validatePhone(req.body.phone);
      if (!phoneCheck.ok) return fail(res, 400, phoneCheck.error);
      account.phone = phoneCheck.value;
    }
    if (req.body.address !== undefined) account.address = clean(req.body.address);
    if (req.body.city !== undefined) account.city = clean(req.body.city);

    await account.save();

    await logAudit({
      action: "PROFILE_UPDATED",
      actorEmail: account.email,
      actorRole: account.role,
      targetEmail: account.email,
      targetName: account.fullName,
      details: `${account.role} ${account.fullName} updated personal profile details`,
      req,
    });

    const responseData = account.toJSON ? account.toJSON() : account;
    delete responseData.passwordHash;
    delete responseData.adminPinHash;
    return res.json({ ok: true, user: responseData });
  } catch (error) {
    console.error("Update profile error:", error);
    return res.status(500).json({ error: "Failed to update profile." });
  }
});

module.exports = router;
