# 04 — Bug Reports (reproduced only)

Every bug below was reproduced by an automated test in `automation/tests/`. None is inferred from code reading alone; code locations are given to help triage. Gaps that depend on unanswered business rules (G1–G4 in `01-exploration-and-gaps.md`) are **not** filed as bugs.

**Environment (all bugs):** branch `Updated-System-1` @ `f59f672` plus uncommitted client changes (server untouched). `server/app.js` on Node v24.21.0, Windows 11. Local `mongod` 9.0 (fresh DB, seeded by test fixtures). No `JWT_SECRET` set, matching `server/.env`. Called through the HTTP API with Playwright 1.65.1.

**Severity scale:** Critical = exploitable without valid credentials, or direct money/data loss · High = double-booking / financial-integrity break by a normal user or race · Medium = wrong state or misleading data needing manual repair · Low = degraded validation.

| ID | Summary | Severity | Test |
|---|---|---|---|
| BUG-01 | Anonymous request lists every booking with personal data | Critical | TC-27 |
| BUG-02 | Tokens can be forged with the JWT secret hard-coded in source | Critical | TC-36 |
| BUG-03 | Booking price is taken from the client (₱2 for a ₱6,000 rental; negative totals) | Critical | TC-17, TC-18 |
| BUG-04 | Anonymous users can create bookings in any member's name | High | TC-30 |
| BUG-05 | Any member can read any other member's booking by id (IDOR) | High | TC-28 |
| BUG-06 | Concurrent approvals double-book the same unit | High | TC-05 |
| BUG-07 | "Decline cancellation" re-activates Cancelled bookings and double-books | High | TC-07 |
| BUG-08 | Non-ISO dates bypass the overlap check and get approved | High | TC-12 |
| BUG-09 | Editing a Pending booking's equipment skips the conflict check and desyncs unit id | High | TC-06 |
| BUG-10 | Concurrent payments overpay a booking (intermittent) | High | TC-23 |
| BUG-11 | Approval doesn't re-check unit condition or maintenance | High | TC-16 |
| BUG-12 | Return settlement accepts negative fees and reports a refund of money never paid | Medium | TC-25 |
| BUG-13 | Return settlement flips any booking (e.g. Cancelled) to Returned | Medium | TC-26 |
| BUG-14 | Members can book dates in the past | Medium | TC-11 |
| BUG-15 | Negative or zero hectares silently coerced to 0.1 | Low | TC-41 |
| BUG-16 | Rescheduling is blocked by other members' Pending requests (violates R1) | Medium | TC-61 |
| BUG-17 | Different units conflict when one name contains the other | High | TC-42 |
| BUG-18 | POS walk-in bookings are priced by days, not hectares (violates R2) | High | TC-63 |
| BUG-19 | Unit minimum hectares (`minRentalQuantity`) not enforced | Medium | TC-64 |
| BUG-20 | Late fee ignores the unit's `lateFeePerDay` (always ₱40 default) | Medium | TC-66 |
| BUG-21 | Late fee charged on co-op-operated units (violates R3) | Medium | TC-67 |
| BUG-22 | Fuel charged even when fuel is included in the rate | Medium | TC-68 |

## ✅ Update 2026-11-28 04:00 UTC: all 22 bugs fixed
The 14 bugs still open in the table below were fixed in the working tree on top of `d8ab67a`. **50 / 50 tests pass.** Details, changed files and behaviour changes are in `05-fix-report.md`.

## Fix status: re-test after merge `d8ab67a` (2026-11-28 03:21 UTC)

**8 fixed · 14 still open.** Verified by re-running the full suite; race tests were repeated 5×.

