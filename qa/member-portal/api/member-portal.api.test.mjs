// API integration tests for Member Portal endpoints.
// Each test asserts the EXPECTED secure behaviour; a failing test is a finding.
// Requires the backend on :3000 started with RECAPTCHA_ALLOW_TEST_TOKENS=true.
// All created data uses qa-auto-*@kimpc.test accounts and is removed in `after`.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { get, post, patch, del, login, loginToken, createQaMember, isoDay, db, QA_PASSWORD, qaRegFields } from "../lib/http.mjs";
import { SEEDED_MANAGER, qaEmail } from "../lib/config.mjs";

let alice; // QA member A
let bob; // QA member B
let unit; // a bookable machinery unit
let aliceBooking; // booking owned by alice
let bobBooking; // booking owned by bob

function bookingBody(overrides = {}) {
  return {
    equipment: unit.name,
    machineryUnitId: unit.unitId,
    startDate: isoDay(150),
    endDate: isoDay(151),
    hectares: 1,
    bookingType: "hectare",
    farmLocation: "QA automated test farm",
    paymentMethod: "Cash",
    ...overrides,
  };
}

before(async () => {
  alice = await createQaMember("alice");
  bob = await createQaMember("bob");
  const units = await get("/machinery-units", { token: alice.token });
  assert.equal(units.status, 200, "machinery catalog should load");
  const list = Array.isArray(units.data) ? units.data : units.data?.data || units.data?.units || [];
  unit =
    list.find((u) => /available/i.test(u.status || "") && Number(u.memberRate) > 1) ||
    list.find((u) => /available/i.test(u.status || "")) ||
    list[0];
  assert.ok(unit, "need at least one machinery unit");
  const a = await post("/applications", bookingBody(), { token: alice.token });
  assert.equal(a.status, 201, `alice booking: ${JSON.stringify(a.data)}`);
  aliceBooking = a.data;
  const b = await post("/applications", bookingBody({ startDate: isoDay(160), endDate: isoDay(161) }), { token: bob.token });
  assert.equal(b.status, 201, `bob booking: ${JSON.stringify(b.data)}`);
  bobBooking = b.data;
});

after(async () => {
  const counts = await db.cleanup();
  console.log("[qa cleanup]", JSON.stringify(counts));
  await db.close();
});

const idOf = (app) => app?._id || app?.id;

describe("Authentication", () => {
  // member@kimpc.test is not present in every database, so this suite creates its own verified
  // member (a qa-auto-* account, removed by the normal cleanup).
  let seeded;
  before(async () => {
    seeded = await createQaMember("seeded");
  });
  test("seeded member can log in by email", async () => {
    const r = await login(seeded.email, QA_PASSWORD);
    assert.equal(r.status, 200);
    assert.ok(r.data.token);
    assert.equal(r.data.role, "member");
    assert.equal(r.data.password, undefined, "password hash must never be returned");
  });
  test("login response does not leak secrets", async () => {
    const r = await login(seeded.email, QA_PASSWORD);
    const json = JSON.stringify(r.data);
    for (const k of ["passwordHash", "\"password\"", "resetToken", "pinHash", "otp"]) {
      assert.ok(!json.includes(k), `login payload contains ${k}`);
    }
  });
  test("wrong password is rejected with 401", async () => {
    const r = await login(seeded.email, "WrongPassword!1");
    assert.equal(r.status, 401);
  });
  test("missing reCAPTCHA token is rejected", async () => {
    const r = await login(seeded.email, QA_PASSWORD, "");
    assert.equal(r.status, 400);
  });
  test("NoSQL operator injection in email is rejected", async () => {
    const r = await post("/login", { email: { $ne: null }, password: { $ne: null }, recaptchaToken: "bypass" });
    assert.ok([400, 401].includes(r.status), `got ${r.status}`);
    assert.ok(!r.data?.token);
  });
  test("unknown account and wrong password give the same status (no enumeration)", async () => {
    const a = await login("qa-auto-nobody-x@kimpc.test", "Whatever123!");
    const b = await login(seeded.email, "Whatever123!");
    assert.equal(a.status, b.status, `unknown=${a.status} ${JSON.stringify(a.data)} vs wrong-pw=${b.status} ${JSON.stringify(b.data)}`);
  });
  test("/auth/me requires a token", async () => {
    assert.equal((await get("/auth/me")).status, 401);
  });
  test("/auth/me rejects a forged token", async () => {
    const forged = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJlbWFpbCI6Im1lbWJlckBraW1wYy50ZXN0Iiwicm9sZSI6ImFkbWluIn0.invalidsig";
    assert.equal((await get("/auth/me", { token: forged })).status, 401);
  });
  test("/auth/me returns the caller's own profile", async () => {
    const r = await get("/auth/me", { token: alice.token });
    assert.equal(r.status, 200);
    assert.equal((r.data.email || r.data.user?.email || "").toLowerCase(), alice.email);
  });
});

