const express = require("express");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const Account = require("../models/Account");
const SystemSetting = require("../models/SystemSetting");
const authenticate = require("../middleware/authenticate");
const { logAudit } = require("../services/auditLogger");
const { sendAccountActivation, activateAccountEmail } = require("../services/accountActivation");
const { withTransaction } = require("../utils/transaction");
const {
  sendPasswordResetEmail,
  sendPasswordChangedNotificationEmail,
  sendAccountLockoutSecurityEmail,
} = require("../services/mailer");
const {
  getEffectiveGoogleKeys,
  getAcceptedGoogleClientIds,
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
const paymentConfig = require("../services/paymentSettings");

router.get("/admin/payment-settings", requireAdmin, async (_req, res) => {
  res.json(await paymentConfig.getPaymentSettings());
});

router.put("/admin/payment-settings", requireAdmin, async (req, res) => {
  const values = paymentConfig.validatePaymentSettings(req.body);
  if (!values) return fail(res, 400, "Check payment values, percentages, and receipt prefix.");
  const prior = await paymentConfig.getPaymentSettings();
  const changed = Object.keys(values).filter((key) => values[key] !== prior[key]);
  if (changed.length) {
    await setSystemSetting(paymentConfig.key, values, "Rental payment settings", req.admin.email);
    await logAudit({ action: "SETTINGS_UPDATED", module: "Financial Policies",
      actorEmail: req.admin.email, actorRole: req.admin.role, affectedRecord: "Payment Settings",
      details: { changed }, req });
  }
  res.json(values);
});
const { sections: portalSections, settingKey, validateSection, readPublicPortalSettings, readSystemLogo, isImageData } = require("../services/publicPortalSettings");

router.get("/public/portal-content", async (_req, res) => {
  const content = await readPublicPortalSettings();
  delete content.branding.loginLogo;
  delete content.branding.favicon;
  res.json(content);
});

router.get("/public/system-logo", async (_req, res) => {
  res.set("Cache-Control", "no-cache");
  const logo = await readSystemLogo().catch(() => "");
  if (!logo) return res.redirect("/images/kimpc%20logo.png");
  if (!isImageData(logo)) return res.redirect(logo);
  const [header, payload] = logo.split(",");
  res.type(header.slice(5, -7)).set("X-Content-Type-Options", "nosniff").send(Buffer.from(payload, "base64"));
});

router.get("/admin/system-settings/content", requireAdmin, async (_req, res) => {
  res.json({ sections: portalSections, values: await readPublicPortalSettings() });
});

router.put("/admin/system-settings/content", requireAdmin, async (req, res) => {
  const values = Object.fromEntries(Object.keys(portalSections).map((section) => [
    section, validateSection(section, req.body?.[section]),
  ]));
  if (Object.values(values).includes(null)) return fail(res, 400, "Check the required text, contact details, and images.");
  await withTransaction(async () => {
    for (const [section, value] of Object.entries(values)) {
      await setSystemSetting(settingKey(section), value, "Public portal content", req.admin.email);
    }
  });
  await logAudit({
    action: "SETTINGS_UPDATED", module: "System", actorEmail: req.admin.email, actorRole: req.admin.role,
    details: "Updated Organization & Website settings.", req,
  });
  res.json({ values });
});

router.put("/admin/system-settings/content/:section", requireAdmin, async (req, res) => {
  const { section } = req.params;
  const value = validateSection(section, req.body, { allowMissing: true });
  if (!value) return fail(res, 400, "Check the field lengths, contact details, and image URLs.");
  await SystemSetting.updateOne({ key: settingKey(section) }, {
    $set: {
      ...Object.fromEntries(Object.entries(value).map(([key, item]) => ["value." + key, item])),
      description: "Public portal content", updatedBy: req.admin.email,
    },
  }, { upsert: true });
  await logAudit({
    action: "SETTINGS_UPDATED",
    module: "System",
    actorEmail: req.admin.email,
    actorRole: req.admin.role,
    details: `Updated public portal settings for ${section}.`,
    req,
  });
  res.json({ value });
});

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

    const activationEmailSent = await sendAccountActivation(account);
    return res.status(201).json({ ...account.toJSON(), activationEmailSent });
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

router.post("/auth/activate-account", async (req, res, next) => {
  try {
    const account = await activateAccountEmail(req.body?.token);
    if (!account) return fail(res, 400, "This activation link is invalid, expired, or already used. Request a new one if needed.");
    const active = account.verificationStatus === "verified";
    await logAudit({
      action: "ACCOUNT_EMAIL_ACTIVATED",
      actorEmail: account.email,
      actorRole: account.role,
      targetEmail: account.email,
      targetName: account.fullName,
      targetRole: account.role,
      details: active ? "Account email confirmed and account activated." : "Account email confirmed. Admin approval is pending.",
      req,
    });
    return res.json({ ok: true, active });
  } catch (error) {
    return next(error);
  }
});

router.post("/auth/resend-activation", async (req, res, next) => {
  const email = cleanEmail(req.body?.email);
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return fail(res, 400, "Enter a valid email address.");
  }
  if (!checkResetRateLimit(`activation:${email}`, 3, 15 * 60_000)) {
    return fail(res, 429, "Too many activation requests. Try again in 15 minutes.");
  }
  try {
    const account = await Account.findOne({
      email, emailVerified: { $ne: true }, isArchived: { $ne: true },
      isSuspended: { $ne: true }, verificationStatus: { $ne: "declined" },
    });
    if (account) await sendAccountActivation(account);
    return res.json({ ok: true, message: "If this account still needs email activation, a new link will be sent to its registered email." });
  } catch (error) {
    return next(error);
  }
});

