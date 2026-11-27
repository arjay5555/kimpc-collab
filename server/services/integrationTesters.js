/**
 * Live provider verification for proposed ("candidate") integration settings.
 *
 * Every tester returns a result object:
 *   { status: "passed" | "failed" | "incomplete", category, message, checks: [{ name, ok, detail }], delivery? }
 *
 * "incomplete" means the provider could not confirm anything (timeout, network failure,
 * cancellation). Only "passed" may activate a candidate. Testers never log or return the
 * candidate secret values.
 */
const crypto = require("crypto");
const nodemailer = require("nodemailer");

const TIMEOUT_MS = 15000;
const SAMPLE_PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const DEPOT = { lat: 7.8211, lng: 124.7314 };

class TestStop extends Error {
  constructor(category, message, checks) {
    super(message);
    this.category = category;
    this.checks = checks;
  }
}

const INCOMPLETE_CATEGORIES = new Set(["timeout", "network", "cancelled"]);

function result(category, message, checks = [], extra = {}) {
  const status = category === "ok" ? "passed" : INCOMPLETE_CATEGORIES.has(category) ? "incomplete" : "failed";
  return { status, category, message, checks, ...extra };
}

function classifyNetworkError(err, providerName) {
  const name = err?.name || "";
  const code = err?.code || err?.cause?.code || "";
  if (name === "TimeoutError" || name === "AbortError" || /ETIMEDOUT|ESOCKETTIMEDOUT|timeout/i.test(`${code} ${err?.message}`)) {
    return new TestStop("timeout", `${providerName} did not respond within ${TIMEOUT_MS / 1000} seconds. Verification is incomplete; the current settings were kept.`);
  }
  return new TestStop("network", `Could not reach ${providerName}${code ? ` (${code})` : ""}. Verification is incomplete; the current settings were kept.`);
}

