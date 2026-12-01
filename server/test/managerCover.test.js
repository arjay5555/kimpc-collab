// Manager cover: admin grants a member per-feature manager access (view/edit), revokes it, and it never persists as role.
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-".padEnd(48, "x");

const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");

const app = require("../app");
const { Account } = require("../models");
const { generateUserToken } = require("../routes/routeHelpers");
const { sanitizePermissions, resolveCoverAccess } = require("../config/managerCoverAccess");

test("resource routes enforce the same manager cover permissions as their aliases", () => {
  const routes = [
    ["cancellation-requests/approvals", "grant-cancellation", ["bookings"]],
    ["cancellation-requests/rejections", "decline-cancellation", ["bookings"]],
    ["payments/voids", "void-payment", ["payments"]],
    ["payments/reviews", "review-flagged-payment", ["payments"]],
    ["payments/receipt-scans", "scan-gcash", ["payments", "bookings"]],
    ["refund-determinations", "refund-determination", ["payments"]],
  ];
  for (const [resource, alias, features] of routes) {
    const access = (permissions, path) => resolveCoverAccess(permissions, "POST", "/applications/123/" + path);
    for (const feature of features) {
      assert.deepEqual(access({ [feature]: "edit" }, resource), { role: "manager" });
      assert.deepEqual(access({ [feature]: "view" }, resource), access({ [feature]: "view" }, alias));
      assert.ok(access({ [feature]: "view" }, resource).deny);
    }
    assert.ok(access({}, resource + "/").deny);
  }
});

let replSet;
let adminToken;
let member;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
});

after(async () => {
  await mongoose.disconnect();
  await replSet.stop();
});

beforeEach(async () => {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
  const admin = await Account.create({ fullName: "Adm", email: "adm@test.local", passwordHash: "x", role: "admin" });
  member = await Account.create({ fullName: "Mem", email: "mem@test.local", passwordHash: "x", role: "member" });
  adminToken = generateUserToken(admin);
});

const inOneHour = () => new Date(Date.now() + 3600_000).toISOString();
const assignCover = (permissions, until = inOneHour()) =>
  request(app)
    .put(`/api/admin/accounts/${member.email}/manager-cover`)
    .set("Authorization", `Bearer ${adminToken}`)
    .send({ until, permissions });
const freshToken = async () => generateUserToken(await Account.findById(member._id));
const as = (token) => ({
  get: (p) => request(app).get(p).set("Authorization", `Bearer ${token}`),
  post: (p, body = {}) => request(app).post(p).set("Authorization", `Bearer ${token}`).send(body),
  del: (p) => request(app).delete(p).set("Authorization", `Bearer ${token}`),
});

test("member without cover is denied manager routes", async () => {
  assert.equal((await as(generateUserToken(member)).get("/api/drivers")).status, 403);
});

test("edit access: forces re-login, allows reads and writes, stored role stays member, revoke signs out", async () => {
  const oldToken = generateUserToken(member);
  assert.equal((await assignCover({ drivers: "edit" })).status, 200);
  assert.equal((await as(oldToken).get("/api/drivers")).status, 401);

  const token = await freshToken();
  assert.equal((await as(token).get("/api/drivers")).status, 200);
  assert.equal((await as(token).post("/api/drivers", { name: "Juan", phone: "09171111111" })).status, 201);
  assert.equal((await Account.findById(member._id)).role, "member");

  const revoke = await request(app)
    .delete(`/api/admin/accounts/${member.email}/manager-cover`)
    .set("Authorization", `Bearer ${adminToken}`);
  assert.equal(revoke.status, 200);
  assert.equal((await as(token).get("/api/drivers")).status, 401);
});

test("view-only access allows reads but blocks writes; ungranted features stay closed", async () => {
  await assignCover({ drivers: "view" });
  const token = await freshToken();
  assert.equal((await as(token).get("/api/drivers")).status, 200);
  assert.equal((await as(token).post("/api/drivers", { name: "Juan", phone: "09171111111" })).status, 403);
  assert.equal((await as(token).get("/api/manager/reports/preview")).status, 403);
});

