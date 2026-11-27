const fs = require("fs");
const path = require("path");
const SystemSetting = require("../models/SystemSetting");

const ENV_PATH = path.join(__dirname, "..", ".env");

/**
 * Updates or appends key-value pairs directly in server/.env and reflects them in process.env immediately.
 * Empty string values are written as `KEY=""` so they are visibly customizable in .env.
 */
function updateEnvFile(keyValueMap) {
  try {
    if (!fs.existsSync(ENV_PATH)) return false;

    // Reject values that could break out of their line and inject new env vars
    // (e.g. "x\nJWT_SECRET=attacker"), and keys that aren't plain identifiers.
    for (const [key, val] of Object.entries(keyValueMap)) {
      if (!/^[A-Za-z0-9_]+$/.test(key) || /[\r\n"\\]/.test(String(val ?? ""))) {
        console.error(`[apiKeyManager] Refusing unsafe .env value for ${key}.`);
        return false;
      }
    }

    let content = fs.readFileSync(ENV_PATH, "utf8");
    const lines = content.split(/\r?\n/);
    const pending = { ...keyValueMap };

    const newLines = lines.map((line) => {
      const match = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
      if (match) {
        const key = match[1];
        if (pending.hasOwnProperty(key)) {
          const val = pending[key] == null ? "" : String(pending[key]).trim();
          delete pending[key];
          const formatted = val === "" ? '""' : (val.includes(" ") ? `"${val}"` : val);
          return `${key}=${formatted}`;
        }
      }
      return line;
    });

    // Append any keys that did not exist yet in .env
    for (const [key, val] of Object.entries(pending)) {
      const trimmed = val == null ? "" : String(val).trim();
      const formatted = trimmed === "" ? '""' : (trimmed.includes(" ") ? `"${trimmed}"` : trimmed);
      newLines.push(`${key}=${formatted}`);
    }

    fs.writeFileSync(ENV_PATH, newLines.join("\n"), "utf8");

    // Immediately reflect in process.env memory
    for (const [key, val] of Object.entries(keyValueMap)) {
      const trimmed = val == null ? "" : String(val).trim();
      process.env[key] = trimmed;
    }

    return true;
  } catch (err) {
    console.error("[apiKeyManager] Failed to update .env file:", err.message);
    return false;
  }
}

// 1. Google OAuth Credentials (defaults read from server environment)
const DEFAULT_GOOGLE_CLIENT_ID = (process.env.DEFAULT_GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || "").trim();
const DEFAULT_GOOGLE_CLIENT_SECRET = (process.env.DEFAULT_GOOGLE_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET || "").trim();

// 2. Facebook OAuth Credentials
const DEFAULT_FACEBOOK_APP_ID =
  (process.env.DEFAULT_FACEBOOK_APP_ID || process.env.FACEBOOK_APP_ID || "").trim();

const DEFAULT_FACEBOOK_APP_SECRET =
  (process.env.DEFAULT_FACEBOOK_APP_SECRET || process.env.FACEBOOK_APP_SECRET || "").trim();

// 3. Google reCAPTCHA v2 Credentials
const DEFAULT_RECAPTCHA_SITE_KEY =
  (process.env.DEFAULT_RECAPTCHA_SITE_KEY || process.env.RECAPTCHA_SITE_KEY || "").trim();

const DEFAULT_RECAPTCHA_SECRET_KEY =
  (process.env.DEFAULT_RECAPTCHA_SECRET_KEY || process.env.RECAPTCHA_SECRET_KEY || "").trim();

// 4. WeatherAPI.com Key
const DEFAULT_WEATHER_API_KEY =
  (process.env.DEFAULT_WEATHER_API_KEY || process.env.WEATHER_API_KEY || "").trim();

// 5. OneSignal Web Push Credentials
const DEFAULT_ONESIGNAL_APP_ID =
  (process.env.DEFAULT_ONESIGNAL_APP_ID || process.env.ONESIGNAL_APP_ID || "").trim();

const DEFAULT_ONESIGNAL_REST_KEY =
  (process.env.DEFAULT_ONESIGNAL_REST_KEY || process.env.ONESIGNAL_REST_API_KEY || "").trim();

// 6. Cloudinary Storage Credentials
const DEFAULT_CLOUDINARY_CLOUD_NAME =
  (process.env.DEFAULT_CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME || "d4fwxniv").trim();

const DEFAULT_CLOUDINARY_API_KEY =
  (process.env.DEFAULT_CLOUDINARY_API_KEY || process.env.CLOUDINARY_API_KEY || "764887729318993").trim();

const DEFAULT_CLOUDINARY_API_SECRET =
  (process.env.DEFAULT_CLOUDINARY_API_SECRET || process.env.CLOUDINARY_API_SECRET || "ekreiO_XFHxwhpiFPN-D3NUu9Dk").trim();

// 7. Gmail SMTP Service Credentials
const DEFAULT_SMTP_USER =
  (process.env.DEFAULT_SMTP_USER || process.env.SMTP_USER || "").trim();
const DEFAULT_SMTP_PASS =
  (process.env.DEFAULT_SMTP_PASS || process.env.SMTP_PASS || "").trim();
const DEFAULT_SMTP_FROM =
  (process.env.DEFAULT_SMTP_FROM || process.env.SMTP_FROM || "").trim() || `"KIMPC Security" <kimpc.system@gmail.com>`;

// 8. Google Calendar Integration Credentials
const DEFAULT_GOOGLE_CALENDAR_CLIENT_ID =
  (process.env.DEFAULT_GOOGLE_CALENDAR_CLIENT_ID || process.env.DEFAULT_GOOGLE_CLIENT_ID || process.env.GOOGLE_CLIENT_ID || DEFAULT_GOOGLE_CLIENT_ID || "").trim();
const DEFAULT_GOOGLE_CALENDAR_CLIENT_SECRET =
  (process.env.DEFAULT_GOOGLE_CALENDAR_CLIENT_SECRET || process.env.DEFAULT_GOOGLE_CLIENT_SECRET || process.env.GOOGLE_CLIENT_SECRET || DEFAULT_GOOGLE_CLIENT_SECRET || "").trim();
const DEFAULT_GOOGLE_CALENDAR_REDIRECT_URI =
  (process.env.DEFAULT_GOOGLE_CALENDAR_REDIRECT_URI || process.env.GOOGLE_REDIRECT_URI || "http://localhost:3000/api/calendar/callback").trim();

// 9. OpenRouteService (HeiGIT Maps & Routing) Key
const DEFAULT_ORS_API_KEY =
  (process.env.DEFAULT_ORS_API_KEY || process.env.ORS_API_KEY || "").trim();

// 10. OCR.space GCash Receipt Scanner Key
const DEFAULT_OCR_SPACE_API_KEY =
  (process.env.DEFAULT_OCR_SPACE_API_KEY || process.env.OCR_SPACE_API_KEY || "").trim();

// ---------------------------------------------------------------------------------------------
// Effective credentials. The active configuration (Default or tested Custom) lives in
// integrationConfig.js (encrypted SystemSetting records). These getters keep their historic
// names and return shapes so existing runtime services read the active configuration.
// ---------------------------------------------------------------------------------------------
const integrationConfig = require("./integrationConfig");

/**
 * Kept for backwards compatibility with server.js. Legacy process.env names are now synced
 * from the active configuration by integrationConfig.loadAll() once MongoDB is connected.
 */
function initEffectiveEnv() {}

/**
 * Mask string helper for UI display (e.g. "7145••••••••260611")
 */
function maskValue(val) {
  if (!val || typeof val !== "string") return "";
  const s = val.trim();
  if (s.length <= 8) return "••••••••";
  return `${s.slice(0, 4)}••••••••${s.slice(-4)}`;
}

async function active(provider) {
  try {
    return await integrationConfig.getActiveConfig(provider);
  } catch (err) {
    console.warn(`[apiKeyManager] Could not read active ${provider} configuration:`, err.message);
    return integrationConfig.getActiveConfigSync(provider);
  }
}

async function getEffectiveGoogleKeys() {
  const { mode, version, values } = await active("google");
  return { clientId: values.clientId, clientSecret: values.clientSecret, isCustom: mode === "custom", version };
}

/**
 * Client IDs whose tokens Google Sign-In accepts: the active one, plus the previous one for a
 * short grace window so sign-ins that started before a switch can still complete.
 */
async function getAcceptedGoogleClientIds() {
  const { clientId } = await getEffectiveGoogleKeys();
  const ids = [clientId];
  const prev = await integrationConfig.getPreviousConfig("google").catch(() => null);
  if (prev?.clientId && prev.clientId !== clientId) ids.push(prev.clientId);
  return ids.filter(Boolean);
}

async function getEffectiveFacebookKeys() {
  const { mode, version, values } = await active("facebook");
  return { appId: values.appId, appSecret: values.appSecret, isCustom: mode === "custom", version };
}

/** Active Facebook app plus the previous one during the post-switch grace window. */
async function getAcceptedFacebookApps() {
  const current = await getEffectiveFacebookKeys();
  const apps = [{ appId: current.appId, appSecret: current.appSecret }];
  const prev = await integrationConfig.getPreviousConfig("facebook").catch(() => null);
  if (prev?.appId && prev.appId !== current.appId) apps.push({ appId: prev.appId, appSecret: prev.appSecret });
  return apps.filter((a) => a.appId && a.appSecret);
}

async function getEffectiveRecaptchaKeys() {
  const { mode, version, values } = await active("recaptcha");
  return { siteKey: values.siteKey, secretKey: values.secretKey, isCustom: mode === "custom", version };
}

async function getEffectiveWeatherKey() {
  const { mode, values } = await active("weather");
  return { key: values.apiKey, isCustom: mode === "custom" };
}

async function getEffectiveOrsKey() {
  const { mode, values } = await active("ors");
  return { key: values.apiKey, isCustom: mode === "custom" };
}

async function getEffectiveOcrSpaceKey() {
  const { mode, values } = await active("ocrSpace");
  return { key: values.apiKey, isCustom: mode === "custom" };
}

async function getEffectiveOneSignalKeys() {
  const { mode, values } = await active("oneSignal");
  return { appId: values.appId, restApiKey: values.restApiKey, isCustom: mode === "custom" };
}

async function getEffectiveCloudinaryKeys() {
  const { mode, values } = await active("cloudinary");
  return { cloudName: values.cloudName, apiKey: values.apiKey, apiSecret: values.apiSecret, isCustom: mode === "custom" };
}

async function getEffectiveEmailKeys() {
  const { mode, values } = await active("email");
  return { user: values.user, pass: values.pass, from: values.from, isCustom: mode === "custom" };
}

async function getEffectiveCalendarKeys() {
  const { mode, version, values } = await active("calendar");
  return { clientId: values.clientId, clientSecret: values.clientSecret, redirectUri: values.redirectUri, isCustom: mode === "custom", version };
}

module.exports = {
  updateEnvFile,
  DEFAULT_GOOGLE_CLIENT_ID,
  DEFAULT_GOOGLE_CLIENT_SECRET,
  DEFAULT_FACEBOOK_APP_ID,
  DEFAULT_FACEBOOK_APP_SECRET,
  DEFAULT_RECAPTCHA_SITE_KEY,
  DEFAULT_RECAPTCHA_SECRET_KEY,
  DEFAULT_WEATHER_API_KEY,
  DEFAULT_ONESIGNAL_APP_ID,
  DEFAULT_ONESIGNAL_REST_KEY,
  DEFAULT_CLOUDINARY_CLOUD_NAME,
  DEFAULT_CLOUDINARY_API_KEY,
  DEFAULT_CLOUDINARY_API_SECRET,
  DEFAULT_SMTP_USER,
  DEFAULT_SMTP_PASS,
  DEFAULT_SMTP_FROM,
  DEFAULT_GOOGLE_CALENDAR_CLIENT_ID,
  DEFAULT_GOOGLE_CALENDAR_CLIENT_SECRET,
  DEFAULT_GOOGLE_CALENDAR_REDIRECT_URI,
  DEFAULT_ORS_API_KEY,
  DEFAULT_OCR_SPACE_API_KEY,
  maskValue,
  getEffectiveGoogleKeys,
  getAcceptedGoogleClientIds,
  getEffectiveFacebookKeys,
  getAcceptedFacebookApps,
  getEffectiveRecaptchaKeys,
  getEffectiveWeatherKey,
  getEffectiveOrsKey,
  getEffectiveOcrSpaceKey,
  getEffectiveOneSignalKeys,
  getEffectiveCloudinaryKeys,
  getEffectiveEmailKeys,
  getEffectiveCalendarKeys,
  initEffectiveEnv,
};