/** fetch() with timeout; network-level failures become "incomplete" TestStops. */
async function call(providerName, url, options = {}) {
  let res;
  try {
    res = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (err) {
    throw classifyNetworkError(err, providerName);
  }
  let text = "";
  try {
    text = await res.text();
  } catch (err) {
    throw classifyNetworkError(err, providerName);
  }
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { status: res.status, ok: res.ok, data, text, headers: res.headers };
}

async function runChecks(fn) {
  const checks = [];
  try {
    const out = await fn(checks);
    return result("ok", out.message, checks, out.extra || {});
  } catch (err) {
    if (err instanceof TestStop) return result(err.category, err.message, checks);
    if (err?.name === "TimeoutError" || /^(ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ESOCKET)/.test(String(err?.code || ""))) {
      const stop = classifyNetworkError(err, "the provider");
      return result(stop.category, stop.message, checks);
    }
    return result("provider_error", `Unexpected error during the test: ${String(err?.message || err).slice(0, 200)}`, checks);
  }
}

// ------------------------------------------------------------------ Facebook

function testFacebook(values) {
  return runChecks(async (checks) => {
    const tokenRes = await call(
      "Facebook",
      `https://graph.facebook.com/oauth/access_token?client_id=${encodeURIComponent(values.appId)}` +
        `&client_secret=${encodeURIComponent(values.appSecret)}&grant_type=client_credentials`
    );
    const appToken = tokenRes.data?.access_token;
    if (!tokenRes.ok || !appToken) {
      const msg = tokenRes.data?.error?.message || `HTTP ${tokenRes.status}`;
      checks.push({ name: "App access token", ok: false, detail: msg });
      throw new TestStop(tokenRes.status >= 500 ? "provider_error" : "rejected_credentials", `Facebook rejected the App ID or App Secret: ${msg}`);
    }
    checks.push({ name: "App access token", ok: true, detail: "Facebook issued an app access token for these credentials." });

    const debugRes = await call(
      "Facebook",
      `https://graph.facebook.com/debug_token?input_token=${encodeURIComponent(appToken)}&access_token=${encodeURIComponent(appToken)}`
    );
    const d = debugRes.data?.data;
    if (!debugRes.ok || !d?.is_valid || String(d.app_id) !== String(values.appId)) {
      checks.push({ name: "Token inspection (debug_token)", ok: false, detail: debugRes.data?.error?.message || "Token not valid for this app." });
      throw new TestStop("rejected_credentials", "Facebook could not confirm that the token belongs to this App ID.");
    }
    checks.push({ name: "Token inspection (debug_token)", ok: true, detail: `Token is valid for app ${d.application || d.app_id}.` });
    return { message: `Facebook verified App ID ${values.appId}${d.application ? ` (${d.application})` : ""}. Sign-in token checks will work with these credentials.` };
  });
}

// ------------------------------------------------------------------ WeatherAPI

function testWeather(values) {
  return runChecks(async (checks) => {
    const r = await call("WeatherAPI.com", `https://api.weatherapi.com/v1/current.json?key=${encodeURIComponent(values.apiKey)}&q=${DEPOT.lat},${DEPOT.lng}`);
    const code = r.data?.error?.code;
    if (!r.ok) {
      const msg = r.data?.error?.message || `HTTP ${r.status}`;
      checks.push({ name: "Current weather request", ok: false, detail: msg });
      if ([1002, 2006].includes(code) || r.status === 401) throw new TestStop("rejected_credentials", `WeatherAPI.com rejected the API key: ${msg}`);
      if ([2007, 2008, 2009].includes(code) || r.status === 403) throw new TestStop("missing_permission", `The WeatherAPI.com key is not allowed to make this request: ${msg}`);
      throw new TestStop("provider_error", `WeatherAPI.com returned an error: ${msg}`);
    }
    const loc = r.data?.location?.name || "Kalilangan";
    const temp = r.data?.current?.temp_c;
    checks.push({ name: "Current weather request", ok: true, detail: `${loc}: ${temp ?? "?"}°C, ${r.data?.current?.condition?.text || "conditions received"}.` });
    return { message: `WeatherAPI.com returned current conditions for ${loc}.` };
  });
}

// ------------------------------------------------------------------ OpenRouteService

const ORS_ENDPOINTS = [
  "https://api.openrouteservice.org/v2/directions/driving-car/geojson",
  "https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson",
];

function testOrs(values) {
  return runChecks(async (checks) => {
    let last = null;
    for (const endpoint of ORS_ENDPOINTS) {
      const r = await call("OpenRouteService", endpoint, {
        method: "POST",
        headers: { Authorization: values.apiKey, "Content-Type": "application/json", Accept: "application/geo+json, application/json" },
        body: JSON.stringify({ coordinates: [[DEPOT.lng, DEPOT.lat], [124.745, 7.83]] }),
      });
      const host = new URL(endpoint).host;
      if (r.ok && r.data?.features?.length) {
        const s = r.data.features[0].properties?.summary || {};
        checks.push({ name: `Directions request (${host})`, ok: true, detail: `${((s.distance || 0) / 1000).toFixed(2)} km, ${Math.round((s.duration || 0) / 60)} min.` });
        return { message: `OpenRouteService returned a sample driving route from the depot (${host}).` };
      }
      const msg = r.data?.error?.message || r.data?.error || r.text?.slice(0, 160) || `HTTP ${r.status}`;
      checks.push({ name: `Directions request (${host})`, ok: false, detail: String(msg) });
      last = { status: r.status, msg: String(msg) };
    }
    // OpenRouteService answers 403 "Access to this API has been disallowed" both for unknown keys
    // and for keys without directions access; 429 means the key's quota is used up.
    if (last && last.status === 429) throw new TestStop("missing_permission", `The OpenRouteService key has reached its quota: ${last.msg}`);
    if (last && (last.status === 401 || last.status === 403 || /invalid|not valid/i.test(last.msg))) {
      throw new TestStop("rejected_credentials", `OpenRouteService rejected the API key, or the key has no access to the directions API: ${last.msg}`);
    }
    throw new TestStop("provider_error", `OpenRouteService did not return a route: ${last?.msg || "unknown error"}`);
  });
}

// ------------------------------------------------------------------ OCR.space

function testOcrSpace(values) {
  return runChecks(async (checks) => {
    const form = new FormData();
    form.append("base64Image", `data:image/png;base64,${SAMPLE_PNG_BASE64}`);
    form.append("language", "eng");
    const r = await call("OCR.space", "https://api.ocr.space/parse/image", { method: "POST", headers: { apikey: values.apiKey }, body: form });
    const errText = Array.isArray(r.data?.ErrorMessage) ? r.data.ErrorMessage.join("; ") : String(r.data?.ErrorMessage || (r.data ? "" : r.text) || "");
    if (r.status === 401 || r.status === 403 || /api ?key/i.test(errText)) {
      checks.push({ name: "Parse sample image", ok: false, detail: errText || `HTTP ${r.status}` });
      throw new TestStop("rejected_credentials", `OCR.space rejected the API key: ${errText || `HTTP ${r.status}`}`);
    }
    if (/maximum|limit|quota/i.test(errText)) {
      checks.push({ name: "Parse sample image", ok: false, detail: errText });
      throw new TestStop("missing_permission", `The OCR.space key has reached its usage limit: ${errText}`);
    }
    if (!r.ok || !r.data || r.data.OCRExitCode === undefined) {
      checks.push({ name: "Parse sample image", ok: false, detail: errText || `HTTP ${r.status}` });
      throw new TestStop("provider_error", `OCR.space did not process the sample image: ${errText || `HTTP ${r.status}`}`);
    }
    checks.push({ name: "Parse sample image", ok: true, detail: `Request accepted and processed (OCRExitCode ${r.data.OCRExitCode}).` });
    return { message: "OCR.space accepted the API key and processed the sample image." };
  });
}

// ------------------------------------------------------------------ OneSignal

function oneSignalAuthHeader(key) {
  // Current keys ("os_v2_...") use "Key"; legacy REST keys use "Basic".
  return key.startsWith("os_") ? `Key ${key}` : `Basic ${key}`;
}

function testOneSignal(values, ctx) {
  return runChecks(async (checks) => {
    const headers = { Authorization: oneSignalAuthHeader(values.restApiKey), "Content-Type": "application/json; charset=utf-8" };
    const list = await call("OneSignal", `https://api.onesignal.com/notifications?app_id=${encodeURIComponent(values.appId)}&limit=1`, { headers });
    if (!list.ok) {
      const msg = Array.isArray(list.data?.errors) ? list.data.errors.join("; ") : JSON.stringify(list.data?.errors || list.text || "").slice(0, 200);
      checks.push({ name: "REST API Key authorization", ok: false, detail: msg || `HTTP ${list.status}` });
      if (list.status === 401 || list.status === 403) throw new TestStop("rejected_credentials", `OneSignal rejected the REST API Key for this App ID: ${msg}`);
      if (list.status === 400 || list.status === 404) throw new TestStop("resource_unavailable", `OneSignal could not find this App ID: ${msg}`);
      throw new TestStop("provider_error", `OneSignal returned HTTP ${list.status}: ${msg}`);
    }
    checks.push({ name: "REST API Key authorization", ok: true, detail: "Key is authorized for this app." });

    const target = String(ctx.admin.email || "").toLowerCase();
    const send = await call("OneSignal", "https://api.onesignal.com/notifications", {
      method: "POST",
      headers,
      body: JSON.stringify({
        app_id: values.appId,
        include_aliases: { external_id: [target] },
        target_channel: "push",
        headings: { en: "KIMPC integration test" },
        contents: { en: "Test notification from Admin > Integrations. No action needed." },
        data: { kimpcIntegrationTest: true },
      }),
    });
    const errors = send.data?.errors;
    const noSubscriber =
      (errors && !Array.isArray(errors) && errors.invalid_aliases) ||
      (Array.isArray(errors) && errors.some((e) => /not subscribed/i.test(String(e))));
    if (send.ok && send.data?.id && !noSubscriber) {
      checks.push({ name: "Test notification", ok: true, detail: `Accepted by provider (notification ${send.data.id}) for ${target}.` });
      return {
        message: "OneSignal accepted the test notification. Receipt in your browser is not confirmed by OneSignal; check that it arrived.",
        extra: { delivery: "accepted" },
      };
    }
    if (send.ok && noSubscriber) {
      checks.push({ name: "Test notification", ok: false, detail: `No browser for ${target} is subscribed to this OneSignal app, so nothing was sent.` });
      return {
        message: "OneSignal verified the credentials, but your account has no subscribed browser in this app, so no test notification was sent. After activation, allow notifications in this browser and run the test again to confirm delivery.",
        extra: { delivery: "no_subscription" },
      };
    }
    const msg = Array.isArray(errors) ? errors.join("; ") : JSON.stringify(errors || send.text || "").slice(0, 200);
    checks.push({ name: "Test notification", ok: false, detail: msg || `HTTP ${send.status}` });
    throw new TestStop(send.status === 401 || send.status === 403 ? "missing_permission" : "provider_error", `OneSignal did not accept the test notification: ${msg}`);
  });
}

// ------------------------------------------------------------------ Cloudinary

function testCloudinary(values) {
  const cloudinary = require("cloudinary").v2;
  const creds = { cloud_name: values.cloudName, api_key: values.apiKey, api_secret: values.apiSecret, secure: true };
  return runChecks(async (checks) => {
    const publicId = `kimpc/integration-tests/test-${crypto.randomBytes(6).toString("hex")}`;
    let uploaded;
    try {
      uploaded = await cloudinary.uploader.upload(`data:image/png;base64,${SAMPLE_PNG_BASE64}`, {
        ...creds,
        public_id: publicId,
        resource_type: "image",
        overwrite: true,
        tags: ["kimpc-integration-test"],
        timeout: TIMEOUT_MS,
      });
    } catch (err) {
      const httpCode = err?.http_code || err?.error?.http_code;
      const msg = String(err?.message || err?.error?.message || "upload failed").split(". String to sign")[0];
      checks.push({ name: "Upload test image", ok: false, detail: msg });
      if (httpCode === 401) throw new TestStop("rejected_credentials", `Cloudinary rejected the API Key or API Secret: ${msg}`);
      if (httpCode === 403) throw new TestStop("missing_permission", `These Cloudinary credentials are not allowed to upload: ${msg}`);
      if (httpCode === 404 || /cloud_name/i.test(msg)) throw new TestStop("resource_unavailable", `Cloudinary cloud "${values.cloudName}" was not found: ${msg}`);
      if (!httpCode && /timeout|ETIMEDOUT|ECONN|ENOTFOUND|EAI_AGAIN/i.test(`${err?.code} ${msg}`)) throw classifyNetworkError(err, "Cloudinary");
      throw new TestStop("provider_error", `Cloudinary upload failed: ${msg}`);
    }
    checks.push({ name: "Upload test image", ok: true, detail: `Uploaded ${uploaded.public_id}.` });

    let retrieved = false;
    try {
      const r = await call("Cloudinary delivery", uploaded.secure_url);
      retrieved = r.ok && /^image\//.test(r.headers.get("content-type") || "");
      checks.push({ name: "Retrieve test image", ok: retrieved, detail: retrieved ? "Delivery URL returned the image." : `Delivery URL returned HTTP ${r.status}.` });
    } catch (err) {
      checks.push({ name: "Retrieve test image", ok: false, detail: err.message });
    }

    let cleaned = false;
    try {
      const del = await cloudinary.uploader.destroy(uploaded.public_id, { ...creds, invalidate: true, resource_type: "image", timeout: TIMEOUT_MS });
      cleaned = del?.result === "ok";
      checks.push({ name: "Delete test image", ok: cleaned, detail: cleaned ? "Test asset deleted." : `Cloudinary replied "${del?.result}".` });
    } catch (err) {
      checks.push({ name: "Delete test image", ok: false, detail: err?.message || "delete failed" });
    }

    if (!retrieved) throw new TestStop("resource_unavailable", "The test image uploaded but could not be retrieved from its delivery URL.");
    if (!cleaned) throw new TestStop("missing_permission", `Upload and retrieval worked, but the test asset ${uploaded.public_id} could not be deleted. Check the key's delete permission and remove it manually.`);
    return { message: `Cloudinary upload, retrieval, and cleanup succeeded on cloud "${values.cloudName}".` };
  });
}

// ------------------------------------------------------------------ Email (SMTP)

function testEmail(values, ctx) {
  return runChecks(async (checks) => {
    const host = process.env.SMTP_HOST || "smtp.gmail.com";
    const port = Number(process.env.SMTP_PORT) || 465;
    const transporter = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      auth: { user: values.user, pass: values.pass },
      connectionTimeout: TIMEOUT_MS,
      greetingTimeout: TIMEOUT_MS,
      socketTimeout: TIMEOUT_MS,
    });
    const to = ctx.admin.email;
    let info;
    try {
      info = await transporter.sendMail({
        from: values.from || values.user,
        to,
        subject: "KIMPC integration test email",
        text: `This is a test email sent from Admin > Integrations at ${new Date().toISOString()} to confirm the proposed SMTP settings. No action is needed.`,
      });
    } catch (err) {
      const code = String(err?.responseCode || err?.code || "");
      const msg = String(err?.response || err?.message || "").slice(0, 200);
      checks.push({ name: `SMTP send via ${host}:${port}`, ok: false, detail: msg });
      if (code === "EAUTH" || code === "535" || code === "534") throw new TestStop("rejected_credentials", `The SMTP server rejected the username or app password: ${msg}`);
      if (/ETIMEDOUT|ESOCKET|ECONNECTION|ECONNREFUSED|ENOTFOUND|EDNS|ETIMEOUT/.test(code)) throw classifyNetworkError(err, `SMTP server ${host}`);
      if (code.startsWith("5")) throw new TestStop("missing_permission", `The SMTP server refused to send from this account: ${msg}`);
      throw new TestStop("provider_error", `Sending the test email failed: ${msg}`);
    } finally {
      transporter.close();
    }
    const accepted = (info.accepted || []).map((a) => String(a).toLowerCase());
    if (!accepted.includes(String(to).toLowerCase())) {
      checks.push({ name: `SMTP send via ${host}:${port}`, ok: false, detail: `Recipient rejected: ${(info.rejected || []).join(", ")}` });
      throw new TestStop("provider_error", "The SMTP server did not accept the test recipient.");
    }
    checks.push({ name: `SMTP send via ${host}:${port}`, ok: true, detail: `Accepted by provider for ${to}.` });
    const resendFirst = (process.env.EMAIL_PROVIDER || "").toLowerCase() === "resend" && process.env.RESEND_API_KEY;
    return {
      message: `Accepted by provider: ${host} accepted the test email for ${to}. Delivery to the inbox is not confirmed; check your mailbox.` +
        (resendFirst ? " Note: EMAIL_PROVIDER=resend, so system emails try Resend before SMTP." : ""),
      extra: { delivery: "accepted" },
    };
  });
}

