const { requireIntegrationApproval } = require("../services/integrationApproval");
/**
 * Admin "Test & Save" flow for integration credentials.
 *
 *   GET  /admin/integrations/config                       state of every provider (secrets masked)
 *   POST /admin/integrations/:provider/tests              start a test of proposed values
 *   GET  /admin/integrations/:provider/tests/:id          poll a test (OAuth tests finish in a popup)
 *   POST /admin/integrations/:provider/tests/:id/recaptcha   finish a reCAPTCHA test with a fresh token
 *   POST /admin/integrations/:provider/tests/:id/cancel   abandon a test
 *   POST /admin/integrations/:provider/activate           activate the exact values a passed test used
 *   POST /admin/integrations/:provider/use-default        switch back to the server environment config
 *   GET  /admin/integrations/oauth/callback               Google redirect target for Sign-In tests
 *
 * Candidates never become active without a passed test bound (by keyed fingerprint) to the same
 * values, and activation is a compare-and-swap on the provider's config version.
 */
const express = require("express");
const crypto = require("crypto");
const registry = require("../services/integrationRegistry");
const integrationConfig = require("../services/integrationConfig");
const testers = require("../services/integrationTesters");
const secretBox = require("../services/secretBox");
const { logAudit } = require("../services/auditLogger");
const { fail, requireAdmin, getSystemSetting } = require("./routeHelpers");

const router = express.Router();

const TEST_TTL_MS = 10 * 60 * 1000;
const tests = new Map(); // testId -> attempt
const testIdByState = new Map(); // oauth state -> testId
const latestTestByProvider = new Map(); // provider -> testId (newer tests supersede older ones)

// Abandoned attempts (and the candidate secrets they hold) are removed after TEST_TTL_MS.
function sweep() {
  const now = Date.now();
  for (const [id, t] of tests) {
    if (t.expiresAt <= now) {
      if (t.status === "pending") t.status = "incomplete";
      dropAttempt(id);
    }
  }
}
setInterval(sweep, 60 * 1000).unref();

function dropAttempt(id) {
  const t = tests.get(id);
  if (!t) return;
  t.candidate = null;
  if (t.oauth?.state) testIdByState.delete(t.oauth.state);
  tests.delete(id);
  if (latestTestByProvider.get(t.provider) === id) latestTestByProvider.delete(t.provider);
}

function publicTest(t) {
  return {
    id: t.id,
    provider: t.provider,
    status: t.status,
    kind: t.kind,
    expectedVersion: t.expectedVersion,
    startedAt: new Date(t.createdAt).toISOString(),
    expiresAt: new Date(t.expiresAt).toISOString(),
    result: t.result || null,
    superseded: latestTestByProvider.get(t.provider) !== t.id,
  };
}

/** Replaces any occurrence of the candidate's secret values in a provider-supplied message. */
function redact(text, provider, values) {
  let out = String(text || "");
  for (const f of registry.getProvider(provider).fields) {
    const v = values?.[f.name];
    if (f.secret && v && v.length >= 4) out = out.split(v).join("[REDACTED]");
  }
  return out;
}

function redactResult(res, provider, values) {
  if (!res) return res;
  return {
    ...res,
    message: redact(res.message, provider, values),
    checks: (res.checks || []).map((c) => ({ ...c, detail: redact(c.detail, provider, values) })),
  };
}

function providerParam(req, res) {
  const id = String(req.params.provider || "");
  if (!registry.getProvider(id)) {
    fail(res, 404, "Unknown integration.");
    return null;
  }
  return id;
}

/**
 * Builds the full candidate from submitted values. A blank secret field means "keep the secret
 * that is saved in the current custom configuration" so admins never need to see it.
 */
async function resolveCandidate(provider, submitted) {
  const p = registry.getProvider(provider);
  const active = await integrationConfig.getActiveConfig(provider);
  const input = {};
  const keptSecrets = [];
  for (const f of p.fields) {
    const raw = typeof submitted?.[f.name] === "string" ? submitted[f.name] : "";
    if (f.secret && !raw.trim() && active.mode === "custom" && active.values[f.name]) {
      input[f.name] = active.values[f.name];
      keptSecrets.push(f.name);
    } else {
      input[f.name] = raw;
    }
  }
  const { values, errors } = registry.validateCandidate(provider, input);
  return { values, errors, keptSecrets };
}