test("driver cover receives scheduling fields without renter contact or payment details", async () => {
  const Application = require("../models/Application");
  const booking = await Application.create({
    memberEmail: "renter@test.local", memberName: "Renter", farmerPhone: "09171111111",
    equipment: "Tractor", startDate: "2099-01-01", endDate: "2099-01-02", totalAmount: 500,
  });
  await assignCover({ drivers: "view" });
  const viewer = as(await freshToken());
  const { body } = await viewer.get("/api/applications").expect(200);
  const item = body.find((row) => row.id === booking.id);
  assert.equal(item.equipment, "Tractor");
  assert.equal(item.memberEmail, undefined);
  assert.equal(item.farmerPhone, undefined);
  assert.equal(item.totalAmount, undefined);
  await viewer.get(`/api/applications/${booking.id}/payment-document?type=invoice`).expect(404);
});

test("audit logs view-only: can list but never purge", async () => {
  await assignCover({ auditLogs: "edit" }); // edit is downgraded to view for audit logs
  const token = await freshToken();
  assert.equal((await as(token).get("/api/manager/audit-logs")).status, 200);
  assert.equal((await as(token).get("/api/admin/audit-logs")).status, 403);
  assert.equal((await as(token).del("/api/admin/audit-logs")).status, 403);
});

test("manager audit logs list all manager activity and exclude other roles", async () => {
  const AuditLog = require("../models/AuditLog");
  const [first, second] = await Account.create([
    { fullName: "First Manager", email: "first@test.local", passwordHash: "x", role: "manager" },
    { fullName: "Second Manager", email: "second@test.local", passwordHash: "x", role: "manager" },
  ]);
  await AuditLog.create([
    { action: "OWN_ACTION", actor: { userId: first._id, role: "manager" }, actorRole: "manager", actorEmail: "old-first@test.local" },
    { action: "OWN_LEGACY_ACTION", actorRole: "manager", actorEmail: first.email },
    { action: "OTHER_ACTION", actor: { userId: second._id, role: "manager" }, actorRole: "manager", actorEmail: second.email },
    { action: "OTHER_ARCHIVED_ACTION", actorRole: "manager", actorEmail: second.email, isArchived: true },
    { action: "ADMIN_ACTION", actorRole: "admin", actorEmail: first.email },
    { action: "MEMBER_ACTION", actorRole: "member", actorEmail: member.email },
  ].map((entry) => ({ ...entry, details: "Test audit event" })));
  const manager = as(generateUserToken(first));
  const { body } = await manager.get(`/api/manager/audit-logs?actorEmail=${second.email}`).expect(200);
  assert.deepEqual(body.logs.map(({ action }) => action).sort(), ["OTHER_ACTION", "OWN_ACTION", "OWN_LEGACY_ACTION"]);
  assert.equal(body.stats.total, 3);
  await manager.get("/api/manager/audit-logs?archive=archived").expect(200)
    .expect(({ body }) => assert.deepEqual(body.logs.map(({ action }) => action), ["OTHER_ARCHIVED_ACTION"]));
  await as(generateUserToken(member)).get("/api/manager/audit-logs").expect(403);
  await manager.get("/api/admin/audit-logs").expect(403);
  await as(adminToken).get("/api/admin/audit-logs").expect(200)
    .expect(({ body }) => assert.ok(body.logs.some(({ action }) => action === "ADMIN_ACTION")));
});

test("changing permissions forces a fresh sign-in", async () => {
  await assignCover({ drivers: "view" });
  const token = await freshToken();
  await new Promise((r) => setTimeout(r, 5));
  await assignCover({ drivers: "edit" });
  assert.equal((await as(token).get("/api/drivers")).status, 401);
});

test("permission input is sanitized and validated", async () => {
  assert.deepEqual(sanitizePermissions({ drivers: "edit", reports: "edit", bogus: "edit", units: "admin" }), {
    drivers: "edit",
    reports: "view",
  });
  assert.equal((await assignCover({})).status, 400);
  assert.equal((await assignCover({ drivers: "view" }, new Date(Date.now() - 1000).toISOString())).status, 400);
  await Account.updateOne({ _id: member._id }, { role: "manager" });
  assert.equal((await assignCover({ drivers: "view" })).status, 404);
});

test("expired cover is no longer manager", () => {
  const acc = { role: "member", managerCover: { until: new Date(Date.now() - 1000) } };
  assert.equal(Account.effectiveRole(acc), "member");
});
