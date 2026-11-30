/**
 * Shared fixtures: direct access to the LOCAL QA database for seeding, plus API helpers.
 */
const path = require("path");
const { test: base, expect, request: pwRequest } = require("@playwright/test");

const SERVER_DIR = path.resolve(__dirname, "..", "..", "..", "server");
const mongoose = require(path.join(SERVER_DIR, "node_modules", "mongoose"));
const bcrypt = require(path.join(SERVER_DIR, "node_modules", "bcryptjs"));
const jwt = require(path.join(SERVER_DIR, "node_modules", "jsonwebtoken"));
const Account = require(path.join(SERVER_DIR, "models", "Account"));
const Application = require(path.join(SERVER_DIR, "models", "Application"));
const MachineryUnit = require(path.join(SERVER_DIR, "models", "MachineryUnit"));
const MachineryMaintenance = require(path.join(SERVER_DIR, "models", "MachineryMaintenance"));

const QA_DB = "mongodb://127.0.0.1:27099/kimpc_qa";
const BASE_URL = `http://127.0.0.1:${process.env.QA_APP_PORT || 3999}`;
const PASSWORD = "QaPass123!";

async function db() {
  if (mongoose.connection.readyState !== 1) {
    if (!QA_DB.startsWith("mongodb://127.0.0.1:27099/")) throw new Error("Refusing non-local DB");
    await mongoose.connect(QA_DB);
  }
  return mongoose;
}

/** Calendar date N days from today in Asia/Manila (the server's late-day clock) as YYYY-MM-DD. */
function manilaDay(offset) {
  const d = new Date(Date.now() + 8 * 3600 * 1000); // Manila is UTC+8, no DST
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

/** Calendar date N days from today (UTC) as YYYY-MM-DD. */
function day(offset) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

async function resetAndSeed() {
  await db();
  await Promise.all([
    Account.deleteMany({}),
    Application.deleteMany({}),
    MachineryUnit.deleteMany({}),
    MachineryMaintenance.deleteMany({}),
    mongoose.connection.collection("notifications").deleteMany({}),
    mongoose.connection.collection("auditlogs").deleteMany({}),
    mongoose.connection.collection("transactions").deleteMany({}),
  ]);
  const hash = await bcrypt.hash(PASSWORD, 4);
  const mk = (fullName, email, role, extra = {}) => ({
    fullName, email, role, passwordHash: hash, emailVerified: true,
    verificationStatus: "verified", phone: "09170000000", ...extra,
  });
  const [admin, manager, memberA, memberB, memberNoPhone] = await Account.create([
    mk("QA Admin", "qa.admin@example.test", "admin"),
    mk("QA Manager", "qa.manager@example.test", "manager"),
    mk("QA Member A", "qa.member.a@example.test", "member", { cooperativeId: "M260001" }),
    mk("QA Member B", "qa.member.b@example.test", "member", { cooperativeId: "M260002" }),
    mk("QA Member NoPhone", "qa.member.nophone@example.test", "member", { cooperativeId: "M260003", phone: "" }),
  ]);
  const units = await MachineryUnit.create([
    { unitId: "QA-TR-01", name: "QA Tractor Alpha", category: "Tractor", memberRate: 3000, pricingUnit: "Per Hectare" },
    { unitId: "QA-TR-02", name: "QA Tractor Beta", category: "Tractor", memberRate: 2000, pricingUnit: "Per Hectare" },
    { unitId: "QA-HV-01", name: "QA Harvester", category: "Harvester", memberRate: 5000, pricingUnit: "Per Hectare" },
    { unitId: "QA-MT-01", name: "QA Maint Unit", category: "Tractor", memberRate: 2500, operatingCondition: "Under Maintenance" },
    { unitId: "QA-RT-01", name: "QA Retired Unit", category: "Tractor", memberRate: 2500, operatingCondition: "Retired" },
  ]);
  return { admin, manager, memberA, memberB, memberNoPhone, units };
}

async function tokenFor(request, email) {
  const res = await request.post(`${BASE_URL}/api/login`, {
    data: { email, password: PASSWORD, recaptchaToken: "bypass" },
  });
  const body = await res.json();
  if (!res.ok() || !body.token) throw new Error(`login failed for ${email}: ${res.status()} ${JSON.stringify(body)}`);
  return body.token;
}

function auth(token) {
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** Insert an application row directly (for preconditions), bypassing API validation. */
async function insertBooking(overrides = {}) {
  await db();
  return Application.create({
    memberEmail: "qa.member.b@example.test",
    memberName: "QA Member B",
    equipment: "QA Tractor Alpha",
    machineryUnitId: "QA-TR-01",
    startDate: day(10),
    endDate: day(12),
    hectares: 1,
    ratePerHectare: 3000,
    totalAmount: 3000,
    status: "Approved",
    memberPhone: "09170000000",
    ...overrides,
  });
}

const test = base.extend({
  seed: async ({}, use) => {
    const s = await resetAndSeed();
    await use(s);
  },
  tokens: async ({ request, seed }, use) => {
    const [admin, manager, memberA, memberB] = await Promise.all([
      tokenFor(request, "qa.admin@example.test"),
      tokenFor(request, "qa.manager@example.test"),
      tokenFor(request, "qa.member.a@example.test"),
      tokenFor(request, "qa.member.b@example.test"),
    ]);
    await use({ admin, manager, memberA, memberB });
  },
});

test.afterAll(async () => {
  if (mongoose.connection.readyState === 1) await mongoose.disconnect();
});

module.exports = {
  manilaDay,
  test, expect, BASE_URL, day, auth, insertBooking, db, jwt,
  Account, Application, MachineryUnit, MachineryMaintenance,
};