function adminCtx(req) {
  return { admin: { id: String(req.admin._id || req.admin.id), email: req.admin.email, role: req.admin.role } };
}

async function audit(req, { action, provider, details, status, actorEmail, actorRole }) {
  await logAudit({
    action,
    module: "Integrations",
    actorEmail: actorEmail || req?.admin?.email,
    actorRole: actorRole || req?.admin?.role || "admin",
    affectedRecord: `Integration: ${registry.getProvider(provider)?.label || provider}`,
    details,
    status,
    req,
  });
}

const STATUS_FOR_AUDIT = { passed: "Success", failed: "Failed", incomplete: "Failed" };

async function finishAttempt(t, res, req) {
  t.result = redactResult(res, t.provider, t.candidate);
  t.status = res.status;
  t.finishedAt = Date.now();
  if (t.status !== "passed") t.candidate = null; // failed candidates are not kept
  await integrationConfig.recordTest(t.provider, {
    status: t.status,
    category: t.result.category,
    message: t.result.message,
    testedAt: new Date(t.finishedAt).toISOString(),
    testedBy: t.adminEmail,
    delivery: t.result.delivery || null,
  });
  await audit(req, {
    action: "INTEGRATION_TESTED",
    provider: t.provider,
    actorEmail: t.adminEmail,
    actorRole: t.adminRole,
    details: `Tested proposed ${registry.getProvider(t.provider).label} settings: ${t.status} (${t.result.category}). ${t.result.message}`,
    status: STATUS_FOR_AUDIT[t.status] || "Failed",
  });
}

function allowedReturnOrigin(origin) {
  const toOrigin = (u) => {
    try {
      return new URL(u).origin;
    } catch {
      return null;
    }
  };
  const allowed = new Set([process.env.APP_BASE_URL, "http://localhost:5173", "http://127.0.0.1:5173"].map(toOrigin).filter(Boolean));
  const o = toOrigin(origin);
  return o && allowed.has(o) ? o : toOrigin(process.env.APP_BASE_URL) || null;
}

// ---------------------------------------------------------------- read

router.get("/admin/integrations/config", requireAdmin, async (req, res) => {
  try {
    const providers = {};
    for (const id of registry.PROVIDER_IDS) {
      const state = await integrationConfig.publicState(id);
      const p = registry.getProvider(id);
      state.enabled = Boolean(await getSystemSetting(p.enabledKey, id === "recaptcha" ? process.env.RECAPTCHA_ENABLED !== "false" : true));
      providers[id] = state;
    }
    res.json({ ok: true, providers });
  } catch (err) {
    console.error("[integrations] Failed to load configuration:", err.message);
    fail(res, 500, "Could not load integration settings.");
  }
});

// ---------------------------------------------------------------- start a test

