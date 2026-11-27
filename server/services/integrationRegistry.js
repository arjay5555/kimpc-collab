/**
 * Static description of every external integration that supports Default/Custom credentials:
 * fields (and which are secret), where defaults come from, legacy storage keys (for migration),
 * the enable/disable setting key, and pre-flight format validation.
 *
 * Format validation never contacts the provider; live verification lives in integrationTesters.js.
 */

// Snapshot of the server environment at boot. Default credentials are read from here so that
// later process.env writes (legacy effective-key syncing) can never make a custom value look
// like a default.
const BOOT_ENV = { ...process.env };

const envFirst = (...names) => {
  for (const n of names) {
    const v = String(BOOT_ENV[n] ?? "").trim();
    if (v) return v;
  }
  return "";
};

const serverBase = () =>
  String(BOOT_ENV.SERVER_PUBLIC_URL || `http://localhost:${BOOT_ENV.PORT || 3000}`).replace(/\/+$/, "");

const OAUTH_TEST_CALLBACK_PATH = "/api/admin/integrations/oauth/callback";
const CALENDAR_CALLBACK_PATH = "/api/calendar/callback";

const PLACEHOLDERS = new Set([
  "test", "testing", "invalid", "fake", "dummy", "placeholder", "changeme", "example",
  "sample", "none", "null", "undefined", "your_api_key", "your-api-key",
]);

function commonProblems(label, value) {
  const v = String(value ?? "");
  if (/\s/.test(v)) return `${label} cannot contain spaces or line breaks.`;
  const n = v.toLowerCase();
  if (PLACEHOLDERS.has(n) || (n.length >= 6 && /^([a-z0-9_-])\1+$/i.test(n))) {
    return `${label} looks like placeholder text. Enter the real value from the provider console.`;
  }
  return null;
}

function checkUrl(label, value, requiredPath) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return `${label} must be a full http:// or https:// URL.`;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return `${label} must use http:// or https://.`;
  if (parsed.protocol === "http:" && !["localhost", "127.0.0.1"].includes(parsed.hostname)) {
    return `${label} must use https:// (Google only allows http:// for localhost).`;
  }
  if (parsed.search || parsed.hash) return `${label} must not contain a query string or fragment.`;
  if (requiredPath && parsed.pathname.replace(/\/+$/, "") !== requiredPath) {
    return `${label} must end with ${requiredPath} so this server receives the Google response.`;
  }
  return null;
}

const re = (pattern, label, hint) => (v) => (pattern.test(v) ? null : `${label} ${hint} (currently ${v.length} characters).`);

const GOOGLE_ID = re(/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/, "Client ID", "must look like 1234567890-abc123.apps.googleusercontent.com");
const GOOGLE_SECRET = re(/^GOCSPX-[A-Za-z0-9_-]{28}$/, "Client Secret", "must be 35 characters starting with GOCSPX-");

