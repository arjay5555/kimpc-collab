// Optimistic concurrency + transaction tests against the real Express app on an in-memory replica set.
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret-".padEnd(48, "x");

const { test, before, after, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");

const app = require("../app");
const { Account, Application, Driver, Transaction } = require("../models");
const { backfillVersions } = require("../scripts/backfill-version");

let replSet;
let managerToken;
let memberToken;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
  await Promise.all(mongoose.modelNames().map((name) => mongoose.model(name).createCollection()));
});

after(async () => {
  await mongoose.disconnect();
  await replSet.stop();
});

beforeEach(async () => {
  await Promise.all(Object.values(mongoose.connection.collections).map((c) => c.deleteMany({})));
  const manager = await Account.create({ fullName: "Mgr", email: "mgr@test.local", passwordHash: "x", role: "manager" });
  const member = await Account.create({ fullName: "Mem", email: "mem@test.local", passwordHash: "x", role: "member" });
  const sign = (a) => jwt.sign({ id: String(a._id), email: a.email, role: a.role, tokenVersion: 0 }, process.env.JWT_SECRET);
  managerToken = sign(manager);
  memberToken = sign(member);
});

const auth = (token) => ({ Authorization: `Bearer ${token}` });

test("assigning an occupied driver requires confirmation and swaps both units", async () => {
  const MachineryUnit = require("../models/MachineryUnit");
  const [source, target] = await MachineryUnit.create([
    { unitId: "SWAP-1", name: "Tractor One", category: "Tractor", assignedDriver: "Driver One", driverPhone: "111" },
    { unitId: "SWAP-2", name: "Tractor Two", category: "Tractor", assignedDriver: "Driver Two", driverPhone: "222" },
  ]);
  const assign = (swap = {}) => request(app).patch(`/api/machinery-units/${target._id}/driver`)
    .set(auth(managerToken)).send({ assignedDriver: "Driver One", driverPhone: "111", version: target.version, ...swap });
  const conflict = await assign().expect(409);
  assert.equal(conflict.body.swapUnit.id, String(source._id));
  assert.equal((await MachineryUnit.findById(target._id)).assignedDriver, "Driver Two");
  await assign({ swapUnitId: conflict.body.swapUnit.id, swapVersion: conflict.body.swapUnit.version }).expect(200);
  assert.equal((await MachineryUnit.findById(target._id)).assignedDriver, "Driver One");
  const moved = await MachineryUnit.findById(source._id);
  assert.equal(moved.assignedDriver, "Driver Two");
  assert.equal(moved.driverPhone, "222");
});

test("expense receipts store restricted asset references and require staff access", async (t) => {
  const media = require("../services/cloudinaryService");
  const upload = t.mock.method(media, "uploadRestrictedImage", async () => "restricted:png:kimpc/expense-receipts/example");
  t.mock.method(media, "restrictedImageUrl", async () => "https://example.test/signed");
  const path = "/api/manager/expenses/EXP-receipt";
  const expense = { title: "Fuel", category: "Fuel", amount: 500, date: "2099-01-01", image: "data:image/png;base64,AAAA" };
  const created = await request(app).put(path).set(auth(managerToken)).send(expense).expect(201);
  assert.match(created.body.image, /^restricted:png:/);
  assert.equal(upload.mock.callCount(), 1);
  await request(app).get(path + "/receipt").set(auth(memberToken)).expect(403);
  await request(app).get(path + "/receipt").set(auth(managerToken)).expect(200, { ok: true, url: "https://example.test/signed" });
  upload.mock.mockImplementation(async () => { throw new Error("Unavailable"); });
  await request(app).put(path + "-failed").set(auth(managerToken)).send(expense).expect(503);
  assert.equal(await mongoose.model("Expense").countDocuments({ id: "EXP-receipt-failed" }), 0);
});