router.post("/admin/integrations/:provider/tests", requireAdmin, async (req, res) => {
  const provider = providerParam(req, res);
  if (!provider) return;
  const p = registry.getProvider(provider);
  const expectedVersion = Number(req.body?.expectedVersion);
  if (!Number.isInteger(expectedVersion)) return fail(res, 400, "expectedVersion is required. Reload the page and try again.");

  try {
    const state = await integrationConfig.getState(provider, { fresh: true });
    if (state.version !== expectedVersion) {
      return res.status(409).json({ error: "These settings were changed since you loaded the page. Reload and test again.", code: "VERSION_CONFLICT" });
    }

    const { values, errors } = await resolveCandidate(provider, req.body?.values);
    if (Object.keys(errors).length) {
      await integrationConfig.recordTest(provider, {
        status: "failed",
        category: "invalid_format",
        message: Object.values(errors)[0],
        testedAt: new Date().toISOString(),
        testedBy: req.admin.email,
      });
      await audit(req, { action: "INTEGRATION_TESTED", provider, details: `Proposed ${p.label} settings failed validation before contacting the provider: ${Object.values(errors).join(" ")}`, status: "Failed" });
      return res.status(400).json({ error: "Fix the highlighted fields before testing.", fieldErrors: errors, code: "INVALID_FORMAT" });
    }

    // A newer test supersedes older ones; their results can no longer be activated.
    const previousId = latestTestByProvider.get(provider);
    if (previousId && tests.get(previousId)?.status === "pending") {
      const prev = tests.get(previousId);
      prev.status = "incomplete";
      prev.result = testers.result("cancelled", "Superseded by a newer test.");
      dropAttempt(previousId);
    }

    const id = crypto.randomBytes(16).toString("hex");
    const ctx = adminCtx(req);
    const t = {
      id,
      provider,
      kind: p.testKind,
      adminId: ctx.admin.id,
      adminEmail: ctx.admin.email,
      adminRole: ctx.admin.role,
      fingerprint: secretBox.fingerprint(provider, values),
      expectedVersion,
      candidate: values, // held in memory only, for at most TEST_TTL_MS
      status: "pending",
      result: null,
      createdAt: Date.now(),
      expiresAt: Date.now() + TEST_TTL_MS,
      returnOrigin: allowedReturnOrigin(req.get("origin") || req.body?.returnOrigin),
    };
    tests.set(id, t);
    latestTestByProvider.set(provider, id);

    if (p.testKind === "oauth") {
      const { authUrl, oauth } = testers.buildOAuthStart(provider, values, ctx);
      t.oauth = oauth;
      testIdByState.set(oauth.state, id);
      await audit(req, { action: "INTEGRATION_TEST_STARTED", provider, details: `Started interactive Google OAuth test for proposed ${p.label} settings.`, status: "Success" });
      return res.json({ ok: true, test: publicTest(t), action: { type: "oauth", authUrl } });
    }

    if (p.testKind === "recaptcha") {
      await audit(req, { action: "INTEGRATION_TEST_STARTED", provider, details: `Started interactive reCAPTCHA test for proposed ${p.label} settings.`, status: "Success" });
      return res.json({ ok: true, test: publicTest(t), action: { type: "recaptcha", siteKey: values.siteKey } });
    }

    const out = await testers.runDirectTest(provider, values, ctx);
    if (tests.get(id) !== t) {
      // Superseded while running: do not report a result that can no longer be activated.
      return res.status(409).json({ error: "A newer test replaced this one.", code: "SUPERSEDED" });
    }
    await finishAttempt(t, out, req);
    return res.json({ ok: true, test: publicTest(t) });
  } catch (err) {
    console.error(`[integrations] Test of ${provider} failed unexpectedly:`, err.message);
    return fail(res, 500, "The test could not be run. Nothing was changed.");
  }
});

function ownedTest(req, res, provider) {
  const t = tests.get(String(req.params.id || ""));
  if (!t || t.provider !== provider || t.adminId !== String(req.admin._id || req.admin.id)) {
    fail(res, 404, "Test not found or expired. Run the test again.");
    return null;
  }
  return t;
}

router.get("/admin/integrations/:provider/tests/:id", requireAdmin, (req, res) => {
  const provider = providerParam(req, res);
  if (!provider) return;
  const t = ownedTest(req, res, provider);
  if (!t) return;
  res.json({ ok: true, test: publicTest(t) });
});

router.post("/admin/integrations/:provider/tests/:id/cancel", requireAdmin, async (req, res) => {
  const provider = providerParam(req, res);
  if (!provider) return;
  const t = ownedTest(req, res, provider);
  if (!t) return;
  if (t.status === "pending") {
    const reason = String(req.body?.reason || "cancelled");
    const message = reason === "timeout"
      ? "The interactive test was not completed in time. Verification is incomplete; the current settings were kept."
      : reason === "changed"
      ? "The proposed settings were edited during the test, so this result was discarded."
      : "The test was cancelled before it finished. Verification is incomplete; the current settings were kept.";
    await finishAttempt(t, testers.result(reason === "timeout" ? "timeout" : "cancelled", message), req);
  }
  const view = publicTest(t);
  dropAttempt(t.id);
  res.json({ ok: true, test: view });
});