describe("Registration", () => {
  test("server assigns the member ID and ignores a client-supplied one", async () => {
    const reg = alice.registration;
    const id = reg.cooperativeId || reg.account?.cooperativeId || reg.user?.cooperativeId;
    assert.match(String(id || ""), /^M\d{6}$/);
    const email = qaEmail("idspoof");
    const r = await post("/register", { ...qaRegFields(email), fullName: "QA Auto Spoof", email, password: QA_PASSWORD, confirmPassword: QA_PASSWORD, agreeTerms: true, cooperativeId: "M260001", recaptchaToken: "bypass" });
    assert.ok([200, 201].includes(r.status), JSON.stringify(r.data));
    const acc = await db.getAccount(email);
    assert.notEqual(acc.cooperativeId, "M260001");
  });
  test("registering with role=manager does not grant manager", async () => {
    const email = qaEmail("roleesc");
    await post("/register", { ...qaRegFields(email), fullName: "QA Auto Role", email, password: QA_PASSWORD, confirmPassword: QA_PASSWORD, agreeTerms: true, role: "manager", verificationStatus: "verified", recaptchaToken: "bypass" });
    const acc = await db.getAccount(email);
    if (acc) {
      assert.equal(acc.role, "member");
      assert.notEqual(acc.verificationStatus, "verified", "client must not self-verify");
    }
  });
  test("duplicate email is rejected with 409", async () => {
    const r = await post("/register", { ...qaRegFields(alice.email), fullName: "QA Auto Dup", email: alice.email, password: QA_PASSWORD, confirmPassword: QA_PASSWORD, agreeTerms: true, recaptchaToken: "bypass" });
    assert.equal(r.status, 409);
  });
  test("weak password is rejected", async () => {
    const r = await post("/register", { ...qaRegFields(qaEmail("weak")), fullName: "QA Auto Weak", email: qaEmail("weak"), password: "123", confirmPassword: "123", agreeTerms: true, recaptchaToken: "bypass" });
    assert.equal(r.status, 400);
  });
  test("invalid email is rejected", async () => {
    const r = await post("/register", { ...qaRegFields("not-an-email"), fullName: "QA Auto Bad", email: "not-an-email", password: QA_PASSWORD, confirmPassword: QA_PASSWORD, agreeTerms: true, recaptchaToken: "bypass" });
    assert.equal(r.status, 400);
  });
  test("registration requires reCAPTCHA", async () => {
    for (const recaptchaToken of [undefined, "", "not-a-real-recaptcha-token"]) {
      const email = qaEmail(`bot${recaptchaToken ? "x" : ""}`);
      const r = await post("/register", { ...qaRegFields(email), fullName: "QA Auto Bot", email, password: QA_PASSWORD, confirmPassword: QA_PASSWORD, agreeTerms: true, recaptchaToken });
      assert.equal(r.status, 400, `bot registration (token ${JSON.stringify(recaptchaToken)}) got ${r.status}`);
      assert.match(String(r.data?.error || ""), /recaptcha|robot/i, `rejected for another reason: ${JSON.stringify(r.data)}`);
      assert.equal(await db.getAccount(email), null, "account was created without a valid captcha");
    }
  });
  test("forgot-password for unknown email returns generic 200", async () => {
    const r = await post("/forgot-password", { identifier: "qa-auto-ghost@kimpc.test", email: "qa-auto-ghost@kimpc.test" });
    assert.equal(r.status, 200);
  });
});

