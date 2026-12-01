// Integration "Test & Save": provider tests gate activation, failures keep the active config,
// activation is bound to the tested values and config version, secrets stay encrypted and masked.
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-".padEnd(48, "x");
const DEFAULT_WEATHER = "defaultweatherkey0000000000000a"; // 31 chars
// The integration validators only accept Google-shaped credentials. Fixtures are generated at
// run time so the repository never contains a credential-looking literal (these are not real).
const pick = (n, chars) => Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
const fakeGoogleId = () => pick(12, "0123456789") + "-" + pick(32, "abcdefghijklmnopqrstuvwxyz0123456789") + ".apps.googleusercontent.com";
const fakeGoogleSecret = () => "GOCSPX-" + pick(28, "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-");
const DEFAULT_GOOGLE_ID = fakeGoogleId();
const DEFAULT_GOOGLE_SECRET = fakeGoogleSecret();
process.env.DEFAULT_WEATHER_API_KEY = DEFAULT_WEATHER;
process.env.DEFAULT_GOOGLE_CLIENT_ID = DEFAULT_GOOGLE_ID;
process.env.DEFAULT_GOOGLE_CLIENT_SECRET = DEFAULT_GOOGLE_SECRET;
process.env.SERVER_PUBLIC_URL = "http://localhost:3000";
process.env.INTEGRATION_ENV_MIRROR = "off"; // never write the real server/.env from tests

const { test, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const bcrypt = require("bcryptjs");
let developerMail;
require("../services/mailer").sendDeveloperIntegrationAuthEmail = async (mail) => {
  developerMail = mail;
  return { sent: true };
};
process.env.SYSTEM_DEVELOPER_EMAIL = "developer@test.local";

const app = require("../app");
const { Account } = require("../models");
const SystemSetting = require("../models/SystemSetting");
const { generateUserToken } = require("../routes/routeHelpers");
const integrationConfig = require("../services/integrationConfig");
const { getEffectiveWeatherKey, getEffectiveGoogleKeys, getAcceptedGoogleClientIds } = require("../services/apiKeyManager");

const GOOD_KEY = "goodweatherkey00000000000000ab"; // 30 chars
const BAD_KEY = "badweatherkey000000000000000ab";
const SLOW_KEY = "slowweatherkey00000000000000ab";

let replSet;
let adminToken;
let memberToken;
const realFetch = global.fetch;
let fetchCalls = [];

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
});

after(async () => {
  global.fetch = realFetch;
  await mongoose.disconnect();
  await replSet.stop();
});

beforeEach(async () => {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
  integrationConfig._clearCache();
  const admin = await Account.create({ fullName: "Adm", email: "adm@test.local", passwordHash: "x", role: "admin" });
  const member = await Account.create({ fullName: "Mem", email: "mem@test.local", passwordHash: "x", role: "member" });
  adminToken = generateUserToken(admin);
  memberToken = generateUserToken(member);
  fetchCalls = [];
  global.fetch = fakeFetch;
});

afterEach(() => {
  global.fetch = realFetch;
});

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

// Simulated provider APIs.
async function fakeFetch(url, opts = {}) {
  const u = String(url);
  fetchCalls.push(u);
  if (u.startsWith("https://api.weatherapi.com/")) {
    const key = new URL(u).searchParams.get("key");
    if (key === SLOW_KEY) {
      const err = new Error("The operation was aborted due to timeout");
      err.name = "TimeoutError";
      throw err;
    }
    if (key === GOOD_KEY || key === DEFAULT_WEATHER) {
      return jsonResponse(200, { location: { name: "Kalilangan" }, current: { temp_c: 24, condition: { text: "Cloudy" } } });
    }
    return jsonResponse(401, { error: { code: 2006, message: "API key provided is invalid" } });
  }
  if (u === "https://oauth2.googleapis.com/token") {
    const body = new URLSearchParams(String(opts.body));
    if (body.get("client_secret") !== CUSTOM_SECRET) return jsonResponse(401, { error: "invalid_client" });
    return jsonResponse(200, { id_token: "fake.id.token", access_token: "at", scope: "openid email" });
  }
  throw new Error(`Unexpected fetch in test: ${u}`);
}