| Bug | Status | Evidence |
|---|---|---|
| BUG-01 anonymous booking list | ✅ **Fixed** | TC-27 → 401 |
| BUG-02 forgeable JWT | ✅ **Fixed** | TC-36 → 401. Server now refuses to start without `JWT_SECRET` (`config/jwt.js`). ⚠️ `server/.env` has no `JWT_SECRET` yet. |
| BUG-03 client-set price | ✅ **Fixed** | TC-17 ₱6,000 with `ratePerHectare:1` sent; TC-18 ₱6,000 with −500 sent |
| BUG-04 anonymous booking as another member | ✅ **Fixed** | TC-30 → 401 |
| BUG-05 IDOR read | ✅ **Fixed** | TC-28 → 404 |
| BUG-06 concurrent approvals double-book | ❌ Open | TC-05 failed 4/5 repeats + full run |
| BUG-07 decline-cancel resurrects booking | ❌ Open | TC-07 Cancelled → Approved |
| BUG-08 non-ISO dates bypass overlap | ✅ **Fixed** | TC-12 → 400 |
| BUG-09 equipment edit skips conflict check | ❌ Open | TC-06 → 200, unit id desynced |
| BUG-10 concurrent payments overpay | ✅ **Fixed** | TC-23 passed 5/5 repeats + full run (second request → 409) |
| BUG-11 approval ignores maintenance | ❌ Open | TC-16 → 200 |
| BUG-12 negative settlement fees | ❌ Open | TC-25 → 200, "refund ₱1,500" |
| BUG-13 settlement flips any status to Returned | ❌ Open | TC-26 Cancelled → Returned |
| BUG-14 past-date bookings | ✅ **Fixed** | TC-11 → 400 |
| BUG-15 negative hectares coerced | ❌ Open | TC-41 → 201, 0.1 ha |
| BUG-16 reschedule blocked by Pending | ❌ Open | TC-61 → 409 |
| BUG-17 name-substring unit conflict | ❌ Open | TC-42 → 409 |
| BUG-18 POS priced by days | ❌ Open | TC-63 ₱360 |
| BUG-19 minRentalQuantity ignored | ❌ Open | TC-64 → 201 |
| BUG-20 late fee ignores unit rate | ❌ Open | TC-66 ₱80 |
| BUG-21 late fee on co-op-operated units | ❌ Open | TC-67 ₱80 |
| BUG-22 fuel charged when included | ❌ Open | TC-68 ₱500 |

Open by severity: High 6 (06, 07, 09, 11, 17, 18) · Medium 7 (12, 13, 16, 19, 20, 21, 22) · Low 1 (15). No Critical bugs remain.

---

## BUG-01 — Anonymous request lists every booking with personal data
**Severity:** Critical
**Steps to reproduce**
1. Have at least one booking in the DB.
2. `GET /api/applications` with **no** `Authorization` header.

**Expected:** 401 Unauthorized.
**Actual:** 200 with the full list. Each record includes `memberEmail`, `memberName`, `memberPhone`/`farmerPhone`/`clientPhone`, `driverPhone`, `farmLocation`, `farmCoordinates`, payment history and GCash proof URLs.
**Where:** `server/routes/applicationRoutes.js:99-103`. `optionalAuthentication` lets requests without a token through, and the "no memberEmail" branch returns everything.

## BUG-02 — Tokens can be forged with the JWT secret hard-coded in source
**Severity:** Critical
**Steps to reproduce**
1. Run the server without `JWT_SECRET`. `server/.env` does not define one.
2. Sign `{id:<manager _id>, email, role:"manager", tokenVersion:0}` with the literal secret from `server/middleware/authenticate.js:4`.
3. `GET /api/manager/transactions` with `Authorization: Bearer <forged>`.

**Expected:** 401. The server should refuse to start without a configured secret.
**Actual:** 200, manager data returned.
**Note:** The account id must be known. BUG-01 and BUG-05 don't expose account ids directly, but the `email` claim alone also resolves an account (`authenticate.js` falls back to `findOne({email})`). I only reproduced this against the local server. I did not check whether the deployed environment sets `JWT_SECRET`.