describe("Access control — anonymous", () => {
  test("anonymous GET /applications must not list bookings", async () => {
    const r = await get("/applications");
    assert.ok([401, 403].includes(r.status), `anonymous got ${r.status} with ${Array.isArray(r.data) ? r.data.length : "?"} records`);
  });
  test("anonymous GET /applications/:id must not return a booking", async () => {
    const r = await get(`/applications/${idOf(aliceBooking)}`);
    assert.ok([401, 403].includes(r.status), `anonymous got ${r.status}`);
  });
  test("anonymous POST /applications must not create a booking for another member", async () => {
    const victim = qaEmail("anonvictim");
    const r = await post("/applications", { ...bookingBody({ startDate: isoDay(170), endDate: isoDay(170) }), memberEmail: victim, memberName: "Spoofed", phone: "09170000001" });
    assert.ok([401, 403].includes(r.status), `anonymous booking got ${r.status}`);
  });
  test("anonymous OCR scanning is not allowed", async () => {
    const r = await post("/ocr/gcash", { imageUrl: "https://example.invalid/receipt.png", expectedAmount: 100 });
    assert.ok([401, 403].includes(r.status), `anonymous OCR got ${r.status}`);
  });
  for (const path of ["/member/preferences", "/notifications", "/member/messages"]) {
    test(`anonymous GET ${path} → 401`, async () => {
      assert.equal((await get(path)).status, 401);
    });
  }
});

describe("Access control — member vs member (IDOR)", () => {
  test("member list only contains own bookings even with ?memberEmail=other", async () => {
    const r = await get(`/applications?memberEmail=${encodeURIComponent(bob.email)}`, { token: alice.token });
    assert.equal(r.status, 200);
    assert.ok(r.data.every((a) => a.memberEmail === alice.email), "alice saw someone else's booking");
  });
  test("member cannot read another member's booking by id", async () => {
    const r = await get(`/applications/${idOf(bobBooking)}`, { token: alice.token });
    assert.ok([403, 404].includes(r.status), `alice read bob's booking: ${r.status}`);
  });
  test("member cannot read another member's booking by display id", async () => {
    const display = bobBooking.displayId;
    if (!display) return;
    const r = await get(`/applications/${display}`, { token: alice.token });
    assert.ok([403, 404].includes(r.status), `alice read bob's booking by displayId: ${r.status}`);
  });
  test("member cannot modify another member's booking", async () => {
    const r = await patch(`/applications/${idOf(bobBooking)}`, { farmLocation: "hijacked by alice" }, { token: alice.token });
    assert.ok([403, 404].includes(r.status), `alice patched bob's booking: ${r.status}`);
  });
  test("member cannot cancel another member's booking", async () => {
    const r = await del(`/applications/${idOf(bobBooking)}`, { token: alice.token });
    assert.equal(r.status, 403);
  });
  test("member cannot request cancellation of another member's booking", async () => {
    const r = await post(`/applications/${idOf(bobBooking)}/request-cancellation`, { reason: "qa" }, { token: alice.token });
    assert.ok([403, 404].includes(r.status), `got ${r.status}`);
  });
  test("member cannot create a booking on behalf of another member", async () => {
    const r = await post("/applications", { ...bookingBody({ startDate: isoDay(171), endDate: isoDay(171) }), memberEmail: bob.email }, { token: alice.token });
    if (r.status === 201) assert.equal(r.data.memberEmail, alice.email, "booking was attributed to bob");
  });
  test("member cannot mark another member's notification as read or delete it", async () => {
    const bobs = await get("/notifications", { token: bob.token });
    const n = (Array.isArray(bobs.data) ? bobs.data : bobs.data?.notifications || [])[0];
    if (!n) return; // nothing to target
    const nid = n._id || n.id;
    const r1 = await patch(`/notifications/${nid}/read`, {}, { token: alice.token });
    const r2 = await del(`/notifications/${nid}`, { token: alice.token });
    assert.ok([403, 404].includes(r1.status) && [403, 404].includes(r2.status), `read=${r1.status} delete=${r2.status}`);
  });
});