const auth = (r, token = adminToken) => r.set("Authorization", `Bearer ${token}`);

async function config(provider) {
  const res = await auth(request(app).get("/api/admin/integrations/config"));
  assert.equal(res.status, 200);
  return res.body.providers[provider];
}

async function startTest(provider, values, expectedVersion) {
  return auth(request(app).post(`/api/admin/integrations/${provider}/tests`)).send({ values, expectedVersion });
}

async function activate(provider, testId, values, expectedVersion) {
  return approvedChange(`/admin/integrations/${provider}/activate`, { testId, values, expectedVersion });
}

async function approvedChange(endpoint, change) {
  const approvalId = require("crypto").randomUUID();
  const action = require("../services/integrationApproval").fingerprint(endpoint, change);
  await SystemSetting.create({ key: "dev_auth_req:" + approvalId, value: {
    action, adminEmail: "adm@test.local", tokenVersion: 0, expiresAt: Date.now() + 60_000, status: "APPROVED",
  } });
  return auth(request(app).post("/api" + endpoint)).send({ ...change, approvalId });
}

test("admin integration writes require a matching, single-use approval", async () => {
  const path = "/admin/settings/weather";
  await auth(request(app).post("/api" + path)).send({ enabled: false }).expect(403);
  const approvalId = require("crypto").randomUUID();
  await SystemSetting.create({ key: "dev_auth_req:" + approvalId, value: {
    action: require("../services/integrationApproval").fingerprint(path, { enabled: false }),
    adminEmail: "adm@test.local", tokenVersion: 0, expiresAt: Date.now() + 60_000, status: "APPROVED",
  } });
  await auth(request(app).post("/api" + path)).send({ enabled: true, approvalId }).expect(403);
  await auth(request(app).post("/api" + path)).send({ enabled: false, approvalId }).expect(200);
  await auth(request(app).post("/api" + path)).send({ enabled: false, approvalId }).expect(403);
});

test("developer email link requires confirmation and a verified PIN", async () => {
  const pin = "523918";
  await Account.updateOne({ email: "adm@test.local" }, { adminPinHash: await bcrypt.hash(pin, 4) });
  const endpoint = "/admin/settings/weather";
  const payload = { endpoint, change: { enabled: false } };
  await auth(request(app).post("/api/admin/integrations/dev-auth/request")).send(payload).expect(403);
  const verified = await auth(request(app).post("/api/admin/pin-verifications")).send({ pin }).expect(200);
  const created = await auth(request(app).post("/api/admin/integrations/dev-auth/request"))
    .send({ ...payload, pinProof: verified.body.deleteToken }).expect(200);
  const link = new URL(developerMail.authorizeUrl);
  await request(app).get(link.pathname + link.search).expect(200);
  const change = () => auth(request(app).post("/api" + endpoint)).send({ ...payload.change, approvalId: created.body.requestId });
  await change().expect(403);
  await request(app).post(link.pathname).type("form").send({ token: link.searchParams.get("token") }).expect(200);
  await change().expect(200);
});

test("PIN lockout survives across verification and change requests", async () => {
  const pin = "523918";
  await Account.updateOne({ email: "adm@test.local" }, { adminPinHash: await bcrypt.hash(pin, 4) });
  const verify = (attempt) => auth(request(app).post("/api/admin/pin-verifications")).send({ pin: attempt });
  for (let i = 0; i < 4; i++) await verify("827314").expect(400);
  await verify("827314").expect(429);
  await verify(pin).expect(429);
  await auth(request(app).post("/api/admin/pin-changes"))
    .send({ currentPin: pin, newPin: "758321", confirmPin: "758321" }).expect(429);
});