test("expense ledger persists edits, imports once, and keeps voided history", async () => {
  const path = "/api/manager/expenses/EXP-test";
  const expense = { title: "Fuel", category: "Fuel", amount: 500, date: "2099-01-01" };
  await request(app).put(path).set(auth(memberToken)).send(expense).expect(403);
  const created = await request(app).put(path).set(auth(managerToken)).send(expense).expect(201);
  assert.equal(created.body.id, "EXP-test");
  const updated = await request(app).put(path).set(auth(managerToken))
    .send({ ...expense, amount: 600, revision: created.body.updatedAt }).expect(200);
  const duplicate = await request(app).put(path).set(auth(managerToken))
    .send({ ...expense, importing: true }).expect(200);
  assert.equal(duplicate.body.amount, updated.body.amount);
  await request(app).post(path + "/voids").set(auth(managerToken)).send({ reason: "Wrong entry" }).expect(200);
  const active = await request(app).get("/api/manager/expenses").set(auth(managerToken)).expect(200);
  assert.deepEqual(active.body, []);
  const history = await request(app).get("/api/manager/expenses?details=true").set(auth(managerToken)).expect(200);
  assert.equal(history.body[0].voidReason, "Wrong entry");
});

test("admin reports filter accounts and count dated payments without voided entries", async () => {
  const admin = await Account.create({ fullName: "Report Admin", email: "report-admin@test.local", passwordHash: "x", role: "admin", emailVerified: true, verificationStatus: "verified" });
  const adminToken = require("../routes/routeHelpers").generateUserToken(admin);
  const accounts = "/api/admin/reports/accounts?status=active";
  await request(app).get(accounts).set(auth(managerToken)).expect(403);
  const active = await request(app).get(accounts).set(auth(adminToken)).expect(200);
  assert.deepEqual(active.body.map((row) => row.email), [admin.email]);
  assert.equal(active.body[0].passwordHash, undefined);
  await Application.create({
    memberEmail: "mem@test.local", memberName: "Member", equipment: "Tractor", machineryUnitId: "TR-1",
    startDate: "2099-01-01", endDate: "2099-01-02", status: "Approved", totalAmount: 1000,
    paymentHistory: [{ amount: 300, dateTime: "2099-01-01T00:00:00+08:00" }, { amount: 100, dateTime: "2099-01-01", isVoided: true }],
  });
  const report = await request(app).get("/api/admin/reports/operations?start=2099-01-01&end=2099-01-01").set(auth(adminToken)).expect(200);
  assert.deepEqual(report.body.payments.map(({ unitId, date, amount }) => ({ unitId, date, amount })), [
    { unitId: "TR-1", date: "2099-01-01", amount: 300 },
  ]);
  const pdfPath = "/api/admin/reports/pdf-exports";
  const document = { title: "Income report", scope: ["All machinery"], headers: ["Date", "Amount (PHP)"],
    rows: Array.from({ length: 100 }, () => ["2099-01-01", 300]), totals: [["Income", 30000]], currencyFrom: 1 };
  await request(app).post(pdfPath).set(auth(managerToken)).send(document).expect(403);
  await request(app).post(pdfPath).set(auth(adminToken)).send({ ...document, rows: [[300]] }).expect(400);
  const exported = await request(app).post(pdfPath).set(auth(adminToken)).send(document).expect("Content-Type", /pdf/).expect(200);
  assert.ok(exported.body.subarray(0, 5).equals(Buffer.from("%PDF-")));
  assert.ok((exported.body.toString("latin1").match(/\/Type \/Page\b/g) || []).length > 1);
  await request(app).post("/api/admin/reports/pdf-exports").set(auth(adminToken)).send(document).expect("Content-Type", /pdf/).expect(200);
});

test("concurrent driver updates with the same version: exactly one 200, one 409, winner persisted", async () => {
  const driver = await Driver.create({ name: "Juan" });
  const send = (phone) =>
    request(app).put(`/api/drivers/${driver._id}`).set(auth(managerToken)).send({ phone, version: driver.version });

  const responses = await Promise.all([send("09171111111"), send("09172222222")]);
  const statuses = responses.map((r) => r.status).sort();
  assert.deepEqual(statuses, [200, 409]);

  const winner = responses.find((r) => r.status === 200).body.data;
  const saved = await Driver.findById(driver._id);
  assert.equal(saved.phone, winner.phone);
  assert.equal(saved.version, driver.version + 1);
});

