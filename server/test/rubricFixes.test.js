process.env.JWT_SECRET = process.env.JWT_SECRET || "rubric-fixes-test-secret".padEnd(48, "x");
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

let replSet;
let app;
let Account;
let AuditLog;
let jwt;
let adminToken;
let memberToken;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
  app = require("../app");
  Account = require("../models/Account");
  AuditLog = require("../models/AuditLog");
  jwt = require("jsonwebtoken");
  const passwordHash = await bcrypt.hash("Test-Password1", 4);
  const admin = await Account.create({ fullName: "Fix Admin", email: "fix-admin@test.local", passwordHash, role: "admin", emailVerified: true, verificationStatus: "verified" });
  const member = await Account.create({ fullName: "Fix Member", email: "fix-member@test.local", passwordHash, role: "member", emailVerified: true, verificationStatus: "verified" });
  const sign = (a) => jwt.sign({ id: String(a._id), email: a.email, role: a.role, fullName: a.fullName, tokenVersion: 0 }, require("../config/jwtSecret"), { expiresIn: "1h" });
  adminToken = sign(admin);
  memberToken = sign(member);
});

after(async () => {
  await mongoose.disconnect();
  await replSet.stop();
});

test("requests without a JSON body get 400 validation errors, not 500", async () => {
  for (const path of ["/api/registrations", "/api/password-resets/completions"]) {
    const noBody = await request(app).post(path);
    assert.equal(noBody.status, 400, path + " (no body)");
    const plain = await request(app).post(path).set("Content-Type", "text/plain").send("x");
    assert.equal(plain.status, 400, path + " (text/plain)");
  }
});

test("malformed JSON returns a generic 400 without parser internals", async () => {
  const res = await request(app).post("/api/password-resets").set("Content-Type", "application/json").send("{bad");
  assert.equal(res.status, 400);
  assert.equal(res.body.error, "The request body is not valid JSON.");
  assert.equal(/position|Expected/i.test(JSON.stringify(res.body)), false);
});

test("administrator-created accounts follow the same password policy as registration", async () => {
  const base = { fullName: "New Person", email: "new.person@test.local", role: "member", phone: "09171234567" };
  const short = await request(app).post("/api/accounts").set("Authorization", "Bearer " + adminToken).send({ ...base, password: "abc123" });
  assert.equal(short.status, 400);
  const noDigit = await request(app).post("/api/accounts").set("Authorization", "Bearer " + adminToken).send({ ...base, password: "OnlyLettersHere" });
  assert.equal(noDigit.status, 400);
  const ok = await request(app).post("/api/accounts").set("Authorization", "Bearer " + adminToken).send({ ...base, password: "Strong-Pass1" });
  assert.equal(ok.status, 201);
});

test("member password change enforces letter and number", async () => {
  const res = await request(app).post("/api/member/password-changes").set("Authorization", "Bearer " + memberToken)
    .send({ currentPassword: "Test-Password1", newPassword: "lettersonlyhere" });
  assert.equal(res.status, 400);
});

test("unauthorized access to protected routes is written to the audit log", async () => {
  await AuditLog.deleteMany({ action: "UNAUTHORIZED_ACCESS" });
  const missing = await request(app).get("/api/accounts");
  assert.equal(missing.status, 401);
  const forbidden = await request(app).get("/api/manager/bookings").set("Authorization", "Bearer " + memberToken);
  assert.equal(forbidden.status, 403);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const logs = await AuditLog.find({ action: "UNAUTHORIZED_ACCESS" }).lean();
  assert.ok(logs.length >= 2, "expected 2 denied-access entries, got " + logs.length);
  assert.ok(logs.every((log) => log.status === "Denied"));
  assert.ok(logs.some((log) => /GET \/api\/accounts/.test(log.affectedRecord)));
});

test("account status routes accept PATCH only", async () => {
  const url = "/api/admin/accounts/fix-member@test.local/activate";
  const post = await request(app).post(url).set("Authorization", "Bearer " + adminToken).send({});
  assert.equal(post.status, 404);
  const patch = await request(app).patch(url).set("Authorization", "Bearer " + adminToken).send({});
  assert.equal(patch.status, 200);
});