## BUG-03 — Booking price is taken from the client
**Severity:** Critical
**Steps to reproduce**
1. Logged in as a member, `POST /api/applications` for QA-TR-01 (memberRate ₱3,000/ha), `hectares: 2`, `ratePerHectare: 1`.
2. Repeat with `ratePerHectare: -500`.

**Expected:** Total computed from the unit's server-side rate: ₱6,000.
**Actual:** (1) 201, `ratePerHectare: 1`, `totalAmount: 2`. (2) 201, `totalAmount: -1000`.
**Where:** `applicationRoutes.js:280`: `Number(req.body.ratePerHectare) || unit.memberRate`. The official client sends this field (`client/src/pages/Member/EquipmentCatalog.jsx:631`), so it looks legitimate in logs.

## BUG-04 — Anonymous users can create bookings in any member's name
**Severity:** High
**Steps to reproduce**
1. With no `Authorization` header, `POST /api/applications` with `memberEmail: "qa.member.a@example.test"`, a valid unit and valid dates.

**Expected:** 401.
**Actual:** 201. The booking is owned by member A, managers are notified, and the audit log records the actor as member A.
**Where:** `applicationRoutes.js:160-162, :271`.

## BUG-05 — Any member can read any other member's booking by id
**Severity:** High
**Steps to reproduce**
1. Create a booking owned by member A.
2. As member B, `GET /api/applications/<A's id>`.

**Expected:** 403 or 404.
**Actual:** 200 with A's full booking, including phone, farm coordinates and payments.
**Where:** `applicationRoutes.js:465-511`. There is no ownership check. I did not separately test the same request with no token.

## BUG-06 — Concurrent approvals double-book the same unit
**Severity:** High
**Steps to reproduce**
1. Create two Pending bookings for QA-TR-01: D+20..D+22 and D+21..D+23.
2. Send `PATCH /api/applications/<a> {status:"Approved"}` (manager) and `PATCH /api/applications/<b> {status:"Approved"}` (admin) at the same time.

**Expected:** One returns 200, the other 409. At most one Approved.
**Actual:** Both 200, **both Approved**. Reproduced 3 of 5 repeats plus the final run.
**Where:** `applicationRoutes.js:909-1003`: check-then-save with no lock, transaction or unique constraint.

## BUG-07 — "Decline cancellation" re-activates Cancelled bookings and double-books
**Severity:** High
**Steps to reproduce**
1. Booking X Approved for QA-TR-01 D+40..D+41. Booking Y Cancelled for the same unit and dates.
2. Manager `POST /api/applications/<Y>/decline-cancellation`.

**Expected:** 4xx, because Y never requested cancellation. Y stays Cancelled.
**Actual:** 200. Y becomes **Approved**, leaving two Approved bookings in one slot.
**Where:** `applicationRoutes.js:1390+`. It sets `status = "Approved"` without checking the current status is `Cancellation Requested` and without a conflict check. The same pattern exists in `grant-cancellation` (`:1326`), which cancels any status (not tested).

## BUG-08 — Non-ISO dates bypass the overlap check and get approved
**Severity:** High
**Steps to reproduce**
1. Booking Approved for QA-TR-01 D+50..D+52, stored as `YYYY-MM-DD`.
2. As a member, `POST /api/applications` with `startDate: "01/18/2027"`, `endDate: "01/19/2027"` (= D+51..D+52 at run time).
3. Manager approves the new booking.

**Expected:** 400 on create (dates must be `YYYY-MM-DD`).
**Actual:** Create 201, approve 200. Two Approved bookings overlap. 5 of 5 repeats.
**Where:** `bookingTimestamp()` (`applicationRoutes.js:87-94`) accepts any `Date`-parseable string, but overlap queries compare raw strings (`:241-242`, `:913-914`), so `"01/18/2027" >= "2027-01-17"` is false.