test("concurrent payments on one booking cannot both apply against the same balance", async () => {
  const booking = await Application.create({
    memberEmail: "mem@test.local",
    memberName: "Mem",
    equipment: "Tractor",
    startDate: "2099-01-01",
    endDate: "2099-01-02",
    status: "Approved",
    totalAmount: 1000,
  });
  const pay = () =>
    request(app)
      .post(`/api/applications/${booking._id}/payments`)
      .set(auth(managerToken))
      .send({ amount: 1000, version: booking.version });

  const responses = await Promise.all([pay(), pay()]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [201, 409]);
  const saved = await Application.findById(booking._id);
  assert.equal(saved.paymentHistory.length, 1);
});

test("admin payment settings persist and govern recorded payments and receipt access", async () => {
  const admin = await Account.create({ fullName: "Admin", email: "admin@test.local", passwordHash: "x", role: "admin" });
  const adminToken = require("../routes/routeHelpers").generateUserToken(admin);
  const path = "/api/admin/payment-settings";
  const initial = (await request(app).get(path).set(auth(adminToken)).expect(200)).body;
  const settings = { ...initial, fullPayment: true, receiptPrefix: "TEST", taxRate: 10, taxInclusive: false };
  await request(app).put(path).set(auth(managerToken)).send(settings).expect(403);
  await request(app).put(path).set(auth(adminToken)).send({ ...settings, taxRate: -1 }).expect(400);
  await request(app).put(path).set(auth(adminToken)).send(settings).expect(200);
  assert.deepEqual((await request(app).get(path).set(auth(adminToken)).expect(200)).body, settings);
  const { bookingPaymentTerms } = require("../services/paymentSettings");
  const booking = await Application.create({
    memberEmail: "mem@test.local", memberName: "Mem", equipment: "Tractor", status: "Approved",
    startDate: "2099-01-01", endDate: "2099-01-02", totalAmount: 1000,
    paymentTerms: bookingPaymentTerms(settings, "2099-01-01"),
  });
  const bookingPath = `/api/applications/${booking.id}`;
  const pay = (amount) => request(app).post(bookingPath + "/payments").set(auth(managerToken)).send({ amount });
  await pay(1000).expect(400);
  await pay(1100).expect(201);
  const saved = await Application.findById(booking.id);
  const receipt = saved.paymentHistory[0];
  assert.match(receipt.receiptNo, /^TEST-/);
  assert.equal(receipt.receiptDetails.taxAmount, 100);
  await request(app).get(bookingPath + "/payment-document?payment=" + receipt.id).set(auth(memberToken))
    .expect("Content-Type", /pdf/).expect(200);
  const other = await Account.create({ fullName: "Other", email: "other@test.local", passwordHash: "x", role: "member" });
  await request(app).get(bookingPath + "/payment-document?type=invoice")
    .set(auth(require("../routes/routeHelpers").generateUserToken(other))).expect(404);
});

test("stale version returns 409 with the standardized body", async () => {
  const driver = await Driver.create({ name: "Pedro" });
  await request(app).put(`/api/drivers/${driver._id}`).set(auth(managerToken)).send({ phone: "09171111111", version: 0 }).expect(200);

  const res = await request(app)
    .put(`/api/drivers/${driver._id}`)
    .set(auth(managerToken))
    .send({ phone: "09172222222", version: 0 })
    .expect(409);

  assert.equal(res.body.error, "VERSION_CONFLICT");
  assert.equal(res.body.message, "This resource was modified by someone else.");
  assert.equal(res.body.currentVersion, 1);
  assert.equal(res.body.current.phone, "09171111111");
  assert.equal(res.body.current.version, 1);
});

test("stale version on approve returns 409 VERSION_CONFLICT and leaves the booking pending", async () => {
  const booking = await Application.create({
    memberEmail: "mem@test.local", memberName: "Mem", equipment: "Tractor",
    startDate: "2099-02-01", endDate: "2099-02-02", status: "Pending",
  });
  await Application.updateOne({ _id: booking._id }, { $set: { managerRemarks: "x" }, $inc: { version: 1 } });

  const res = await request(app)
    .patch(`/api/manager/bookings/${booking._id}/approval`)
    .set(auth(managerToken))
    .send({ version: 0 })
    .expect(409);
  assert.equal(res.body.error, "VERSION_CONFLICT");
  assert.equal((await Application.findById(booking._id)).status, "Pending");
});