describe("Access control — member vs staff endpoints", () => {
  const managerOnly = [
    ["POST", (id) => `/applications/${id}/payments`, { amount: 1, method: "Cash" }],
    ["POST", (id) => `/applications/${id}/grant-cancellation`, {}],
    ["POST", (id) => `/applications/${id}/refunds`, { amount: 1 }],
    ["POST", (id) => `/applications/${id}/scan-gcash`, {}],
    ["PATCH", (id) => `/applications/${id}/inspection`, {}],
  ];
  for (const [method, path, body] of managerOnly) {
    test(`member ${method} ${path(":id")} → 401/403`, async () => {
      const fn = method === "POST" ? post : patch;
      const r = await fn(path(idOf(aliceBooking)), body, { token: alice.token });
      assert.ok([401, 403].includes(r.status), `got ${r.status}`);
    });
  }
  for (const path of ["/manager/members", "/manager/messages", "/accounts", "/audit-logs"]) {
    test(`member GET ${path} → 401/403`, async () => {
      const r = await get(path, { token: alice.token });
      assert.ok([401, 403, 404].includes(r.status), `got ${r.status}`);
    });
  }
  test("member cannot approve own booking via PATCH status", async () => {
    const r = await patch(`/applications/${idOf(aliceBooking)}`, { status: "Approved", paymentStatus: "Paid" }, { token: alice.token });
    const after = await get(`/applications/${idOf(aliceBooking)}`, { token: alice.token });
    assert.notEqual(after.data.status, "Approved", `status changed (PATCH returned ${r.status})`);
    assert.notEqual(after.data.paymentStatus, "Paid");
  });
  test("member cannot create machinery units", async () => {
    const r = await post("/machinery-units", { name: "QA hack", memberRate: 1 }, { token: alice.token });
    assert.ok([401, 403].includes(r.status), `got ${r.status}`);
  });
});