test("archive approval belongs to the issuing admin and records are preserved", async () => {
  const pin = "523918";
  await Account.updateOne({ email: "adm@test.local" }, { adminPinHash: await bcrypt.hash(pin, 4) });
  const other = await Account.create({ fullName: "Other admin", email: "other-admin@test.local", passwordHash: "x", role: "admin" });
  const booking = await require("../models/Application").create({
    memberName: "Member", memberEmail: "mem@test.local", equipment: "Tractor", startDate: "2099-01-01", endDate: "2099-01-02",
  });
  const proof = await auth(request(app).post("/api/admin/pin-verifications")).send({ pin, targetEmail: "mem@test.local" }).expect(200);
  const archive = (token) => auth(request(app).delete("/api/accounts/mem%40test.local"), token).send({ deleteToken: proof.body.deleteToken });
  await archive(generateUserToken(other)).expect(403);
  await archive(adminToken).expect(200);
  assert.equal((await Account.findOne({ email: "mem@test.local" })).isArchived, true);
  assert.ok(await require("../models/Application").exists({ _id: booking.id }));
  await auth(request(app).delete("/api/admin/audit-logs")).expect(200);
  assert.ok(await require("../models/AuditLog").exists({ action: "ACCOUNT_ARCHIVED", isArchived: true }));
});

test("non-admins cannot read or test integrations", async () => {
  const r1 = await auth(request(app).get("/api/admin/integrations/config"), memberToken);
  assert.equal(r1.status, 403);
  const r2 = await auth(request(app).post("/api/admin/integrations/weather/tests"), memberToken).send({ values: { apiKey: GOOD_KEY }, expectedVersion: 1 });
  assert.equal(r2.status, 403);
  const r3 = await request(app).post("/api/admin/integrations/weather/use-default").send({ expectedVersion: 1 });
  assert.equal(r3.status, 401);
});

test("config view masks secrets and never returns them", async () => {
  const w = await config("weather");
  assert.equal(w.mode, "default");
  assert.equal(w.version, 1);
  assert.ok(w.defaults.apiKey.startsWith("••••"));
  const res = await auth(request(app).get("/api/admin/integrations/config"));
  assert.ok(!JSON.stringify(res.body).includes(DEFAULT_WEATHER));
  assert.ok(!JSON.stringify(res.body).includes(DEFAULT_GOOGLE_SECRET));
});

test("incomplete or malformed fields are rejected before contacting the provider", async () => {
  const res = await startTest("weather", { apiKey: "short" }, 1);
  assert.equal(res.status, 400);
  assert.equal(res.body.code, "INVALID_FORMAT");
  assert.ok(res.body.fieldErrors.apiKey);
  const empty = await startTest("weather", { apiKey: "" }, 1);
  assert.equal(empty.status, 400);
  assert.equal(fetchCalls.length, 0);
  assert.equal((await config("weather")).lastTest.category, "invalid_format");
});

test("rejected credentials fail and keep the current settings active", async () => {
  const res = await startTest("weather", { apiKey: BAD_KEY }, 1);
  assert.equal(res.status, 200);
  assert.equal(res.body.test.status, "failed");
  assert.equal(res.body.test.result.category, "rejected_credentials");
  const act = await activate("weather", res.body.test.id, { apiKey: BAD_KEY }, 1);
  assert.equal(act.status, 409);
  assert.equal((await getEffectiveWeatherKey()).key, DEFAULT_WEATHER);
  assert.equal((await config("weather")).mode, "default");
});

test("a timeout is reported as incomplete and cannot be activated", async () => {
  const res = await startTest("weather", { apiKey: SLOW_KEY }, 1);
  assert.equal(res.body.test.status, "incomplete");
  assert.equal(res.body.test.result.category, "timeout");
  const act = await activate("weather", res.body.test.id, { apiKey: SLOW_KEY }, 1);
  assert.equal(act.status, 409);
  assert.equal((await config("weather")).mode, "default");
});

test("a passed test activates exactly once and the next operation uses the new key", async () => {
  const res = await startTest("weather", { apiKey: GOOD_KEY }, 1);
  assert.equal(res.body.test.status, "passed");
  // Still default until activation.
  assert.equal((await getEffectiveWeatherKey()).key, DEFAULT_WEATHER);

  const [a, b] = await Promise.all([
    activate("weather", res.body.test.id, { apiKey: GOOD_KEY }, 1),
    activate("weather", res.body.test.id, { apiKey: GOOD_KEY }, 1),
  ]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [200, 409]);

  const w = await config("weather");
  assert.equal(w.mode, "custom");
  assert.equal(w.version, 2);
  assert.ok(w.lastSuccessAt);
  assert.equal((await getEffectiveWeatherKey()).key, GOOD_KEY);
  assert.equal(process.env.WEATHER_API_KEY, GOOD_KEY);

  // Stored encrypted, never in plaintext.
  const raw = JSON.stringify(await SystemSetting.find().lean());
  assert.ok(!raw.includes(GOOD_KEY));
  assert.ok(raw.includes("enc:v1:"));
});