test("update to a nonexistent id returns 404, not 409", async () => {
  const id = new mongoose.Types.ObjectId();
  await request(app).put(`/api/drivers/${id}`).set(auth(managerToken)).send({ phone: "09171111111", version: 0 }).expect(404);
  await request(app).post(`/api/applications/${id}/payments`).set(auth(managerToken)).send({ amount: 1, version: 0 }).expect(404);
});

test("transaction: POS booking leaves no booking behind when the ledger write fails", async () => {
  const { manilaTodayKey } = require("../utils/bookingDateRules");
  const date = manilaTodayKey();
  const unit = await require("../models/MachineryUnit").create({ unitId: "TR-POS", name: "Tractor", category: "Tractor", memberRate: 500 });
  const original = Transaction.create;
  Transaction.create = async () => {
    throw new Error("ledger down");
  };
  try {
    await request(app)
      .post("/api/manager/pos-bookings")
      .set(auth(managerToken))
      .send({ farmerName: "Walk In", machineryUnitId: unit.unitId, startDate: date, endDate: date, isPaid: true })
      .expect(500);
  } finally {
    Transaction.create = original;
  }
  assert.equal(await Application.countDocuments({ isWalkIn: true }), 0);
  assert.equal(await Transaction.countDocuments({}), 0);
});

test("concurrent approvals reserve the same machinery unit only once", async () => {
  const fields = { memberEmail: "mem@test.local", memberName: "Mem", equipment: "Tractor",
    machineryUnitId: "TR-RACE", startDate: "2099-01-01", endDate: "2099-01-02", status: "Pending" };
  const bookings = await Application.create([fields, fields]);
  const results = await Promise.all(bookings.map((booking) => request(app)
    .patch(`/api/manager/bookings/${booking.id}/approval`).set(auth(managerToken)).send({ version: booking.version })));
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
  assert.equal(await Application.countDocuments({ status: "Approved" }), 1);
});

test("settlement applies once using the saved rental and rejects deductions without a reason", async () => {
  const { manilaTodayKey } = require("../utils/bookingDateRules");
  const date = manilaTodayKey();
  const booking = await Application.create({
    memberEmail: "mem@test.local", memberName: "Mem", equipment: "Tractor", startDate: date, endDate: date,
    status: "Checked-Out", totalAmount: 1000,
  });
  const settle = (body) => request(app).post("/api/manager/pos-settlements").set(auth(managerToken))
    .send({ rentalId: booking.id, ...body });
  await settle({ repairCost: 50 }).expect(400);
  await settle({}).expect(200);
  await settle({}).expect(409);
  assert.equal((await Application.findById(booking.id)).status, "Returned");
  assert.equal(await Transaction.countDocuments(), 0);
});

test("member self-service save still works (req.user loaded with a field selection)", async () => {
  await request(app).patch("/api/member/preferences").set(auth(memberToken)).send({ theme: "dark" }).expect(200);
  assert.equal((await Account.findOne({ email: "mem@test.local" })).memberSettings.theme, "dark");
});

test("backfill sets version from __v and is idempotent", async () => {
  await Driver.collection.insertOne({ name: "Legacy", __v: 3 });
  await Driver.collection.insertOne({ name: "Legacy2" });
  await backfillVersions();
  await backfillVersions();
  const legacy = await Driver.collection.findOne({ name: "Legacy" });
  assert.equal(legacy.version, 3);
  assert.equal(legacy.__v, undefined);
  assert.equal((await Driver.collection.findOne({ name: "Legacy2" })).version, 0);
});

test("admin toggle style update (plain fields + $inc) bumps version so open edit forms go stale", async () => {
  const acc = await Account.findOne({ email: "mem@test.local" });
  const updated = await Account.findOneAndUpdate(
    { _id: acc._id },
    { isSuspended: true, $inc: { version: 1 } },
    { new: true }
  );
  assert.equal(updated.isSuspended, true);
  assert.equal(updated.version, acc.version + 1);
});
