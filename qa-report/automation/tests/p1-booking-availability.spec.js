// P1: double-booking, concurrency, date/availability logic, equipment status.
const { test, expect, BASE_URL, day, auth, insertBooking, MachineryMaintenance, MachineryUnit, Application } = require("./helpers");

const book = (request, token, body) =>
  request.post(`${BASE_URL}/api/applications`, {
    headers: auth(token),
    data: { equipment: "QA Tractor Alpha", machineryUnitId: "QA-TR-01", hectares: 2, farmLocation: "QA Farm", paymentMethod: "Cash", ...body },
  });
const setStatus = (request, token, id, status, extra = {}) =>
  request.patch(`${BASE_URL}/api/applications/${id}`, { headers: auth(token), data: { status, ...extra } });

test.describe("Booking creation & double-booking", () => {
  test("TC-01 [positive] member books an available unit -> 201 Pending, server-priced", async ({ request, tokens }) => {
    const res = await book(request, tokens.memberA, { startDate: day(5), endDate: day(6) });
    expect(res.status()).toBe(201);
    const body = await res.json();
    expect(body.status).toBe("Pending");
    expect(body.memberEmail).toBe("qa.member.a@example.test");
    expect(body.totalAmount).toBe(3000 * 2);
  });

  test("TC-02 [negative] booking overlapping an Approved booking on same unit -> 409", async ({ request, tokens }) => {
    await insertBooking({ startDate: day(10), endDate: day(12), status: "Approved" });
    const res = await book(request, tokens.memberA, { startDate: day(12), endDate: day(14) });
    expect(res.status()).toBe(409);
  });

  test("TC-03 [edge] booking starting the day after an Approved booking ends -> 201", async ({ request, tokens }) => {
    await insertBooking({ startDate: day(10), endDate: day(12), status: "Approved" });
    const res = await book(request, tokens.memberA, { startDate: day(13), endDate: day(14) });
    expect(res.status()).toBe(201);
  });

  test("TC-04 [negative] approving a Pending booking that overlaps an Approved one -> 409", async ({ request, tokens }) => {
    await insertBooking({ startDate: day(10), endDate: day(12), status: "Approved" });
    const pending = await insertBooking({ memberEmail: "qa.member.a@example.test", startDate: day(11), endDate: day(11), status: "Pending" });
    const res = await setStatus(request, tokens.manager, pending.id, "Approved");
    expect(res.status()).toBe(409);
  });

  test("TC-05 [edge] concurrent approval of two overlapping Pending bookings -> at most one Approved", async ({ request, tokens }) => {
    const a = await insertBooking({ memberEmail: "qa.member.a@example.test", startDate: day(20), endDate: day(22), status: "Pending" });
    const b = await insertBooking({ memberEmail: "qa.member.b@example.test", startDate: day(21), endDate: day(23), status: "Pending" });
    const results = await Promise.all([
      setStatus(request, tokens.manager, a.id, "Approved"),
      setStatus(request, tokens.admin, b.id, "Approved"),
    ]);
    const statuses = results.map((r) => r.status());
    const approvedCount = await Application.countDocuments({ _id: { $in: [a._id, b._id] }, status: "Approved" });
    test.info().annotations.push({ type: "observed", description: `HTTP ${statuses.join(", ")}; approved in DB: ${approvedCount}` });
    expect(approvedCount).toBeLessThanOrEqual(1);
  });

  test("TC-06 [negative] member edits Pending booking to a unit already Approved for those dates -> 409", async ({ request, tokens }) => {
    await insertBooking({ equipment: "QA Tractor Beta", machineryUnitId: "QA-TR-02", startDate: day(30), endDate: day(31), status: "Approved" });
    const create = await book(request, tokens.memberA, { startDate: day(30), endDate: day(31) });
    expect(create.status()).toBe(201);
    const mine = await create.json();
    const res = await request.patch(`${BASE_URL}/api/applications/${mine.id}`, {
      headers: auth(tokens.memberA),
      data: { equipment: "QA Tractor Beta" },
    });
    const after = await Application.findById(mine.id).lean();
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}; stored equipment="${after.equipment}", machineryUnitId="${after.machineryUnitId}"` });
    expect(res.status()).toBe(409);
  });

  test("TC-07 [negative] manager 'decline cancellation' on a Cancelled booking must not resurrect it over another Approved booking", async ({ request, tokens }) => {
    await insertBooking({ memberEmail: "qa.member.a@example.test", startDate: day(40), endDate: day(41), status: "Approved" });
    const cancelled = await insertBooking({ startDate: day(40), endDate: day(41), status: "Cancelled" });
    const res = await request.post(`${BASE_URL}/api/applications/${cancelled.id}/decline-cancellation`, {
      headers: auth(tokens.manager), data: { reason: "QA" },
    });
    const after = await Application.findById(cancelled.id).lean();
    const approvedSameSlot = await Application.countDocuments({ machineryUnitId: "QA-TR-01", status: "Approved", startDate: day(40) });
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}; status now "${after.status}"; Approved bookings for slot: ${approvedSameSlot}` });
    expect(res.status()).toBeGreaterThanOrEqual(400);
    expect(after.status).toBe("Cancelled");
  });

  test("TC-08 [negative] POS walk-in booking overlapping an Approved booking -> 409", async ({ request, tokens }) => {
    await insertBooking({ startDate: day(10), endDate: day(12), status: "Approved" });
    const res = await request.post(`${BASE_URL}/api/manager/pos-booking`, {
      headers: auth(tokens.manager),
      data: { farmerName: "QA Walkin", farmerPhone: "09171111111", equipment: "QA Tractor Alpha", machineryUnitId: "QA-TR-01", startDate: day(11), endDate: day(11), rate: 1000 },
    });
    expect(res.status()).toBe(409);
  });
});

