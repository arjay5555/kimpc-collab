// P1: role-based access control and input validation.
const { test, expect, BASE_URL, day, auth, insertBooking, jwt, Application } = require("./helpers");

const book = (request, token, body) =>
  request.post(`${BASE_URL}/api/applications`, {
    headers: auth(token),
    data: { equipment: "QA Tractor Alpha", machineryUnitId: "QA-TR-01", hectares: 1, startDate: day(5), endDate: day(6), farmLocation: "QA Farm", paymentMethod: "Cash", ...body },
  });

test.describe("Access control", () => {
  test("TC-27 [negative] unauthenticated GET /api/applications must not list bookings", async ({ request, seed }) => {
    await insertBooking({});
    const res = await request.get(`${BASE_URL}/api/applications`);
    const body = await res.json().catch(() => null);
    const leaked = Array.isArray(body) ? body.length : 0;
    const sample = Array.isArray(body) && body[0] ? Object.keys(body[0]).filter((k) => /email|phone|Name|farm/i.test(k)).join(",") : "";
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}; records returned=${leaked}; PII fields present: ${sample}` });
    expect(res.status()).toBe(401);
  });

  test("TC-28 [negative] member B cannot read member A's booking by id", async ({ request, tokens }) => {
    const a = await insertBooking({ memberEmail: "qa.member.a@example.test", memberName: "QA Member A" });
    const res = await request.get(`${BASE_URL}/api/applications/${a.id}`, { headers: auth(tokens.memberB) });
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}` });
    expect([403, 404]).toContain(res.status());
  });

  test("TC-29 [positive] member list is scoped to own bookings even with ?memberEmail=other", async ({ request, tokens }) => {
    await insertBooking({ memberEmail: "qa.member.a@example.test" });
    await insertBooking({ memberEmail: "qa.member.b@example.test", startDate: day(20), endDate: day(20) });
    const res = await request.get(`${BASE_URL}/api/applications?memberEmail=qa.member.a@example.test`, { headers: auth(tokens.memberB) });
    const body = await res.json();
    expect(body.every((x) => x.memberEmail === "qa.member.b@example.test")).toBe(true);
  });

  test("TC-30 [negative] unauthenticated POST /api/applications cannot create a booking under another member's identity", async ({ request, seed }) => {
    const res = await request.post(`${BASE_URL}/api/applications`, {
      data: { memberEmail: "qa.member.a@example.test", equipment: "QA Tractor Alpha", machineryUnitId: "QA-TR-01", hectares: 1, startDate: day(5), endDate: day(5) },
    });
    const n = await Application.countDocuments({ memberEmail: "qa.member.a@example.test" });
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}; bookings now owned by member A: ${n}` });
    expect(res.status()).toBe(401);
  });

  test("TC-31 [negative] member cannot edit another member's booking", async ({ request, tokens }) => {
    const a = await insertBooking({ memberEmail: "qa.member.a@example.test", status: "Pending" });
    const res = await request.patch(`${BASE_URL}/api/applications/${a.id}`, { headers: auth(tokens.memberB), data: { farmLocation: "hijack" } });
    expect(res.status()).toBe(403);
  });

  test("TC-32 [negative] member cannot approve their own booking", async ({ request, tokens }) => {
    const a = await insertBooking({ memberEmail: "qa.member.a@example.test", status: "Pending" });
    const res = await request.patch(`${BASE_URL}/api/applications/${a.id}`, { headers: auth(tokens.memberA), data: { status: "Approved" } });
    expect(res.status()).toBe(403);
  });

  test("TC-33 [negative] member cannot record a payment", async ({ request, tokens }) => {
    const a = await insertBooking({ memberEmail: "qa.member.a@example.test" });
    const res = await request.post(`${BASE_URL}/api/applications/${a.id}/payments`, { headers: auth(tokens.memberA), data: { amount: 3000 } });
    expect(res.status()).toBe(403);
  });

  test("TC-34 [negative] member cannot create POS walk-in bookings or settlements", async ({ request, tokens }) => {
    const pos = await request.post(`${BASE_URL}/api/manager/pos-booking`, { headers: auth(tokens.memberA), data: { farmerName: "x", equipment: "QA Tractor Alpha", startDate: day(5), endDate: day(5) } });
    const set = await request.post(`${BASE_URL}/api/manager/pos-settlement`, { headers: auth(tokens.memberA), data: { rentalId: "x" } });
    expect(pos.status()).toBe(403);
    expect(set.status()).toBe(403);
  });

  test("TC-35 [negative] member cannot directly cancel an Approved booking (must request)", async ({ request, tokens }) => {
    const a = await insertBooking({ memberEmail: "qa.member.a@example.test", status: "Approved" });
    const res = await request.patch(`${BASE_URL}/api/applications/${a.id}`, { headers: auth(tokens.memberA), data: { status: "Cancelled" } });
    expect(res.status()).toBe(400);
  });

  test("TC-36 [negative] JWT signed with the secret hard-coded in source must be rejected", async ({ request, seed }) => {
    // server/.env defines no JWT_SECRET, so the code falls back to a literal string committed in
    // middleware/authenticate.js and routes/routeHelpers.js. Anyone with repo access can mint tokens.
    const forged = jwt.sign({ id: String(seed.manager._id), email: seed.manager.email, role: "manager", tokenVersion: 0 }, "minders-secret-jwt-key-cooperative-2026", { expiresIn: "1h" });
    const res = await request.get(`${BASE_URL}/api/manager/transactions`, { headers: auth(forged) });
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()} with forged manager token` });
    expect(res.status()).toBe(401);
  });
});

test.describe("Input validation", () => {
  test("TC-37 [negative] missing dates -> 400", async ({ request, tokens }) => {
    const res = await book(request, tokens.memberA, { startDate: "", endDate: "" });
    expect(res.status()).toBe(400);
  });

  test("TC-38 [negative] unknown machineryUnitId -> 404", async ({ request, tokens }) => {
    const res = await book(request, tokens.memberA, { machineryUnitId: "NOPE-999" });
    expect(res.status()).toBe(404);
  });

  test("TC-39 [negative] farmLocation over 500 chars -> 400", async ({ request, tokens }) => {
    const res = await book(request, tokens.memberA, { farmLocation: "x".repeat(501) });
    expect(res.status()).toBe(400);
  });

  test("TC-40 [negative] member without a mobile number cannot book", async ({ request, seed }) => {
    const login = await request.post(`${BASE_URL}/api/login`, { data: { email: "qa.member.nophone@example.test", password: "QaPass123!", recaptchaToken: "bypass" } });
    const { token } = await login.json();
    const res = await book(request, token, {});
    expect(res.status()).toBe(400);
  });

  test("TC-41 [negative] zero / negative hectares must be rejected, not silently coerced", async ({ request, tokens }) => {
    const res = await book(request, tokens.memberA, { hectares: -5 });
    const body = await res.json();
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}; stored hectares=${body.hectares}; total=${body.totalAmount}` });
    expect(res.status()).toBe(400);
  });
});