## BUG-09 — Editing a Pending booking's equipment skips the conflict check and desyncs unit id
**Severity:** High
**Steps to reproduce**
1. QA Tractor Beta (QA-TR-02) Approved D+30..D+31.
2. Member A creates a Pending booking on QA-TR-01 for D+30..D+31.
3. Member A `PATCH /api/applications/<id> {equipment: "QA Tractor Beta"}`.

**Expected:** 409 (Beta is taken), and `machineryUnitId` stays consistent with `equipment`.
**Actual:** 200. Stored `equipment: "QA Tractor Beta"` with `machineryUnitId: "QA-TR-01"`. The record now names one unit but blocks another.
**Where:** `applicationRoutes.js:773-816`. The conflict check runs only when dates change, and it uses the *old* equipment. `machineryUnitId` is never updated.

## BUG-10 — Concurrent payments overpay a booking (intermittent)
**Severity:** High
**Steps to reproduce**
1. Booking with total ₱3,000 and no payments.
2. Manager sends two `POST /api/applications/<id>/payments {amount: 3000}` at the same time with different `Idempotency-Key`s.

**Expected:** One 201 and one 400. Total recorded ≤ ₱3,000.
**Actual:** Both 201, two entries, **₱6,000 recorded**. Failed 4 of 5 repeats. It passed in the final full run (201/400), so it is timing-dependent.
**Where:** `recordApplicationPayment` (`applicationRoutes.js:539-647`): balance is read, then `paymentHistory.push` + `save()` without versioning. Mongoose emits `$push`, which doesn't conflict.

## BUG-11 — Approval doesn't re-check unit condition or maintenance
**Severity:** High
**Steps to reproduce**
1. Member creates a Pending booking for QA-TR-01, D+25..D+26.
2. Set the unit `operatingCondition: "Under Maintenance"` and add an `In Repair` maintenance record D+24..D+27.
3. Manager approves the booking.

**Expected:** 4xx. The unit can't be dispatched.
**Actual:** 200, Approved.
**Where:** `applicationRoutes.js:909-926`. The approval path checks booking overlap only.

## BUG-12 — Return settlement accepts negative fees and reports a refund of money never paid
**Severity:** Medium
**Steps to reproduce**
1. Checked-Out booking, ₱3,000.
2. Manager `POST /api/manager/pos-settlement {rentalId, lateDays: -5, lateFeePerDay: 100, repairCost: -1000}`.

**Expected:** 400 for negative values.
**Actual:** 200 with `totalLateFee: -500, repairCost: -1000, netOutcome: 1500, isRefund: true`, and the message "Refund ₱1500.00 to farmer" although no deposit was paid. The audit log stores the same figures. The booking's charge itself is protected, because `computePaymentSummary` clamps fees at 0.
**Where:** `transactionRoutes.js:202-213`.

## BUG-13 — Return settlement flips any booking to Returned
**Severity:** Medium
**Steps to reproduce**
1. Booking with status `Cancelled`.
2. Manager `POST /api/manager/pos-settlement {rentalId: <id>, lateDays: 0}`.

**Expected:** Rejected (only Checked-Out bookings can be returned). Status unchanged.
**Actual:** 200. Status is now **Returned**.
**Where:** `transactionRoutes.js:243-251`.

## BUG-14 — Members can book dates in the past
**Severity:** Medium
**Steps to reproduce**
1. As a member, `POST /api/applications` with `startDate` = today − 3 and `endDate` = today − 2.

**Expected:** 400. The POS path already rejects past dates (`transactionRoutes.js:48-51`).
**Actual:** 201, Pending.
**Where:** `applicationRoutes.js:196-199` has no "not before today" check.

## BUG-15 — Negative or zero hectares silently coerced to 0.1
**Severity:** Low
**Steps to reproduce**
1. As a member, `POST /api/applications` with `hectares: -5`.

