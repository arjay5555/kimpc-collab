// P1: pricing, payment, late-fee math.
const { test, expect, BASE_URL, day, manilaDay, auth, insertBooking, Application, MachineryUnit } = require("./helpers");

const book = (request, token, body) =>
  request.post(`${BASE_URL}/api/applications`, {
    headers: auth(token),
    data: { equipment: "QA Tractor Alpha", machineryUnitId: "QA-TR-01", hectares: 2, startDate: day(5), endDate: day(6), farmLocation: "QA Farm", paymentMethod: "Cash", ...body },
  });

test.describe("Pricing", () => {
  test("TC-17 [negative] client-supplied ratePerHectare must not override the unit's rate", async ({ request, tokens }) => {
    const res = await book(request, tokens.memberA, { ratePerHectare: 1 });
    const body = await res.json();
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}; ratePerHectare=${body.ratePerHectare}; totalAmount=${body.totalAmount} (unit memberRate 3000, 2 ha)` });
    expect(res.status()).toBe(201);
    expect(body.totalAmount).toBe(6000);
  });

  test("TC-18 [negative] negative ratePerHectare must not produce a negative/zero total", async ({ request, tokens }) => {
    const res = await book(request, tokens.memberA, { ratePerHectare: -500 });
    const body = await res.json();
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}; totalAmount=${body.totalAmount}` });
    if (res.status() === 201) expect(body.totalAmount).toBeGreaterThan(0);
    else expect(res.status()).toBe(400);
  });

  test("TC-19 [positive] total = unit memberRate x hectares when no rate is sent", async ({ request, tokens }) => {
    const res = await book(request, tokens.memberA, { hectares: 2.5 });
    expect(res.status()).toBe(201);
    expect((await res.json()).totalAmount).toBe(7500);
  });
});

test.describe("Payments", () => {
  test("TC-20 [negative] payment above remaining balance -> 400", async ({ request, tokens }) => {
    const b = await insertBooking({ totalAmount: 3000 });
    const res = await request.post(`${BASE_URL}/api/applications/${b.id}/payments`, { headers: auth(tokens.manager), data: { amount: 3500, paymentMethod: "Cash" } });
    expect(res.status()).toBe(400);
  });

  test("TC-21 [positive] partial then final payment settles the balance exactly", async ({ request, tokens }) => {
    const b = await insertBooking({ totalAmount: 3000 });
    const p1 = await request.post(`${BASE_URL}/api/applications/${b.id}/payments`, { headers: auth(tokens.manager), data: { amount: 1000 } });
    expect(p1.status()).toBe(201);
    const p2 = await request.post(`${BASE_URL}/api/applications/${b.id}/payments`, { headers: auth(tokens.manager), data: { amount: 2000 } });
    expect(p2.status()).toBe(201);
    const s = (await p2.json()).application.financialSummary;
    expect(s.grossPaid).toBe(3000);
    expect(s.balanceDue).toBe(0);
    expect(s.paymentStatus).toBe("Paid");
  });

  test("TC-22 [edge] retried payment with same idempotency key is recorded once", async ({ request, tokens }) => {
    const b = await insertBooking({ totalAmount: 3000 });
    const send = () => request.post(`${BASE_URL}/api/applications/${b.id}/payments`, { headers: { ...auth(tokens.manager), "Idempotency-Key": "qa-key-1" }, data: { amount: 1000 } });
    await send();
    await send();
    const after = await Application.findById(b.id).lean();
    expect(after.paymentHistory.length).toBe(1);
  });

  test("TC-23 [edge] concurrent payments must not exceed the booking total", async ({ request, tokens }) => {
    const b = await insertBooking({ totalAmount: 3000 });
    const send = (k) => request.post(`${BASE_URL}/api/applications/${b.id}/payments`, { headers: { ...auth(tokens.manager), "Idempotency-Key": k }, data: { amount: 3000 } });
    const res = await Promise.all([send("qa-c1"), send("qa-c2")]);
    const after = await Application.findById(b.id).lean();
    const paid = after.paymentHistory.filter((p) => !p.isVoided).reduce((s, p) => s + p.amount, 0);
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.map((r) => r.status()).join(", ")}; entries=${after.paymentHistory.length}; total recorded=₱${paid} on ₱3000 booking` });
    expect(paid).toBeLessThanOrEqual(3000);
  });
});

test.describe("Late fees / return settlement", () => {
  test("TC-24 [positive] late fee = lateDays x lateFeePerDay and is added to the charge", async ({ request, tokens }) => {
    // Updated for rule R3 (2026-11-28): the late fee rate comes from the unit, not the request.
    await MachineryUnit.updateOne({ unitId: "QA-TR-01" }, { lateFeePerDay: 150 });
    // manager-v2 counts late days on the server (today in Manila - end date); a client lateDays is ignored.
    const b = await insertBooking({ totalAmount: 3000, status: "Checked-Out", startDate: manilaDay(-4), endDate: manilaDay(-2) });
    const res = await request.post(`${BASE_URL}/api/manager/pos-settlement`, { headers: auth(tokens.manager), data: { rentalId: b.id, lateDays: 9 } });
    expect(res.status()).toBe(200);
    const after = await Application.findById(b.id);
    expect(after.financials.lateFee).toBe(300);
    expect(after.toJSON().financialSummary.rentalCharge).toBe(3300);
  });

  test("TC-25 [negative] negative lateDays / charges must be rejected", async ({ request, tokens }) => {
    const b = await insertBooking({ totalAmount: 3000, status: "Checked-Out" });
    const res = await request.post(`${BASE_URL}/api/manager/pos-settlement`, { headers: auth(tokens.manager), data: { rentalId: b.id, lateDays: -5, lateFeePerDay: 100, repairCost: -1000 } });
    const body = await res.json();
    const tx = await Application.db.collection("transactions").find({}).toArray();
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}; settlement=${JSON.stringify(body.settlement)}; ledger rows=${tx.length}` });
    expect(res.status()).toBe(400);
  });

  test("TC-26 [negative] settlement on a booking that was never checked out must be rejected", async ({ request, tokens }) => {
    const b = await insertBooking({ status: "Cancelled" });
    const res = await request.post(`${BASE_URL}/api/manager/pos-settlement`, { headers: auth(tokens.manager), data: { rentalId: b.id, lateDays: 0 } });
    const after = await Application.findById(b.id).lean();
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}; status now "${after.status}"` });
    expect(after.status).toBe("Cancelled");
  });
});