test("changing the fields after a test requires a new test", async () => {
  const res = await startTest("weather", { apiKey: GOOD_KEY }, 1);
  assert.equal(res.body.test.status, "passed");
  const act = await activate("weather", res.body.test.id, { apiKey: "otherweatherkey0000000000000ab" }, 1);
  assert.equal(act.status, 409);
  assert.equal(act.body.code, "CANDIDATE_CHANGED");
  assert.equal((await config("weather")).mode, "default");
});

test("a newer test supersedes an older passed one", async () => {
  const first = await startTest("weather", { apiKey: GOOD_KEY }, 1);
  await startTest("weather", { apiKey: BAD_KEY }, 1);
  const act = await activate("weather", first.body.test.id, { apiKey: GOOD_KEY }, 1);
  assert.equal(act.status, 409);
  assert.equal(act.body.code, "SUPERSEDED");
});

test("a concurrent configuration change blocks a stale activation", async () => {
  const res = await startTest("weather", { apiKey: GOOD_KEY }, 1);
  // Another admin switches the integration (version 1 -> 2) while the first result is pending.
  const sw = await approvedChange("/admin/integrations/weather/use-default", { expectedVersion: 1 });
  assert.equal(sw.status, 200);
  // Switching discards pending results (404) and bumps the version (409 if it were still held).
  const act = await activate("weather", res.body.test.id, { apiKey: GOOD_KEY }, 1);
  assert.ok([404, 409].includes(act.status));
  assert.equal((await config("weather")).mode, "default");
  // Stale version on start is rejected too.
  const stale = await startTest("weather", { apiKey: GOOD_KEY }, 1);
  assert.equal(stale.status, 409);
});

test("Use Default switches back explicitly and blank secrets keep the saved custom secret", async () => {
  const res = await startTest("weather", { apiKey: GOOD_KEY }, 1);
  await activate("weather", res.body.test.id, { apiKey: GOOD_KEY }, 1);

  // Re-test with the secret left blank: reuses the saved custom key without the UI seeing it.
  const again = await startTest("weather", { apiKey: "" }, 2);
  assert.equal(again.body.test.status, "passed");

  const sw = await approvedChange("/admin/integrations/weather/use-default", { expectedVersion: 2 });
  assert.equal(sw.status, 200);
  assert.equal(sw.body.provider.mode, "default");
  assert.equal(sw.body.provider.custom, null);
  assert.equal((await getEffectiveWeatherKey()).key, DEFAULT_WEATHER);
});

test("legacy plaintext custom keys migrate into encrypted storage and stay active", async () => {
  await SystemSetting.create({ key: "customWeatherApiKey", value: GOOD_KEY });
  integrationConfig._clearCache();
  assert.equal((await getEffectiveWeatherKey()).key, GOOD_KEY);
  assert.equal(await SystemSetting.exists({ key: "customWeatherApiKey" }), null);
  const raw = JSON.stringify(await SystemSetting.find().lean());
  assert.ok(!raw.includes(GOOD_KEY));
  const w = await config("weather");
  assert.equal(w.mode, "custom");
  assert.equal(w.migratedFromLegacy, true);
});

// ---------------------------------------------------------------- Google Sign-In OAuth test

const CUSTOM_ID = fakeGoogleId();
const CUSTOM_SECRET = fakeGoogleSecret();
const CALLBACK = "http://localhost:3000/api/admin/integrations/oauth/callback";

function stubIdTokenVerification(getNonce) {
  const { google } = require("googleapis");
  const proto = google.auth.OAuth2.prototype;
  const original = proto.verifyIdToken;
  proto.verifyIdToken = async function ({ audience }) {
    assert.equal(audience, CUSTOM_ID);
    return { getPayload: () => ({ email: "adm@test.local", email_verified: true, nonce: getNonce() }) };
  };
  return () => {
    proto.verifyIdToken = original;
  };
}