const PROVIDERS = {
  google: {
    label: "Google Sign-In",
    enabledKey: "googleLoginEnabled",
    testKind: "oauth",
    testSummary: "Opens Google sign-in with the proposed Client ID, exchanges the authorization code with the Client Secret at the callback URL, and verifies the returned ID token.",
    fields: [
      { name: "clientId", label: "Client ID", secret: false, required: true, legacyKey: "customGoogleClientId", legacyEnv: "CUSTOM_GOOGLE_CLIENT_ID",
        defaultValue: () => envFirst("DEFAULT_GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_ID"), validate: GOOGLE_ID },
      { name: "clientSecret", label: "Client Secret", secret: true, required: true, legacyKey: "customGoogleClientSecret", legacyEnv: "CUSTOM_GOOGLE_CLIENT_SECRET",
        defaultValue: () => envFirst("DEFAULT_GOOGLE_CLIENT_SECRET", "GOOGLE_CLIENT_SECRET"), validate: GOOGLE_SECRET },
      { name: "redirectUri", label: "Authorized callback URL", secret: false, required: true,
        defaultValue: () => envFirst("DEFAULT_GOOGLE_OAUTH_TEST_REDIRECT_URI") || `${serverBase()}${OAUTH_TEST_CALLBACK_PATH}`,
        validate: (v) => checkUrl("Callback URL", v, OAUTH_TEST_CALLBACK_PATH) },
    ],
  },
  facebook: {
    label: "Facebook Sign-In",
    enabledKey: "facebookLoginEnabled",
    testKind: "direct",
    testSummary: "Requests an app access token with the App ID and App Secret, then inspects it with the Graph API debug_token endpoint (the same check Facebook sign-in uses).",
    fields: [
      { name: "appId", label: "App ID", secret: false, required: true, legacyKey: "customFacebookAppId", legacyEnv: "CUSTOM_FACEBOOK_APP_ID",
        defaultValue: () => envFirst("DEFAULT_FACEBOOK_APP_ID", "FACEBOOK_APP_ID"), validate: re(/^\d{15,17}$/, "App ID", "must be 15-17 digits") },
      { name: "appSecret", label: "App Secret", secret: true, required: true, legacyKey: "customFacebookAppSecret", legacyEnv: "CUSTOM_FACEBOOK_APP_SECRET",
        defaultValue: () => envFirst("DEFAULT_FACEBOOK_APP_SECRET", "FACEBOOK_APP_SECRET"), validate: re(/^[a-f0-9]{32}$/i, "App Secret", "must be 32 hexadecimal characters") },
    ],
  },
  recaptcha: {
    label: "Google reCAPTCHA v2",
    enabledKey: "recaptchaEnabled",
    testKind: "recaptcha",
    testSummary: "Renders the reCAPTCHA checkbox with the proposed Site Key in your browser, then verifies the fresh response on the server with the proposed Secret Key.",
    fields: [
      { name: "siteKey", label: "Site Key", secret: false, required: true, legacyKey: "customRecaptchaSiteKey", legacyEnv: "CUSTOM_RECAPTCHA_SITE_KEY",
        defaultValue: () => envFirst("DEFAULT_RECAPTCHA_SITE_KEY", "RECAPTCHA_SITE_KEY"), validate: re(/^6L[A-Za-z0-9_-]{38}$/, "Site Key", "must be 40 characters starting with 6L") },
      { name: "secretKey", label: "Secret Key", secret: true, required: true, legacyKey: "customRecaptchaSecretKey", legacyEnv: "CUSTOM_RECAPTCHA_SECRET_KEY",
        defaultValue: () => envFirst("DEFAULT_RECAPTCHA_SECRET_KEY", "RECAPTCHA_SECRET_KEY"), validate: re(/^6L[A-Za-z0-9_-]{38}$/, "Secret Key", "must be 40 characters starting with 6L") },
    ],
    crossValidate: (v) => (v.siteKey === v.secretKey ? "Site Key and Secret Key cannot be the same value." : null),
  },
  weather: {
    label: "WeatherAPI.com Forecast",
    enabledKey: "weatherEnabled",
    testKind: "direct",
    testSummary: "Requests the current weather for Kalilangan, Bukidnon from WeatherAPI.com.",
    fields: [
      { name: "apiKey", label: "API Key", secret: true, required: true, legacyKey: "customWeatherApiKey", legacyEnv: "CUSTOM_WEATHER_API_KEY",
        defaultValue: () => envFirst("DEFAULT_WEATHER_API_KEY", "WEATHER_API_KEY"), validate: re(/^[A-Za-z0-9]{30,32}$/, "API Key", "must be 30-32 letters and digits") },
    ],
  },
  ors: {
    label: "OpenRouteService Maps & Routing",
    enabledKey: "orsEnabled",
    testKind: "direct",
    testSummary: "Requests a short driving route near the Kalilangan depot from the OpenRouteService directions API.",
    fields: [
      { name: "apiKey", label: "API Key", secret: true, required: true, legacyKey: "customOrsApiKey", legacyEnv: "CUSTOM_ORS_API_KEY",
        defaultValue: () => envFirst("DEFAULT_ORS_API_KEY", "ORS_API_KEY"),
        validate: (v) => ((v.length >= 40 && v.length <= 200 && /^[A-Za-z0-9_=+/.-]+$/.test(v)) ? null : `API Key must be 40-200 token characters (currently ${v.length}).`) },
    ],
  },
  ocrSpace: {
    label: "OCR.space Receipt Scanner",
    enabledKey: "ocrSpaceEnabled",
    testKind: "direct",
    testSummary: "Sends a small sample image to the OCR.space parse endpoint.",
    fields: [
      { name: "apiKey", label: "API Key", secret: true, required: true, legacyKey: "customOcrSpaceApiKey", legacyEnv: "CUSTOM_OCR_SPACE_API_KEY",
        defaultValue: () => envFirst("DEFAULT_OCR_SPACE_API_KEY", "OCR_SPACE_API_KEY"), validate: re(/^K[A-Za-z0-9]{10,40}$/, "API Key", "must start with K") },
    ],
  },
  oneSignal: {
    label: "OneSignal Web Push",
    enabledKey: "oneSignalEnabled",
    testKind: "direct",
    testSummary: "Checks the REST API Key against the app, then sends a test push notification to your account's subscribed browser.",
    fields: [
      { name: "appId", label: "App ID", secret: false, required: true, legacyKey: "customOneSignalAppId", legacyEnv: "CUSTOM_ONESIGNAL_APP_ID",
        defaultValue: () => envFirst("DEFAULT_ONESIGNAL_APP_ID", "ONESIGNAL_APP_ID"),
        validate: re(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "App ID", "must be a UUID") },
      { name: "restApiKey", label: "REST API Key", secret: true, required: true, legacyKey: "customOneSignalRestApiKey", legacyEnv: "CUSTOM_ONESIGNAL_REST_KEY",
        defaultValue: () => envFirst("DEFAULT_ONESIGNAL_REST_KEY", "ONESIGNAL_REST_API_KEY"),
        validate: (v) => ((v.length >= 40 && /^[A-Za-z0-9_=.-]+$/.test(v)) ? null : `REST API Key must be at least 40 token characters (currently ${v.length}).`) },
    ],
  },
  cloudinary: {
    label: "Cloudinary Media Storage",
    enabledKey: "cloudinaryEnabled",
    testKind: "direct",
    testSummary: "Uploads a 1x1 test image, downloads it from the delivery URL, then deletes the test asset.",
    fields: [
      { name: "cloudName", label: "Cloud Name", secret: false, required: true, legacyKey: "customCloudinaryCloudName", legacyEnv: "CUSTOM_CLOUDINARY_CLOUD_NAME",
        defaultValue: () => envFirst("DEFAULT_CLOUDINARY_CLOUD_NAME", "CLOUDINARY_CLOUD_NAME"), validate: re(/^[A-Za-z0-9_-]{2,64}$/, "Cloud Name", "must be 2-64 letters, digits, - or _") },
      { name: "apiKey", label: "API Key", secret: false, required: true, legacyKey: "customCloudinaryApiKey", legacyEnv: "CUSTOM_CLOUDINARY_API_KEY",
        defaultValue: () => envFirst("DEFAULT_CLOUDINARY_API_KEY", "CLOUDINARY_API_KEY"), validate: re(/^\d{10,20}$/, "API Key", "must be 10-20 digits") },
      { name: "apiSecret", label: "API Secret", secret: true, required: true, legacyKey: "customCloudinaryApiSecret", legacyEnv: "CUSTOM_CLOUDINARY_API_SECRET",
        defaultValue: () => envFirst("DEFAULT_CLOUDINARY_API_SECRET", "CLOUDINARY_API_SECRET"), validate: re(/^[A-Za-z0-9_-]{20,40}$/, "API Secret", "must be 20-40 token characters") },
    ],
  },
  email: {
    label: "Gmail SMTP Email",
    enabledKey: "emailResetEnabled",
    testKind: "direct",
    testSummary: "Signs in to the SMTP server and sends a test email to your admin address.",
    fields: [
      { name: "user", label: "SMTP Username (email)", secret: false, required: true, legacyKey: "customSmtpUser", legacyEnv: "CUSTOM_SMTP_USER",
        defaultValue: () => envFirst("DEFAULT_SMTP_USER", "SMTP_USER"), validate: re(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "SMTP Username", "must be an email address") },
      { name: "pass", label: "App Password", secret: true, required: true, legacyKey: "customSmtpPass", legacyEnv: "CUSTOM_SMTP_PASS",
        defaultValue: () => envFirst("DEFAULT_SMTP_PASS", "SMTP_PASS"), normalize: (v) => v.replace(/\s+/g, ""),
        validate: re(/^[A-Za-z]{16}$/, "App Password", "must be 16 letters (spaces are removed automatically)") },
      { name: "from", label: "Sender (From)", secret: false, required: false, legacyKey: "customSmtpFrom", legacyEnv: "CUSTOM_SMTP_FROM", allowSpaces: true,
        defaultValue: () => envFirst("DEFAULT_SMTP_FROM", "SMTP_FROM"),
        validate: (v) => {
          if (/[\r\n]/.test(v)) return "Sender cannot contain line breaks.";
          const m = v.match(/<([^>]+)>/);
          return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((m ? m[1] : v).trim()) ? null : 'Sender must be an email or "Display Name" <email@domain.com>.';
        } },
    ],
  },
  calendar: {
    label: "Google Calendar",
    enabledKey: "googleCalendarEnabled",
    testKind: "oauth",
    testSummary: "Opens Google consent for the calendar.events scope with the proposed client and callback URL, then creates and deletes a test event on your primary calendar.",
    fields: [
      { name: "clientId", label: "Client ID", secret: false, required: true, legacyKey: "customCalendarClientId", legacyEnv: "CUSTOM_GOOGLE_CALENDAR_CLIENT_ID",
        defaultValue: () => envFirst("DEFAULT_GOOGLE_CALENDAR_CLIENT_ID", "GOOGLE_CALENDAR_CLIENT_ID", "DEFAULT_GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_ID"), validate: GOOGLE_ID },
      { name: "clientSecret", label: "Client Secret", secret: true, required: true, legacyKey: "customCalendarClientSecret", legacyEnv: "CUSTOM_GOOGLE_CALENDAR_CLIENT_SECRET",
        defaultValue: () => envFirst("DEFAULT_GOOGLE_CALENDAR_CLIENT_SECRET", "GOOGLE_CALENDAR_CLIENT_SECRET", "DEFAULT_GOOGLE_CLIENT_SECRET", "GOOGLE_CLIENT_SECRET"), validate: GOOGLE_SECRET },
      { name: "redirectUri", label: "Authorized callback URL", secret: false, required: true, legacyKey: "customCalendarRedirectUri", legacyEnv: "CUSTOM_GOOGLE_CALENDAR_REDIRECT_URI",
        defaultValue: () => envFirst("DEFAULT_GOOGLE_CALENDAR_REDIRECT_URI", "GOOGLE_CALENDAR_REDIRECT_URI", "GOOGLE_REDIRECT_URI") || `${serverBase()}${CALENDAR_CALLBACK_PATH}`,
        validate: (v) => checkUrl("Callback URL", v, CALENDAR_CALLBACK_PATH) },
    ],
  },
};