**Expected:** 400 with a validation message.
**Actual:** 201, `hectares: 0.1`, `totalAmount: 300`.
**Where:** `applicationRoutes.js:167` (`Math.max(0.1, Number(x) || 1)`).

---

## Bugs against confirmed business rules (R1–R3, confirmed 2026-11-28)

## BUG-16 — Rescheduling is blocked by other members' Pending requests
**Severity:** Medium
**Steps:** (1) Member A requests QA-TR-01 for D+60..D+61 (Pending). (2) Member B requests QA-TR-01 for D+70 (Pending). (3) Member B `PATCH` their booking to D+60..D+61.
**Expected (R1):** 200. Pending requests don't hold a slot, and creating a booking already allows this.
**Actual:** 409 "already booked by another reservation".
**Where:** `applicationRoutes.js:776-779` includes `"Pending"` in the conflict query.

## BUG-17 — Different units conflict when one name contains the other
**Severity:** High
**Steps:** (1) "QA Tractor Alpha" (QA-TR-01) Approved D+80..D+81. (2) Member books unit "QA Tractor" (QA-TR-03), a different unit, for the same dates.
**Expected:** 201. It's a different machine.
**Actual:** 409 "This machinery unit is already reserved".
**Where:** `routeHelpers.js:117-127`. `isSameMachineryMatch` returns true on a name substring even when both unit ids are present and different. This blocks the multi-unit rule in R1.

## BUG-18 — POS walk-in bookings are priced by days, not hectares
**Severity:** High
**Steps:** Manager `POST /api/manager/pos-booking` for QA-TR-01 (₱3,000/ha), 3 days, `hectares: 2`, no `rate`.
**Expected (R2):** totalAmount ₱6,000, using the unit rate from the server.
**Actual:** 201, totalAmount ₱360 (hard-coded default ₱120 × 3 days). The endpoint ignores `hectares` and the unit's rate.
**Where:** `transactionRoutes.js:27, :93`.

## BUG-19 — Unit minimum hectares not enforced
**Severity:** Medium
**Steps:** Set QA-TR-01 `minRentalQuantity: 2`. Member books 1 ha.
**Expected (R2):** 400.
**Actual:** 201.
**Where:** `applicationRoutes.js:167`. The field is never read.

## BUG-20 — Late fee ignores the unit's `lateFeePerDay`
**Severity:** Medium
**Steps:** QA-TR-01 `lateFeePerDay: 200`, self-operated, Checked-Out. Manager settlement with `lateDays: 2` and no `lateFeePerDay`.
**Expected (R3):** lateFee ₱400.
**Actual:** lateFee ₱80 (₱40 hard-coded default × 2).
**Where:** `transactionRoutes.js:204`.

## BUG-21 — Late fee charged on co-op-operated units
**Severity:** Medium
**Steps:** QA-TR-01 `operatorIncluded: true`, booking driver "Coop Operator Assigned", Checked-Out. Settlement `lateDays: 2`.
**Expected (R3):** lateFee ₱0.
**Actual:** lateFee ₱80.
**Where:** `transactionRoutes.js:199-246`. The unit is never looked up.

## BUG-22 — Fuel charged even when fuel is included in the rate
**Severity:** Medium
**Steps:** QA-TR-01 `fuelIncluded: true`, Checked-Out. Settlement `fuelCharge: 500`.
**Expected (R3):** Rejected, or fuel charge stored as 0.
**Actual:** 200, `financials.fuelCharge` = 500, which is added to the member's balance.
**Where:** `transactionRoutes.js:206, :248`.

---

## Tests that passed (no bug)
TC-01, 02, 03, 04, 08, 09, 10, 13, 14, 15, 19, 20, 21, 22, 24, 29, 31, 32, 33, 34, 35, 37, 38, 39, 40, 43, 65. Basic overlap blocking, maintenance/retired blocking, overpayment cap, idempotent retry, late-fee arithmetic and member-vs-manager permission checks all behave correctly.