// ------------------------------------------------------------------ reCAPTCHA (browser + server)

function verifyRecaptchaResponse(values, token, ctx) {
  return runChecks(async (checks) => {
    if (!token) throw new TestStop("cancelled", "No reCAPTCHA response was produced. Verification is incomplete.");
    const body = new URLSearchParams({ secret: values.secretKey, response: token });
    if (ctx.remoteIp) body.set("remoteip", ctx.remoteIp);
    const r = await call("Google reCAPTCHA", "https://www.google.com/recaptcha/api/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    const codes = Array.isArray(r.data?.["error-codes"]) ? r.data["error-codes"] : [];
    if (!r.ok || !r.data) throw new TestStop("provider_error", `reCAPTCHA verification returned HTTP ${r.status}.`);
    if (!r.data.success) {
      checks.push({ name: "Server-side siteverify", ok: false, detail: codes.join(", ") || "success=false" });
      if (codes.includes("invalid-input-secret")) throw new TestStop("rejected_credentials", "Google rejected the Secret Key.");
      if (codes.includes("invalid-input-response")) throw new TestStop("rejected_credentials", "The Secret Key does not match the Site Key that produced this response.");
      if (codes.includes("timeout-or-duplicate")) throw new TestStop("timeout", "The reCAPTCHA response expired before it was verified. Run the test again.");
      throw new TestStop("provider_error", `reCAPTCHA verification failed: ${codes.join(", ") || "unknown reason"}.`);
    }
    checks.push({ name: "Browser challenge", ok: true, detail: "Fresh response generated with the proposed Site Key." });
    checks.push({ name: "Server-side siteverify", ok: true, detail: `Verified with the proposed Secret Key for host ${r.data.hostname || "unknown"}.` });
    return { message: `reCAPTCHA keys work together: a fresh response from this page verified successfully (hostname ${r.data.hostname || "unknown"}).` };
  });
}

// ------------------------------------------------------------------ Google OAuth (Sign-In & Calendar)

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

function base64url(buf) {
  return Buffer.from(buf).toString("base64url");
}

/** Builds the authorization request. The returned secrets stay on the server with the attempt. */
function buildOAuthStart(provider, values, ctx) {
  const state = base64url(crypto.randomBytes(32));
  const nonce = base64url(crypto.randomBytes(16));
  const codeVerifier = base64url(crypto.randomBytes(48));
  const challenge = base64url(crypto.createHash("sha256").update(codeVerifier).digest());
  const scope = provider === "calendar"
    ? "openid email https://www.googleapis.com/auth/calendar.events"
    : "openid email profile";
  const params = new URLSearchParams({
    client_id: values.clientId,
    redirect_uri: values.redirectUri,
    response_type: "code",
    scope,
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    access_type: "online",
    prompt: provider === "calendar" ? "consent select_account" : "select_account",
  });
  if (ctx.admin?.email) params.set("login_hint", ctx.admin.email);
  return { authUrl: `${GOOGLE_AUTH_URL}?${params}`, oauth: { state, nonce, codeVerifier } };
}

async function exchangeAndVerifyIdToken(values, query, oauth, checks) {
  if (query.error) {
    const err = String(query.error);
    checks.push({ name: "Google authorization", ok: false, detail: err });
    if (err === "access_denied") throw new TestStop("cancelled", "Google sign-in was cancelled or consent was denied. Verification is incomplete.");
    if (/redirect_uri/.test(err)) throw new TestStop("callback_mismatch", "Google reported a callback URL problem. Add the exact callback URL to the OAuth client's Authorized redirect URIs.");
    throw new TestStop("provider_error", `Google returned an authorization error: ${err}`);
  }
  if (!query.code) throw new TestStop("provider_error", "Google did not return an authorization code.");
  checks.push({ name: "Google authorization", ok: true, detail: "Authorization code received at the callback URL with matching state." });

  const tokenRes = await call("Google", GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: String(query.code),
      client_id: values.clientId,
      client_secret: values.clientSecret,
      redirect_uri: values.redirectUri,
      grant_type: "authorization_code",
      code_verifier: oauth.codeVerifier,
    }),
  });
  if (!tokenRes.ok || !tokenRes.data?.id_token) {
    const e = tokenRes.data?.error || `HTTP ${tokenRes.status}`;
    const desc = tokenRes.data?.error_description || "";
    checks.push({ name: "Code exchange", ok: false, detail: `${e}${desc ? `: ${desc}` : ""}` });
    if (e === "invalid_client" || e === "unauthorized_client") throw new TestStop("rejected_credentials", `Google rejected the Client ID / Client Secret pair (${e}).`);
    if (e === "redirect_uri_mismatch") throw new TestStop("callback_mismatch", "The callback URL does not match one registered on this OAuth client.");
    if (e === "invalid_grant") throw new TestStop("provider_error", "The authorization code expired or was already used. Run the test again.");
    throw new TestStop("provider_error", `Google token exchange failed: ${e}${desc ? ` (${desc})` : ""}`);
  }
  checks.push({ name: "Code exchange", ok: true, detail: "Client Secret accepted; tokens issued." });

  const { google } = require("googleapis");
  let payload;
  try {
    const ticket = await new google.auth.OAuth2(values.clientId).verifyIdToken({ idToken: tokenRes.data.id_token, audience: values.clientId });
    payload = ticket.getPayload() || {};
  } catch (err) {
    checks.push({ name: "ID token verification", ok: false, detail: err.message });
    if (/fetch|ENOTFOUND|ECONN|timeout/i.test(err.message)) throw classifyNetworkError(err, "Google certificate endpoint");
    throw new TestStop("rejected_credentials", `The ID token could not be verified for this Client ID: ${err.message}`);
  }
  if (payload.nonce !== oauth.nonce) {
    checks.push({ name: "ID token verification", ok: false, detail: "nonce mismatch" });
    throw new TestStop("provider_error", "The ID token nonce did not match this test. Run the test again.");
  }
  if (!payload.email || payload.email_verified === false) {
    checks.push({ name: "ID token verification", ok: false, detail: "No verified email in the identity response." });
    throw new TestStop("missing_permission", "Google did not return a verified email address. Make sure the email scope is allowed on the consent screen.");
  }
  checks.push({ name: "ID token verification", ok: true, detail: `Signed by Google for this Client ID; identity ${payload.email}.` });
  return { tokens: tokenRes.data, identity: payload };
}