function getProvider(id) {
  return Object.prototype.hasOwnProperty.call(PROVIDERS, id) ? PROVIDERS[id] : null;
}

function defaultValues(id) {
  const p = getProvider(id);
  const out = {};
  for (const f of p.fields) out[f.name] = f.defaultValue();
  return out;
}

/**
 * Normalizes candidate values and returns { values, errors } where errors maps field -> message.
 * Never contacts the provider.
 */
function validateCandidate(id, input) {
  const p = getProvider(id);
  const values = {};
  const errors = {};
  for (const f of p.fields) {
    let v = String(input?.[f.name] ?? "").trim();
    if (f.normalize) v = f.normalize(v);
    values[f.name] = v;
    if (!v) {
      if (f.required) errors[f.name] = `${f.label} is required.`;
      continue;
    }
    if (v.length > 2048) {
      errors[f.name] = `${f.label} is too long.`;
      continue;
    }
    const common = f.allowSpaces ? null : commonProblems(f.label, v);
    const err = common || f.validate?.(v);
    if (err) errors[f.name] = err;
  }
  if (!Object.keys(errors).length && p.crossValidate) {
    const err = p.crossValidate(values);
    if (err) errors._form = err;
  }
  return { values, errors };
}

module.exports = {
  PROVIDERS,
  PROVIDER_IDS: Object.keys(PROVIDERS),
  OAUTH_TEST_CALLBACK_PATH,
  CALENDAR_CALLBACK_PATH,
  getProvider,
  defaultValues,
  validateCandidate,
  BOOT_ENV,
};