router.post("/admin/integrations/:provider/tests/:id/recaptcha", requireAdmin, async (req, res) => {
  const provider = providerParam(req, res);
  if (!provider) return;
  const t = ownedTest(req, res, provider);
  if (!t) return;
  if (t.kind !== "recaptcha") return fail(res, 400, "This test does not use reCAPTCHA.");
  if (t.status !== "pending" || !t.candidate) return fail(res, 409, "This test already finished. Run it again.");
  t.status = "running";
  try {
    const out = await testers.verifyRecaptchaResponse(t.candidate, String(req.body?.token || ""), { remoteIp: req.ip });
    await finishAttempt(t, out, req);
    res.json({ ok: true, test: publicTest(t) });
  } catch (err) {
    t.status = "pending";
    console.error("[integrations] reCAPTCHA test error:", err.message);
    fail(res, 500, "The reCAPTCHA test could not be completed.");
  }
});

// ---------------------------------------------------------------- OAuth callback (Google)

function callbackPage(res, { ok, title, message, testId, origin }) {
  const safe = (s) => String(s || "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const payload = JSON.stringify({ type: "kimpc-integration-test", testId: testId || null }).replace(/</g, "\\u003c");
  const target = JSON.stringify(origin || "").replace(/</g, "\\u003c");
  res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'");
  res.status(200).send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${safe(title)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:480px;margin:15vh auto;padding:0 16px;color:#0f172a}h1{font-size:1.15rem;color:${ok ? "#15803d" : "#b91c1c"}}p{color:#475569;line-height:1.5}</style></head>
<body><h1>${safe(title)}</h1><p>${safe(message)}</p><p>You can close this window and return to Admin &gt; Integrations.</p>
<script>try{if(window.opener&&${target}){window.opener.postMessage(${payload},${target});}}catch(e){}setTimeout(function(){window.close()},1500);</script></body></html>`);
}

/**
 * Completes an OAuth integration test. Used by the admin callback route and by
 * /api/calendar/callback when the state belongs to a test. Returns false if the state is unknown.
 */
async function handleOAuthTestCallback(req, res) {
  const state = String(req.query.state || "");
  const testId = testIdByState.get(state);
  if (!testId) return false;
  testIdByState.delete(state); // single use
  const t = tests.get(testId);
  if (!t || t.status !== "pending" || !t.candidate || !t.oauth || t.oauth.state !== state) {
    callbackPage(res, { ok: false, title: "Test expired", message: "This test is no longer active. Start the test again from the admin page." });
    return true;
  }
  if (t.expiresAt <= Date.now()) {
    await finishAttempt(t, testers.result("timeout", "The OAuth test expired before Google returned. Verification is incomplete."), null);
    callbackPage(res, { ok: false, title: "Test expired", message: "The test took too long. Start it again.", testId: t.id, origin: t.returnOrigin });
    return true;
  }
  t.status = "running";
  const out = await testers.completeOAuth(t.provider, t.candidate, req.query, t.oauth);
  t.oauth = null;
  await finishAttempt(t, out, null);
  callbackPage(res, {
    ok: out.status === "passed",
    title: out.status === "passed" ? "Test passed" : out.status === "incomplete" ? "Test incomplete" : "Test failed",
    message: t.result.message,
    testId: t.id,
    origin: t.returnOrigin,
  });
  return true;
}

router.get(registry.OAUTH_TEST_CALLBACK_PATH.replace(/^\/api/, ""), async (req, res) => {
  try {
    const handled = await handleOAuthTestCallback(req, res);
    if (!handled) callbackPage(res, { ok: false, title: "Unknown or expired test", message: "This sign-in response does not match an active integration test." });
  } catch (err) {
    console.error("[integrations] OAuth test callback error:", err.message);
    callbackPage(res, { ok: false, title: "Test failed", message: "The test could not be completed. Nothing was changed." });
  }
});

// ---------------------------------------------------------------- activate / default

router.post("/admin/integrations/:provider/activate", requireAdmin, requireIntegrationApproval, async (req, res) => {
  const provider = providerParam(req, res);
  if (!provider) return;
  const p = registry.getProvider(provider);
  const t = tests.get(String(req.body?.testId || ""));
  const expectedVersion = Number(req.body?.expectedVersion);

  const reject = async (status, code, error) => {
    await audit(req, { action: "INTEGRATION_ACTIVATION_REJECTED", provider, details: `Activation of custom ${p.label} settings refused: ${error}`, status: "Failed" });
    return res.status(status).json({ error, code });
  };

  if (!t || t.provider !== provider || t.adminId !== String(req.admin._id || req.admin.id)) {
    return reject(404, "TEST_NOT_FOUND", "No matching test found. Run Test & Save again.");
  }
  if (latestTestByProvider.get(provider) !== t.id) return reject(409, "SUPERSEDED", "A newer test replaced this one. Run Test & Save again.");
  if (t.status !== "passed" || !t.candidate) return reject(409, "NOT_PASSED", "Only a passed test can be activated.");
  if (t.activated) return reject(409, "ALREADY_ACTIVATED", "This test result was already used.");
  if (t.expiresAt <= Date.now()) return reject(409, "EXPIRED", "The test result expired. Run Test & Save again.");
  if (expectedVersion !== t.expectedVersion) return reject(409, "VERSION_CONFLICT", "The settings changed since the test started. Run Test & Save again.");

  const { values, errors } = await resolveCandidate(provider, req.body?.values);
  if (Object.keys(errors).length || secretBox.fingerprint(provider, values) !== t.fingerprint) {
    return reject(409, "CANDIDATE_CHANGED", "The fields changed after the test. Run Test & Save again with the current values.");
  }

  t.activated = true; // claim before the async write so a double submit cannot reuse it
  try {
    await integrationConfig.activateCustom(provider, {
      values: t.candidate,
      expectedVersion: t.expectedVersion,
      actor: req.admin.email,
      testSummary: t.result?.message,
    });
  } catch (err) {
    t.activated = false;
    if (err.code === "VERSION_CONFLICT") return reject(409, "VERSION_CONFLICT", err.message);
    console.error(`[integrations] Activation of ${provider} failed:`, err.message);
    return fail(res, 500, "Could not activate the settings. The previous settings are still active.");
  }
  dropAttempt(t.id);
  await audit(req, { action: "INTEGRATION_ACTIVATED", provider, details: `Activated tested custom ${p.label} settings (credentials redacted).`, status: "Success" });
  const state = await integrationConfig.publicState(provider);
  res.json({ ok: true, provider: state, message: `${p.label} now uses your custom settings.` });
});

router.post("/admin/integrations/:provider/use-default", requireAdmin, requireIntegrationApproval, async (req, res) => {
  const provider = providerParam(req, res);
  if (!provider) return;
  const p = registry.getProvider(provider);
  const expectedVersion = Number(req.body?.expectedVersion);
  if (!Number.isInteger(expectedVersion)) return fail(res, 400, "expectedVersion is required. Reload the page and try again.");
  try {
    await integrationConfig.switchToDefault(provider, { expectedVersion, actor: req.admin.email });
  } catch (err) {
    if (err.code === "VERSION_CONFLICT") return res.status(409).json({ error: err.message, code: "VERSION_CONFLICT" });
    console.error(`[integrations] Switching ${provider} to default failed:`, err.message);
    return fail(res, 500, "Could not switch to the default settings.");
  }
  const latest = latestTestByProvider.get(provider);
  if (latest) dropAttempt(latest);
  await audit(req, { action: "INTEGRATION_DEFAULT_RESTORED", provider, details: `Switched ${p.label} back to the server default configuration.`, status: "Success" });
  const state = await integrationConfig.publicState(provider);
  res.json({ ok: true, provider: state, message: `${p.label} now uses the default server configuration.` });
});

// Saving credentials without a provider test is no longer possible.
router.all(["/admin/api-keys", "/admin/api-keys/*splat", "/admin/integrations/keys", "/admin/integrations/keys/*splat"], requireAdmin, (req, res) => {
  res.status(410).json({ error: "This endpoint was replaced. Use Test & Save in Admin > Integrations.", code: "GONE" });
});

module.exports = router;
module.exports.handleOAuthTestCallback = handleOAuthTestCallback;
module.exports._tests = tests;