// ---------- System Settings & Public Config ----------

router.get(["/config", "/auth/settings", "/settings/public"], async (req, res) => {
  const googleLoginEnabled = await getSystemSetting("googleLoginEnabled", true);
  const recaptchaEnabled = await getSystemSetting("recaptchaEnabled", process.env.RECAPTCHA_ENABLED !== "false");
  const weatherEnabled = await getSystemSetting("weatherEnabled", true);
  const oneSignalEnabled = await getSystemSetting("oneSignalEnabled", true);
  const cloudinaryEnabled = await getSystemSetting("cloudinaryEnabled", true);
  const emailResetEnabled = await getSystemSetting("emailResetEnabled", true);
  const googleCalendarEnabled = await getSystemSetting("googleCalendarEnabled", true);
  const orsEnabled = await getSystemSetting("orsEnabled", true);
  const ocrSpaceEnabled = await getSystemSetting("ocrSpaceEnabled", true);

  const { clientId: googleClientId } = await getEffectiveGoogleKeys();
  const { siteKey: recaptchaSiteKey } = await getEffectiveRecaptchaKeys();
  const { appId: oneSignalAppId } = await getEffectiveOneSignalKeys();

  res.json({
    recaptchaSiteKey,
    recaptchaEnabled: Boolean(recaptchaEnabled),
    googleClientId,
    googleLoginEnabled: Boolean(googleLoginEnabled),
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
      "recaptchaEnabled",
      "weatherEnabled",
      "oneSignalEnabled",
      "cloudinaryEnabled",
      "emailResetEnabled",
      "googleCalendarEnabled",
      "orsEnabled",
      "ocrSpaceEnabled",
    ];
    if (allowedKeys.some((key) => Object.hasOwn(req.body || {}, key) && typeof req.body[key] !== "boolean")) {
      return fail(res, 400, "Settings switches must be on or off.");
    }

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

  if (!account.emailVerified || account.verificationStatus === "pending" || account.verificationStatus === "declined") {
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
        : account.emailVerified
          ? "Your email is confirmed. Your account is waiting for administrator approval."
          : "Activate your email using the link in your inbox before signing in."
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

  if (account.mustChangePassword) {
    if (account.oneTimePasswordSetAt) {
      if (account.oneTimePasswordUsedAt || Date.now() - new Date(account.oneTimePasswordSetAt).getTime() >= 15 * 60_000) {
        return fail(res, 400, "This temporary password has expired or been used. Request password recovery again.");
      }
      account.oneTimePasswordUsedAt = new Date();
    }
    account.failedLoginAttempts = 0;
    account.lockoutUntil = null;
    try {
      await account.save();
    } catch (error) {
      if (error.name === "VersionError") return fail(res, 409, "Sign-in changed. Try again or request password recovery.");
      throw error;
    }
    res.set("Cache-Control", "no-store");
    return res.json({
      mustChangePassword: true,
      token: generateUserToken(account, { passwordChangeOnly: true }, { expiresIn: "10m" }),
    });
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

function canRecoverAccount(account) {
  return account && !account.isSuspended && !account.isArchived &&
    account.emailVerified && account.verificationStatus === "verified";
}

async function emailRecoveryLink(account, { requestAdminPassword, req }) {
  const token = crypto.randomBytes(32).toString("hex");
  const expiryMinutes = Math.max(1, Number(process.env.PASSWORD_RESET_EXPIRY_MINUTES) || 5);
  const appBaseUrl = String(process.env.APP_BASE_URL || "http://localhost:5173").trim().replace(/\/+$/, "");
  const resetLink = new URL(appBaseUrl + "/reset-password");
  if (!["https:", "http:"].includes(resetLink.protocol)) throw new Error("Invalid password reset URL.");
  resetLink.searchParams.set("token", token);

  account.resetPasswordToken = crypto.createHash("sha256").update(token).digest("hex");
  account.resetPasswordExpires = new Date(Date.now() + expiryMinutes * 60_000);
  if (requestAdminPassword) account.adminPasswordRequested = true;
  await account.save();
  const delivery = await sendPasswordResetEmail({
    toEmail: account.email,
    fullName: account.fullName,
    resetLink: resetLink.toString(),
    expiryMinutes,
  });
  await logAudit({
    action: "PASSWORD_RESET_REQUESTED",
    actorEmail: account.email,
    actorRole: account.role,
    targetEmail: account.email,
    targetName: account.fullName,
    details: delivery?.sent ? "Password reset link sent to the registered email." : "Password reset email delivery failed.",
    status: delivery?.sent ? "Success" : "Failed",
    req,
  });
  return Boolean(delivery?.sent);
}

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
      return fail(res, 400, "Enter your email, username, or cooperative ID.");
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

    // Unregistered identifier: stop here so the user can correct it (no reset link is sent).
    if (!account) {
      const wait = MIN_DELAY_MS - (Date.now() - startTime);
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      return fail(res, 404, "This account is not registered in the system.");
    }

    // Enforce account eligibility rules
    const isEligible = canRecoverAccount(account);

    let sent = false;
    if (isEligible) {
      sent = await emailRecoveryLink(account, { requestAdminPassword: req.body.requestAdminPassword === true, req });
    } else {
      await logAudit({
        action: "PASSWORD_RESET_REQUESTED",
        actorEmail: rawIdentifier,
        actorRole: "guest",
        targetEmail: rawIdentifier,
        details: "Password reset requested for an ineligible account.",
        status: "Denied",
        req,
      });
    }

    // Constant-time artificial delay to prevent latency-based enumeration
    const elapsed = Date.now() - startTime;
    if (elapsed < MIN_DELAY_MS) {
      await new Promise((resolve) => setTimeout(resolve, MIN_DELAY_MS - elapsed));
    }

    if (!isEligible) {
      return fail(res, 403, "This account is registered but can’t reset its password yet. Check that your email is activated and your account is active.");
    }
    if (!sent) {
      return fail(res, 502, req.body.requestAdminPassword === true
        ? "The reset email could not be sent. Your one-time password request is available to an administrator."
        : "The reset email could not be sent. Please try again later.");
    }
    return res.json({
      ok: true,
      message: "A password reset link will be sent to your registered email.",
    });
  } catch (error) {
    console.error("Forgot password error:", error);
    const elapsed = Date.now() - startTime;
    if (elapsed < MIN_DELAY_MS) {
      await new Promise((resolve) => setTimeout(resolve, MIN_DELAY_MS - elapsed));
    }
    return fail(res, 500, "We couldn’t process your password reset request. Please try again later.");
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

    // Enforce password policy: 8-72 characters with at least one letter and one number
    if (newPassword.length < 8) {
      return fail(res, 400, "Password must be at least 8 characters.");
    }
    if (newPassword.length > 72) {
      return fail(res, 400, "Password must be 72 characters or fewer.");
    }
    if (!/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      return fail(res, 400, "Password must include at least one letter and one number.");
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
          adminPasswordRequested: false,
          oneTimePasswordSetAt: null,
          oneTimePasswordUsedAt: null,
        },
        $unset: {
          resetPasswordToken: 1,
          resetPasswordExpires: 1,
        },
        $inc: {
          tokenVersion: 1, // Invalidates all existing active JWTs and sessions across devices
          version: 1,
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

      if (account.mustChangePassword) return fail(res, 403, "Sign in with your temporary password or reset it by email first.");
      if (!account.emailVerified || account.verificationStatus === "pending" || account.verificationStatus === "declined") {
        const isDeclined = account.verificationStatus === "declined";
        return fail(
          res,
          403,
          isDeclined
            ? "Your account registration was declined by the cooperative administrator."
            : account.emailVerified
              ? "Your email is confirmed. Your account is waiting for administrator approval."
              : "Activate your email using the link in your inbox before signing in."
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

      const sent = await sendAccountActivation(account);
      return fail(res, 403, sent
        ? "Check your email for an activation link. Admin approval follows email confirmation."
        : "Your account was created. Request a new activation link to confirm your email.");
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
    if (newPassword.length < 8 || Buffer.byteLength(newPassword) > 72) {
      return fail(res, 400, "New password must be 8 to 72 characters.");
    }
    if (!/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      return fail(res, 400, "New password must include at least one letter and one number.");
    }
    if (newPassword !== confirmPassword) {
      return fail(res, 400, "New passwords do not match.");
    }
    if (newPassword === currentPassword) {
      return fail(res, 400, "Choose a new password different from your current password.");
    }

    const account = await Account.findById(req.user._id).select("+passwordHash");
    if (!account) return fail(res, 404, "Account not found.");

    const match = await bcrypt.compare(currentPassword, account.passwordHash);
    if (!match) {
      return fail(res, 400, "Current password is incorrect.");
    }

    if (req.auth.passwordChangeOnly && (!account.mustChangePassword || newPassword === currentPassword)) {
      return fail(res, 400, "Choose a new password different from the temporary password.");
    }

    account.passwordHash = await bcrypt.hash(newPassword, 10);
    if (account.mustChangePassword) {
      account.tokenVersion = (account.tokenVersion || 0) + 1;
      account.oneTimePasswordSetAt = null;
      account.oneTimePasswordUsedAt = null;
    }
    account.adminPasswordRequested = false;
    account.resetPasswordToken = null;
    account.resetPasswordExpires = null;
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

    if (account.role === "admin") {
      for (const field of ["address2", "region", "postalCode", "country"]) {
        if (req.body[field] === undefined) continue;
        if (typeof req.body[field] !== "string" || req.body[field].length > 200) {
          return fail(res, 400, "Profile fields must be 200 characters or fewer.");
        }
        account[field] = clean(req.body[field]);
      }
      if (req.body.username !== undefined) {
        const username = clean(req.body.username).toLowerCase();
        if (!/^[a-z0-9][a-z0-9._-]{3,29}$/.test(username)) {
          return fail(res, 400, "Use 4–30 letters, numbers, periods, underscores, or hyphens for your username.");
        }
        account.username = username;
      }
      if (req.body.avatar !== undefined) {
        const avatar = req.body.avatar;
        if (typeof avatar !== "string" || avatar.length > 1400000 ||
            (avatar !== "" && !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(avatar))) {
          return fail(res, 400, "Choose a JPG, PNG, or WebP profile photo up to 1 MB.");
        }
        account.avatar = avatar;
      }
    }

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
    if (error?.code === 11000 && error.keyPattern?.username) {
      return fail(res, 409, "This username is already taken.");
    }
    console.error("Update profile error:", error);
    return res.status(500).json({ error: "Failed to update profile." });
  }
});

module.exports = router;