test("Google Sign-In: OAuth test binds state, exchanges the code, verifies identity, then activates", async () => {
  const values = { clientId: CUSTOM_ID, clientSecret: CUSTOM_SECRET, redirectUri: CALLBACK };
  const start = await startTest("google", values, 1);
  assert.equal(start.status, 200);
  assert.equal(start.body.test.status, "pending");
  const authUrl = new URL(start.body.action.authUrl);
  assert.equal(authUrl.searchParams.get("client_id"), CUSTOM_ID);
  assert.equal(authUrl.searchParams.get("redirect_uri"), CALLBACK);
  const state = authUrl.searchParams.get("state");
  const restore = stubIdTokenVerification(() => authUrl.searchParams.get("nonce"));
  try {
    // A forged state is ignored and does not complete the test.
    const forged = await request(app).get("/api/admin/integrations/oauth/callback").query({ state: "forged", code: "c" });
    assert.match(forged.text, /does not match an active integration test/);

    // Still pending, so activation is refused.
    const early = await activate("google", start.body.test.id, values, 1);
    assert.equal(early.status, 409);

    const cb = await request(app).get("/api/admin/integrations/oauth/callback").query({ state, code: "authcode" });
    assert.equal(cb.status, 200);
    assert.match(cb.text, /Test passed/);
    // State is single use.
    const replay = await request(app).get("/api/admin/integrations/oauth/callback").query({ state, code: "authcode" });
    assert.match(replay.text, /does not match an active integration test/);
  } finally {
    restore();
  }

  const poll = await auth(request(app).get(`/api/admin/integrations/google/tests/${start.body.test.id}`));
  assert.equal(poll.body.test.status, "passed");
  // Blank secret on activation = "keep secret": not valid here because no custom secret existed, so values must match.
  const act = await activate("google", start.body.test.id, values, 1);
  assert.equal(act.status, 200);
  assert.equal((await getEffectiveGoogleKeys()).clientId, CUSTOM_ID);
  // Sign-ins that started with the previous client still verify during the grace window.
  assert.deepEqual(await getAcceptedGoogleClientIds(), [CUSTOM_ID, DEFAULT_GOOGLE_ID]);
});

test("Google Sign-In: rejected secret fails; cancel and edits during the test discard it", async () => {
  const bad = { clientId: CUSTOM_ID, clientSecret: fakeGoogleSecret(), redirectUri: CALLBACK };
  const start = await startTest("google", bad, 1);
  const state = new URL(start.body.action.authUrl).searchParams.get("state");
  const cb = await request(app).get("/api/admin/integrations/oauth/callback").query({ state, code: "authcode" });
  assert.match(cb.text, /Test failed/);
  const poll = await auth(request(app).get(`/api/admin/integrations/google/tests/${start.body.test.id}`));
  assert.equal(poll.body.test.result.category, "rejected_credentials");

  const s2 = await startTest("google", { clientId: CUSTOM_ID, clientSecret: CUSTOM_SECRET, redirectUri: CALLBACK }, 1);
  const cancel = await auth(request(app).post(`/api/admin/integrations/google/tests/${s2.body.test.id}/cancel`)).send({ reason: "changed" });
  assert.equal(cancel.body.test.status, "incomplete");
  const state2 = new URL(s2.body.action.authUrl).searchParams.get("state");
  const late = await request(app).get("/api/admin/integrations/oauth/callback").query({ state: state2, code: "authcode" });
  assert.match(late.text, /does not match an active integration test/);
  assert.equal((await config("google")).mode, "default");
});

test("Google Sign-In: wrong callback URL path is rejected before contacting Google", async () => {
  const res = await startTest("google", { clientId: CUSTOM_ID, clientSecret: CUSTOM_SECRET, redirectUri: "https://example.com/oauth" }, 1);
  assert.equal(res.status, 400);
  assert.ok(res.body.fieldErrors.redirectUri);
});

test("old unverified save endpoints are gone", async () => {
  const res = await auth(request(app).post("/api/admin/integrations/keys/weather")).send({ apiKey: GOOD_KEY });
  assert.equal(res.status, 410);
  assert.equal((await config("weather")).mode, "default");
});