function completeGoogleSignIn(values, query, oauth) {
  return runChecks(async (checks) => {
    const { identity } = await exchangeAndVerifyIdToken(values, query, oauth, checks);
    return { message: `Google Sign-In verified: ${identity.email} signed in through the proposed client and callback URL.` };
  });
}

function completeCalendar(values, query, oauth) {
  return runChecks(async (checks) => {
    const { tokens, identity } = await exchangeAndVerifyIdToken(values, query, oauth, checks);
    const granted = String(tokens.scope || "").split(/\s+/);
    if (!granted.includes("https://www.googleapis.com/auth/calendar.events")) {
      checks.push({ name: "calendar.events scope", ok: false, detail: "Not granted." });
      throw new TestStop("missing_permission", "The calendar.events permission was not granted. Tick the calendar checkbox on the consent screen, or add the scope to the OAuth consent screen.");
    }
    checks.push({ name: "calendar.events scope", ok: true, detail: "Granted." });

    const auth = { Authorization: `Bearer ${tokens.access_token}`, "Content-Type": "application/json" };
    const base = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
    try {
      const today = new Date().toISOString().slice(0, 10);
      const ins = await call("Google Calendar", base, {
        method: "POST",
        headers: auth,
        body: JSON.stringify({ summary: "KIMPC integration test (auto-deleted)", start: { date: today }, end: { date: today }, transparency: "transparent" }),
      });
      if (!ins.ok || !ins.data?.id) {
        const reason = ins.data?.error?.errors?.[0]?.reason || ins.data?.error?.status || `HTTP ${ins.status}`;
        const msg = ins.data?.error?.message || reason;
        checks.push({ name: "Create test event on primary calendar", ok: false, detail: msg });
        if (/accessNotConfigured|SERVICE_DISABLED/i.test(`${reason} ${msg}`)) throw new TestStop("missing_permission", "The Google Calendar API is not enabled in this OAuth client's Google Cloud project.");
        if (ins.status === 403 || ins.status === 401) throw new TestStop("missing_permission", `Google Calendar refused to create an event: ${msg}`);
        if (ins.status === 404) throw new TestStop("resource_unavailable", "The primary calendar was not found for this account.");
        throw new TestStop("provider_error", `Creating the test event failed: ${msg}`);
      }
      checks.push({ name: "Create test event on primary calendar", ok: true, detail: `Event ${ins.data.id} created for ${identity.email}.` });

      const del = await call("Google Calendar", `${base}/${encodeURIComponent(ins.data.id)}`, { method: "DELETE", headers: auth });
      const deleted = del.status === 204 || del.status === 200;
      checks.push({ name: "Delete test event", ok: deleted, detail: deleted ? "Test event removed." : `HTTP ${del.status}` });
      if (!deleted) throw new TestStop("missing_permission", "The test event was created but could not be deleted. Remove it manually and check permissions.");
    } finally {
      // Tokens are only needed for the test; revoke them (best effort).
      fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(tokens.access_token)}`, { method: "POST", signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => {});
    }
    return {
      message: `Google Calendar verified for ${identity.email}: created and deleted an event on the primary calendar. Managers who linked their calendar with a different OAuth client must reconnect after activation.`,
    };
  });
}

// ------------------------------------------------------------------ dispatch

const DIRECT = {
  facebook: testFacebook,
  weather: testWeather,
  ors: testOrs,
  ocrSpace: testOcrSpace,
  oneSignal: testOneSignal,
  cloudinary: testCloudinary,
  email: testEmail,
};

module.exports = {
  TIMEOUT_MS,
  runDirectTest: (provider, values, ctx) => DIRECT[provider](values, ctx),
  hasDirectTest: (provider) => Boolean(DIRECT[provider]),
  buildOAuthStart,
  completeOAuth: (provider, values, query, oauth) =>
    provider === "calendar" ? completeCalendar(values, query, oauth) : completeGoogleSignIn(values, query, oauth),
  verifyRecaptchaResponse,
  result,
};
