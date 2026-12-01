process.env.JWT_SECRET = process.env.JWT_SECRET || "pending-auth-test-secret".padEnd(48, "x");
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

let replSet;
let app;
let Account;
let SystemSetting;
let pendingAuth;
let adminToken;

const auth = () => ({ Authorization: "Bearer " + adminToken });

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
  app = require("../app");
  Account = require("../models/Account");
  SystemSetting = require("../models/SystemSetting");
  pendingAuth = require("../services/pendingAuth");
  const jwt = require("jsonwebtoken");
  const admin = await Account.create({
    fullName: "Pending Admin", email: "pending-admin@test.local", role: "admin", emailVerified: true, verificationStatus: "verified",
    passwordHash: await bcrypt.hash("Test-Password1", 4), adminPinHash: await bcrypt.hash("123456", 4),
  });
  await Account.create({
    fullName: "Pending Member", email: "pending-member@test.local", role: "member", emailVerified: true, verificationStatus: "verified",
    passwordHash: await bcrypt.hash("Test-Password1", 4),
  });
  adminToken = jwt.sign({ id: String(admin._id), email: admin.email, role: "admin", fullName: admin.fullName, tokenVersion: 0 }, require("../config/jwtSecret"), { expiresIn: "1h" });
});

after(async () => {
  await mongoose.disconnect();
  await replSet.stop();
});

test("delete token is stored hashed in the database and works once", async () => {
  const verified = await request(app).post("/api/admin/pin-verifications").set(auth()).send({ pin: "123456", targetEmail: "pending-member@test.local" });
  assert.equal(verified.status, 200);
  const token = verified.body.deleteToken;
  assert.ok(token);

  const stored = await SystemSetting.find({ key: /^pending_auth:token:/ }).lean();
  assert.equal(stored.length, 1);
  assert.equal(stored.some((doc) => doc.key.includes(token)), false, "the raw token must not be stored");

  const wrongTarget = await request(app).delete("/api/accounts/pending-admin@test.local").set(auth()).send({ deleteToken: token });
  assert.equal(wrongTarget.status, 403);

  const done = await request(app).delete("/api/accounts/pending-member@test.local").set(auth()).send({ deleteToken: token });
  assert.equal(done.status, 200);
  assert.equal(await SystemSetting.countDocuments({ key: /^pending_auth:token:/ }), 0);

  const again = await request(app).delete("/api/accounts/pending-member@test.local").set(auth()).send({ deleteToken: token });
  assert.equal(again.status, 403);
});

test("a token can be consumed by only one of two concurrent requests", async () => {
  await pendingAuth.saveToken("race-token", { adminEmail: "a@test.local", expiresAt: Date.now() + 60_000 });
  const results = await Promise.all([pendingAuth.consumeToken("race-token"), pendingAuth.consumeToken("race-token")]);
  assert.deepEqual(results.sort(), [false, true]);
});

test("expired tokens are rejected and removed", async () => {
  await pendingAuth.saveToken("old-token", { adminEmail: "a@test.local", expiresAt: Date.now() - 1000 });
  assert.equal(await pendingAuth.readToken("old-token"), null);
  assert.equal(await SystemSetting.countDocuments({ key: { $regex: "^pending_auth:token:" }, "value.adminEmail": "a@test.local" }), 0);
});

test("delete OTP is stored hashed, counts attempts and expires", async () => {
  await pendingAuth.saveOtp("otp-admin@test.local", { code: "482913", targetEmail: "t@test.local", expiresAt: Date.now() + 60_000 });
  const raw = await SystemSetting.findOne({ key: "pending_auth:otp:otp-admin@test.local" }).lean();
  assert.equal(JSON.stringify(raw).includes("482913"), false, "the OTP must not be stored in plain text");

  const session = await pendingAuth.readOtp("otp-admin@test.local");
  assert.equal(pendingAuth.otpMatches(session, "otp-admin@test.local", "t@test.local", "482913"), true);
  assert.equal(pendingAuth.otpMatches(session, "otp-admin@test.local", "t@test.local", "000000"), false);
  assert.equal(pendingAuth.otpMatches(session, "otp-admin@test.local", "other@test.local", "482913"), false);
  assert.equal(await pendingAuth.countOtpAttempt("otp-admin@test.local"), 1);
  assert.equal(await pendingAuth.countOtpAttempt("otp-admin@test.local"), 2);

  await pendingAuth.saveOtp("otp-expired@test.local", { code: "111111", targetEmail: "t@test.local", expiresAt: Date.now() - 1 });
  assert.deepEqual(await pendingAuth.readOtp("otp-expired@test.local"), { expired: true });
  assert.equal(await pendingAuth.readOtp("otp-expired@test.local"), null);
});

test("pending authorization state no longer lives in process memory", () => {
  const text = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "routes", "accountRoutes.js"), "utf8");
  assert.equal(/deleteOtpStore|authorizedDeletions/.test(text), false);
});