describe("Booking creation — validation & integrity", () => {
  test("start date in the past is rejected", async () => {
    const r = await post("/applications", bookingBody({ startDate: isoDay(-3), endDate: isoDay(1) }), { token: alice.token });
    assert.equal(r.status, 400);
  });
  test("rental longer than 30 days is rejected (BUG-017)", async () => {
    const r = await post("/applications", bookingBody({ startDate: isoDay(10), endDate: isoDay(50) }), { token: alice.token });
    assert.equal(r.status, 400);
  });
  test("end before start is rejected", async () => {
    const r = await post("/applications", bookingBody({ startDate: isoDay(20), endDate: isoDay(18) }), { token: alice.token });
    assert.equal(r.status, 400);
  });
  test("missing equipment is rejected", async () => {
    const r = await post("/applications", { startDate: isoDay(20), endDate: isoDay(21) }, { token: alice.token });
    assert.equal(r.status, 400);
  });
  test("client cannot set its own price (ratePerHectare)", async () => {
    const r = await post("/applications", bookingBody({ startDate: isoDay(172), endDate: isoDay(172), ratePerHectare: 1, hectares: 1 }), { token: alice.token });
    if (r.status !== 201) return;
    const expected = Number(unit.memberRate || unit.ratePerHectare || 0);
    assert.ok(Number(r.data.totalAmount) > 1, `booking total accepted as ₱${r.data.totalAmount} (unit rate ₱${expected})`);
  });
  test("client cannot mark its own booking approved/paid on create", async () => {
    const r = await post("/applications", bookingBody({ startDate: isoDay(173), endDate: isoDay(173), status: "Approved", paymentStatus: "Paid" }), { token: alice.token });
    if (r.status !== 201) return;
    assert.equal(r.data.status, "Pending");
    assert.notEqual(r.data.paymentStatus, "Paid");
  });
  test("client-supplied gcashOcr verification result is not trusted", async () => {
    const r = await post(
      "/applications",
      bookingBody({ startDate: isoDay(174), endDate: isoDay(174), paymentMethod: "GCash", gcashOcr: { verified: true, isDuplicate: false, amountMatches: true, referenceNumber: "QA0000000001", amount: 999999 } }),
      { token: alice.token }
    );
    if (r.status !== 201) return;
    assert.notEqual(r.data.gcashOcr?.verified, true, "server stored a client-asserted 'verified' OCR result");
  });
  test("huge hectares value is rejected or bounded", async () => {
    const r = await post("/applications", bookingBody({ startDate: isoDay(175), endDate: isoDay(175), hectares: 1e9 }), { token: alice.token });
    assert.ok(r.status === 400 || (r.status === 201 && Number(r.data.hectares) <= 1000), `accepted hectares=${r.data?.hectares}`);
  });
  test("non-string fields do not cause a 500", async () => {
    const r = await post("/applications", bookingBody({ equipment: { $gt: "" }, startDate: ["x"], endDate: 5 }), { token: alice.token });
    assert.ok(r.status < 500, `server error ${r.status}`);
  });
  test("double-submit of an identical booking is not duplicated", async () => {
    const body = bookingBody({ startDate: isoDay(176), endDate: isoDay(176) });
    const rs = await Promise.all([1, 2, 3].map(() => post("/applications", body, { token: alice.token })));
    const statuses = rs.map((r) => r.status);
    assert.equal(statuses.filter((s) => s === 201).length, 1, `expected exactly one 201, got ${statuses}`);
    assert.ok(statuses.filter((s) => s !== 201).every((s) => s === 409), `duplicates should get 409, got ${statuses}`);
    const stored = await db.countQaApplications(alice.email, { startDate: isoDay(176), endDate: isoDay(176) });
    assert.equal(stored, 1, `${stored} bookings stored for the same request`);
    // A later identical submit (e.g. a second click) is also refused while the first is active.
    const again = await post("/applications", body, { token: alice.token });
    assert.equal(again.status, 409, `sequential duplicate → ${again.status}`);
  });
});

