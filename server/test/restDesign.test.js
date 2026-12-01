process.env.JWT_SECRET = process.env.JWT_SECRET || "rest-design-test-secret".padEnd(48, "x");
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

let replSet;
let app;
let adminToken;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
  app = require("../app");
  const Account = require("../models/Account");
  const admin = await Account.create({
    fullName: "Rest Admin", email: "rest-admin@test.local", role: "admin", emailVerified: true, verificationStatus: "verified",
    passwordHash: await bcrypt.hash("Test-Password1", 4),
  });
  adminToken = require("jsonwebtoken").sign(
    { id: String(admin._id), email: admin.email, role: "admin", fullName: admin.fullName, tokenVersion: 0 },
    require("../config/jwtSecret"), { expiresIn: "1h" });
});

after(async () => {
  await mongoose.disconnect();
  await replSet.stop();
});

// [method, retired verb-style path, resource-style path]
const ALIASES = [
  ["post", "/api/login", "/api/sessions"],
  ["post", "/api/auth/google", "/api/sessions/google"],
  ["post", "/api/register", "/api/registrations"],
  ["post", "/api/auth/activate-account", "/api/account-activations"],
  ["post", "/api/auth/resend-activation", "/api/account-activation-emails"],
  ["post", "/api/auth/forgot-password", "/api/password-resets"],
  ["get", "/api/auth/verify-reset-token", "/api/password-reset-tokens"],
  ["post", "/api/auth/reset-password", "/api/password-resets/completions"],
  ["post", "/api/auth/change-password", "/api/me/password-changes"],
  ["patch", "/api/accounts/a@b.test/suspend", "/api/accounts/a@b.test/suspension"],
  ["patch", "/api/accounts/a@b.test/archive", "/api/accounts/a@b.test/archival"],
  ["post", "/api/admin/set-initial-pin", "/api/admin/pins"],
  ["post", "/api/admin/change-pin", "/api/admin/pin-changes"],
  ["post", "/api/admin/verify-pin", "/api/admin/pin-verifications"],
  ["post", "/api/admin/verify-password", "/api/admin/password-verifications"],
  ["post", "/api/admin/request-delete-otp", "/api/admin/deletion-otps"],
  ["post", "/api/admin/verify-delete-otp", "/api/admin/deletion-otp-verifications"],
  ["post", "/api/accounts/a@b.test/profile-update", "/api/accounts/a@b.test/profile-updates"],
  ["post", "/api/accounts/a@b.test/profile-confirm", "/api/accounts/a@b.test/profile-updates/confirmations"],
  ["post", "/api/admin/impersonate/end", "/api/admin/impersonation-endings"],
  ["post", "/api/admin/backups/verify-restore", "/api/admin/backups/restore-verifications"],
  ["post", "/api/machinery-units/upload-photo", "/api/machinery-units/photos"],
  ["patch", "/api/machinery-units/x/retire", "/api/machinery-units/x/retirement"],
  ["post", "/api/pos-booking", "/api/manager/pos-bookings"],
  ["post", "/api/manager/pos-booking", "/api/manager/pos-bookings"],
  ["post", "/api/manager/pos-settlement", "/api/manager/pos-settlements"],
  ["post", "/api/notifications/announce", "/api/notifications/announcements"],
  ["post", "/api/member/change-password", "/api/member/password-changes"],
  ["get", "/api/calendar/status", "/api/calendar/connection"],
  ["post", "/api/calendar/disconnect", "/api/calendar/disconnections"],
  ["post", "/api/calendar/sync-now", "/api/calendar/syncs"],
  ["get", "/api/geo/geocode?q=ab", "/api/geo/locations?q=ab"],
  ["get", "/api/geo/reverse?lat=abc&lng=1", "/api/geo/addresses?lat=abc&lng=1"],
  ["post", "/api/geo/route", "/api/geo/routes"],
  ["post", "/api/upload/image", "/api/uploads/images"],
  ["patch", "/api/manager/bookings/x/approve", "/api/manager/bookings/x/approval"],
  ["patch", "/api/manager/bookings/x/reject", "/api/manager/bookings/x/rejection"],
  ["patch", "/api/manager/bookings/x/resolve", "/api/manager/bookings/x/resolution"],
  ["patch", "/api/manager/bookings/x/extend", "/api/manager/bookings/x/extension"],
  ["patch", "/api/manager/machinery/x/archive", "/api/manager/machinery/x/archival"],
];

test("each action has one resource-style URL: the new path is routed and the old verb-style path is gone", async () => {
  const withAdmin = { Authorization: "Bearer " + adminToken };
  for (const [method, oldPath, newPath] of ALIASES) {
    const current = await request(app)[method](newPath).set(withAdmin).send({});
    assert.notEqual(current.body.error, "API endpoint not found.", `${method.toUpperCase()} ${newPath} is not routed`);
    const retired = await request(app)[method](oldPath).set(withAdmin).send({});
    // Under /api/notifications the member-only guard answers first (403); everywhere else the path is simply unknown (404).
    const gone = retired.status === 404 && retired.body.error === "API endpoint not found.";
    const guarded = retired.status === 403 && /Member access/.test(retired.body.error || "");
    assert.ok(gone || guarded, `${method.toUpperCase()} ${oldPath} should no longer exist (got ${retired.status})`);
  }
});

test("every JSON object response carries a boolean ok, failures include error, lists stay arrays", async () => {
  const success = await request(app).get("/api/config");
  assert.equal(success.status, 200);
  assert.equal(success.body.ok, true);

  const missing = await request(app).get("/api/nope");
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.body, { ok: false, error: "API endpoint not found." });

  const denied = await request(app).get("/api/accounts");
  assert.equal(denied.status, 401);
  assert.equal(denied.body.ok, false);
  assert.ok(denied.body.error);

  const list = await request(app).get("/api/accounts").set("Authorization", "Bearer " + adminToken);
  assert.equal(list.status, 200);
  assert.ok(Array.isArray(list.body));

  const withOk = await request(app).get("/api/machinery-units");
  assert.equal(withOk.body.ok, true);
  assert.ok(Array.isArray(withOk.body.data));
});

test("noun-style credential aliases share the credential rate limit", async () => {
  let limited = null;
  for (let i = 0; i < 40 && !limited; i++) {
    const res = await request(app).post("/api/password-resets").send({});
    if (res.status === 429) limited = res;
  }
  assert.ok(limited, "expected 429 after 30 requests to /api/password-resets");
  assert.equal(limited.body.ok, false);
  assert.match(limited.body.error, /Too many password reset requests/);
});
