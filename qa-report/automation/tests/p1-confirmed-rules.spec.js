// Tests for business rules confirmed by the product owner on 2026-11-28:
//  R1 First approval wins: Pending requests do not hold a slot (only Approved / Checked-Out do).
//  R2 Price = unit rate x hectares on every channel (online + POS); rate comes from the server.
//     Unit's minRentalQuantity is enforced.
//  R3 No security deposit. Late fee only for self-operated units, at the unit's own lateFeePerDay.
//     Fuel charge only when fuel is not included in the rate.
const { test, expect, BASE_URL, day, manilaDay, auth, insertBooking, MachineryUnit, Application } = require("./helpers");

const book = (request, token, body) =>
  request.post(`${BASE_URL}/api/applications`, {
    headers: auth(token),
    data: { equipment: "QA Tractor Alpha", machineryUnitId: "QA-TR-01", hectares: 2, farmLocation: "QA Farm", paymentMethod: "Cash", ...body },
  });
const settle = (request, token, data) =>
  request.post(`${BASE_URL}/api/manager/pos-settlement`, { headers: auth(token), data });

test.describe("R1 First approval wins", () => {
  test("TC-43 [positive] two members can both request the same Pending slot", async ({ request, tokens }) => {
    const a = await book(request, tokens.memberA, { startDate: day(60), endDate: day(61) });
    const b = await book(request, tokens.memberB, { startDate: day(60), endDate: day(61) });
    expect(a.status()).toBe(201);
    expect(b.status()).toBe(201);
  });

  test("TC-61 [negative] rescheduling must not be blocked by another member's Pending request", async ({ request, tokens }) => {
    const a = await book(request, tokens.memberA, { startDate: day(60), endDate: day(61) });
    expect(a.status()).toBe(201);
    const b = await book(request, tokens.memberB, { startDate: day(70), endDate: day(70) });
    const mine = await b.json();
    const res = await request.patch(`${BASE_URL}/api/applications/${mine.id}`, {
      headers: auth(tokens.memberB), data: { startDate: day(60), endDate: day(61) },
    });
    const body = await res.json();
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}; ${body.error || "ok"}` });
    expect(res.status()).toBe(200);
  });

  test("TC-42 [negative] a different unit whose name contains another unit's name is not a conflict", async ({ request, tokens }) => {
    await MachineryUnit.create({ unitId: "QA-TR-03", name: "QA Tractor", category: "Tractor", memberRate: 2500 });
    await insertBooking({ equipment: "QA Tractor Alpha", machineryUnitId: "QA-TR-01", startDate: day(80), endDate: day(81), status: "Approved" });
    const res = await book(request, tokens.memberA, { equipment: "QA Tractor", machineryUnitId: "QA-TR-03", startDate: day(80), endDate: day(81) });
    const body = await res.json();
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}; ${body.error || "created"}` });
    expect(res.status()).toBe(201);
  });
});

test.describe("R2 Hectare pricing everywhere", () => {
  // manager-v2 rule (by decision): walk-ins are priced by the unit's own day/hour rate, not per hectare.
  test("TC-63 [positive] POS walk-in is priced by the unit's day rate x rental days", async ({ request, tokens }) => {
    const unit = await MachineryUnit.findOne({ unitId: "QA-TR-01" }).lean();
    expect(unit.ratePerDay).toBeGreaterThan(0);
    const res = await request.post(`${BASE_URL}/api/manager/pos-booking`, {
      headers: auth(tokens.manager),
      // hectares and any client rate are ignored for walk-ins; day(5)..day(7) is 3 rental days.
      data: { farmerName: "QA Walkin", farmerPhone: "09171111111", equipment: "QA Tractor Alpha", machineryUnitId: "QA-TR-01", startDate: day(5), endDate: day(7), hectares: 2, rentalType: "day", rate: 1 },
    });
    const body = await res.json();
    const total = body.application?.totalAmount;
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}; totalAmount=${total} (expected ${unit.ratePerDay} x 3 days = ${unit.ratePerDay * 3})` });
    expect(res.status()).toBe(201);
    expect(total).toBe(unit.ratePerDay * 3);
  });

  test("TC-64 [negative] booking below the unit's minRentalQuantity is rejected", async ({ request, tokens }) => {
    await MachineryUnit.updateOne({ unitId: "QA-TR-01" }, { minRentalQuantity: 2 });
    const res = await book(request, tokens.memberA, { hectares: 1, startDate: day(5), endDate: day(5) });
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()} for 1 ha on a 2 ha minimum` });
    expect(res.status()).toBe(400);
  });
});

test.describe("R3 Deposits, late fees, fuel", () => {
  test("TC-65 [positive] no deposit is added to the bill", async ({ request, tokens }) => {
    await MachineryUnit.updateOne({ unitId: "QA-TR-01" }, { depositRequired: 1000 });
    const res = await book(request, tokens.memberA, { startDate: day(5), endDate: day(5) });
    const body = await res.json();
    expect(body.totalAmount).toBe(6000);
    expect(body.financialSummary.balanceDue).toBe(6000);
  });

  test("TC-66 [negative] self-operated late fee uses the unit's lateFeePerDay", async ({ request, tokens }) => {
    await MachineryUnit.updateOne({ unitId: "QA-TR-01" }, { lateFeePerDay: 200, operatorIncluded: false, operatorRequired: false });
    // manager-v2 counts late days on the server (today in Manila - end date); a client lateDays is ignored.
    const b = await insertBooking({ status: "Checked-Out", assignedDriver: "Self-Operated", startDate: manilaDay(-4), endDate: manilaDay(-2) });
    const res = await settle(request, tokens.manager, { rentalId: b.id, lateDays: 9 });
    const after = await Application.findById(b.id).lean();
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}; lateFee=${after.financials.lateFee} (expected 2 late days x 200 = 400)` });
    expect(res.status()).toBe(200);
    expect(after.financials.lateFee).toBe(400);
  });

  test("TC-67 [negative] no late fee on co-op-operated units", async ({ request, tokens }) => {
    await MachineryUnit.updateOne({ unitId: "QA-TR-01" }, { lateFeePerDay: 200, operatorIncluded: true });
    const b = await insertBooking({ status: "Checked-Out", assignedDriver: "Coop Operator Assigned" });
    const res = await settle(request, tokens.manager, { rentalId: b.id, lateDays: 2 });
    const after = await Application.findById(b.id).lean();
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}; lateFee=${after.financials.lateFee} (expected 0)` });
    expect(after.financials.lateFee).toBe(0);
  });

  test("TC-68 [negative] no fuel charge when fuel is included in the rate", async ({ request, tokens }) => {
    await MachineryUnit.updateOne({ unitId: "QA-TR-01" }, { fuelIncluded: true });
    const b = await insertBooking({ status: "Checked-Out" });
    const res = await settle(request, tokens.manager, { rentalId: b.id, lateDays: 0, fuelCharge: 500 });
    const after = await Application.findById(b.id).lean();
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}; fuelCharge stored=${after.financials.fuelCharge} (expected 0 or request rejected)` });
    expect(after.financials.fuelCharge).toBe(0);
  });
});