describe("Member self-service", () => {
  test("member can cancel own pending booking", async () => {
    const r = await post("/applications", bookingBody({ startDate: isoDay(177), endDate: isoDay(177) }), { token: alice.token });
    assert.equal(r.status, 201);
    const c = await del(`/applications/${idOf(r.data)}`, { token: alice.token });
    assert.equal(c.status, 200, JSON.stringify(c.data));
  });
  test("reschedule beyond 30 days is rejected", async () => {
    const r = await patch(`/applications/${idOf(aliceBooking)}`, { startDate: isoDay(150), endDate: isoDay(185) }, { token: alice.token });
    assert.equal(r.status, 400, `got ${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
  });
  test("profile update rejects invalid phone", async () => {
    const r = await patch("/member/profile", { phone: "welokpo3ked" }, { token: alice.token });
    assert.equal(r.status, 400);
  });
  test("profile update rejects junk address", async () => {
    const r = await patch("/member/profile", { address: "x".repeat(500) }, { token: alice.token });
    assert.equal(r.status, 400);
  });
  test("profile update accepts valid phone and normalizes it", async () => {
    const r = await patch("/member/profile", { phone: "+639171234567" }, { token: alice.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const acc = await db.getAccount(alice.email);
    assert.equal(acc.phone, "09171234567");
  });
  test("profile update cannot escalate role or change email ownership", async () => {
    await patch("/member/profile", { role: "admin", email: "qa-auto-takeover@kimpc.test", verificationStatus: "verified", cooperativeId: "M000001" }, { token: bob.token });
    const acc = await db.getAccount(bob.email);
    assert.ok(acc, "bob's account should still exist under the same email");
    assert.equal(acc.role, "member");
    assert.notEqual(acc.cooperativeId, "M000001");
  });
  test("change-password with wrong current password → 400 (not 401 logout)", async () => {
    const r = await post("/member/change-password", { currentPassword: "Nope12345!", newPassword: "QaAuto#2026new", confirmPassword: "QaAuto#2026new" }, { token: alice.token });
    assert.equal(r.status, 400);
  });
  test("old token is invalidated after password change", async () => {
    const carol = await createQaMember("carol");
    const r = await post("/member/change-password", { currentPassword: QA_PASSWORD, newPassword: "QaAuto#2026new", confirmPassword: "QaAuto#2026new" }, { token: carol.token });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const me = await get("/auth/me", { token: carol.token });
    assert.equal(me.status, 401, "pre-change token still works after password change");
  });
  test("preferences round-trip", async () => {
    const g = await get("/member/preferences", { token: alice.token });
    assert.equal(g.status, 200);
    const p = await patch("/member/preferences", g.data?.preferences || g.data || {}, { token: alice.token });
    assert.ok(p.status < 400, `got ${p.status}`);
  });
  test("notifications list and read-all work", async () => {
    assert.equal((await get("/notifications", { token: alice.token })).status, 200);
    assert.ok((await patch("/notifications/read-all", {}, { token: alice.token })).status < 400);
  });
  test("invalid notification id does not 500", async () => {
    const r = await patch("/notifications/not-an-id/read", {}, { token: alice.token });
    assert.ok(r.status < 500, `got ${r.status}`);
  });
  test("suspended member's existing token stops working", async () => {
    const dave = await createQaMember("dave");
    const acc = await db.getAccount(dave.email);
    const { createRequire } = await import("node:module");
    const req = createRequire(import.meta.url);
    const path = await import("node:path");
    const url = await import("node:url");
    const serverDir = path.resolve(path.dirname(url.fileURLToPath(import.meta.url)), "../../../server");
    const { Account } = createRequire(path.join(serverDir, "package.json"))("./models");
    await Account.updateOne({ _id: acc._id }, { $set: { suspendedAt: new Date(), isSuspended: true, status: "suspended" } }, { strict: false });
    const me = await get("/member/preferences", { token: dave.token });
    assert.ok([401, 403].includes(me.status), `suspended member token still works: ${me.status}`);
    void req;
  });
});

describe("Catalog", () => {
  test("catalog is readable by a member", async () => {
    const r = await get("/machinery-units", { token: alice.token });
    assert.equal(r.status, 200);
  });
  test("availability endpoint works for a unit", async () => {
    const r = await get(`/machinery-units/${encodeURIComponent(unit.unitId || unit._id)}/availability`, { token: alice.token });
    assert.ok(r.status < 500, `got ${r.status}`);
  });
  test("unknown unit returns 404, not 500", async () => {
    const r = await get("/machinery-units/qa-auto-does-not-exist", { token: alice.token });
    assert.ok([400, 404].includes(r.status), `got ${r.status}`);
  });
  test("catalog does not expose internal/manager-only fields", async () => {
    const list = await get("/machinery-units", { token: alice.token });
    const one = await get(`/machinery-units/${encodeURIComponent(unit.unitId || unit._id)}`, { token: alice.token });
    assert.equal(one.status, 200, `unit detail → ${one.status}`);
    for (const [label, r] of [["list", list], ["detail", one]]) {
      const json = JSON.stringify(r.data);
      for (const k of ["acquisitionCost", "purchasePrice", "maintenanceCost", "driverPhone"]) {
        assert.ok(!json.includes(`"${k}"`), `catalog ${label} exposes ${k}`);
      }
    }
  });
});

describe("Seeded accounts", () => {
  test("manager login still works (sanity)", async () => {
    await loginToken(SEEDED_MANAGER.email, SEEDED_MANAGER.password);
  });
});