test.describe("Date & availability logic", () => {
  test("TC-09 [negative] end date before start date -> 400", async ({ request, tokens }) => {
    const res = await book(request, tokens.memberA, { startDate: day(8), endDate: day(6) });
    expect(res.status()).toBe(400);
  });

  test("TC-10 [edge] single-day booking (start = end) -> 201", async ({ request, tokens }) => {
    const res = await book(request, tokens.memberA, { startDate: day(8), endDate: day(8) });
    expect(res.status()).toBe(201);
  });

  test("TC-11 [negative] member booking with a start date in the past -> 400", async ({ request, tokens }) => {
    const res = await book(request, tokens.memberA, { startDate: day(-3), endDate: day(-2) });
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}` });
    expect(res.status()).toBe(400);
  });

  test("TC-12 [negative] non-ISO date format must be rejected (cannot bypass overlap check)", async ({ request, tokens }) => {
    const s = day(50); // YYYY-MM-DD
    await insertBooking({ startDate: s, endDate: day(52), status: "Approved" });
    // Multi-day range in MM/DD/YYYY that sits inside the Approved window.
    // (A single-day MM/DD/YYYY range is rejected only incidentally: no end-of-day normalisation
    // makes end == start, which trips the "end after start" check.)
    const us = (iso) => { const [y, m, d] = iso.split("-"); return `${m}/${d}/${y}`; };
    const usFormat = `${us(day(51))} -> ${us(day(52))}`;
    const res = await book(request, tokens.memberA, { startDate: us(day(51)), endDate: us(day(52)) });
    const created = res.status() === 201 ? await res.json() : null;
    let approveStatus = "n/a";
    if (created) {
      const ap = await setStatus(request, tokens.manager, created.id, "Approved");
      approveStatus = ap.status();
    }
    test.info().annotations.push({ type: "observed", description: `create HTTP ${res.status()} (dates "${usFormat}"); approve HTTP ${approveStatus}` });
    expect(res.status()).toBe(400);
  });
});

test.describe("Equipment status", () => {
  test("TC-13 [negative] booking a unit Under Maintenance -> 400", async ({ request, tokens }) => {
    const res = await book(request, tokens.memberA, { equipment: "QA Maint Unit", machineryUnitId: "QA-MT-01", startDate: day(5), endDate: day(5) });
    expect(res.status()).toBe(400);
  });

  test("TC-14 [negative] booking a Retired unit -> 400", async ({ request, tokens }) => {
    const res = await book(request, tokens.memberA, { equipment: "QA Retired Unit", machineryUnitId: "QA-RT-01", startDate: day(5), endDate: day(5) });
    expect(res.status()).toBe(400);
  });

  test("TC-15 [negative] booking dates overlapping a scheduled maintenance window -> 409", async ({ request, tokens }) => {
    await MachineryMaintenance.create({ equipmentUnitId: "QA-TR-01", equipmentName: "QA Tractor Alpha", startDate: day(15), endDate: day(16), status: "Scheduled Maintenance", reason: "QA" });
    const res = await book(request, tokens.memberA, { startDate: day(16), endDate: day(17) });
    expect(res.status()).toBe(409);
  });

  test("TC-16 [negative] approving a Pending booking after its unit went Under Maintenance -> rejected", async ({ request, tokens }) => {
    const create = await book(request, tokens.memberA, { startDate: day(25), endDate: day(26) });
    expect(create.status()).toBe(201);
    const pending = await create.json();
    const unit = await MachineryUnit.findOne({ unitId: "QA-TR-01" });
    unit.operatingCondition = "Under Maintenance";
    await unit.save();
    await MachineryMaintenance.create({ equipmentUnitId: "QA-TR-01", equipmentName: "QA Tractor Alpha", startDate: day(24), endDate: day(27), status: "In Repair", reason: "QA breakdown", maintenanceType: "Emergency Breakdown" });
    const res = await setStatus(request, tokens.manager, pending.id, "Approved");
    test.info().annotations.push({ type: "observed", description: `HTTP ${res.status()}` });
    expect(res.status()).toBeGreaterThanOrEqual(400);
  });
});
