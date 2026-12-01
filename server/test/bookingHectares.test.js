process.env.JWT_SECRET = process.env.JWT_SECRET || "booking-hectares-test-secret".padEnd(48, "x");
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const request = require("supertest");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");
const { hectareDayLimits, validateHectareDays, manilaTodayKey } = require("../utils/bookingDateRules");

let replSet;
let app;
let memberToken;

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replSet.getUri());
  app = require("../app");
  const Account = require("../models/Account");
  const member = await Account.create({
    fullName: "Hectare Member", email: "hectare-member@test.local", role: "member", emailVerified: true, verificationStatus: "verified",
    phone: "09171234567", passwordHash: await bcrypt.hash("Test-Password1", 4),
  });
  memberToken = require("jsonwebtoken").sign(
    { id: String(member._id), email: member.email, role: "member", fullName: member.fullName, tokenVersion: 0 },
    require("../config/jwtSecret"), { expiresIn: "1h" });
});

after(async () => {
  await mongoose.disconnect();
  await replSet.stop();
});

const day = (offset) => {
  const t = new Date(manilaTodayKey() + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() + 10 + offset);
  return t.toISOString().slice(0, 10);
};

test("allowed rental days follow the booked area", () => {
  assert.deepEqual(hectareDayLimits(1), { min: 1, max: 1 });
  assert.deepEqual(hectareDayLimits(2), { min: 1, max: 1 });
  assert.deepEqual(hectareDayLimits(3), { min: 1, max: 2 });
  assert.deepEqual(hectareDayLimits(4), { min: 2, max: 2 });

  assert.equal(validateHectareDays(1, day(0), day(0)), "");
  assert.notEqual(validateHectareDays(2, day(0), day(1)), "");
  assert.equal(validateHectareDays(3, day(0), day(0)), "");
  assert.equal(validateHectareDays(3, day(0), day(1)), "");
  assert.notEqual(validateHectareDays(3, day(0), day(2)), "");
  assert.notEqual(validateHectareDays(4, day(0), day(0)), "");
  assert.equal(validateHectareDays(4, day(0), day(1)), "");
  assert.notEqual(validateHectareDays(4, day(0), day(2)), "");
});

test("the booking API rejects a day count that does not match the hectares", async () => {
  const post = (hectares, start, end) => request(app).post("/api/applications").set("Authorization", "Bearer " + memberToken)
    .send({ equipment: "Any Tractor", hectares, startDate: day(start), endDate: day(end) });

  for (const [hectares, start, end, expected] of [
    [1, 0, 1, /1 day only/],
    [2, 0, 1, /1 day only/],
    [3, 0, 2, /1 or 2 days/],
    [4, 0, 0, /exactly 2 days/],
    [4, 0, 2, /exactly 2 days/],
  ]) {
    const res = await post(hectares, start, end);
    assert.equal(res.status, 400, `${hectares} ha, ${start}-${end}`);
    assert.match(res.body.error, expected);
  }

  // Valid combinations pass the hectare rule (they fail later only because the test unit does not exist).
  for (const [hectares, start, end] of [[1, 0, 0], [3, 0, 0], [3, 0, 1], [4, 0, 1]]) {
    const res = await post(hectares, start, end);
    assert.doesNotMatch(res.body.error || "", /hectares/, `${hectares} ha, ${start}-${end}`);
  }
});
