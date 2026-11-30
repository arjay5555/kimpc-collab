# 02 — Test Plan

**Priority:** P1 = breaks bookings, money or data · P2 = degraded behaviour · P3 = cosmetic
**Common preconditions (all automated cases):** fresh local QA DB seeded with admin, manager, member A, member B (all with phone numbers), a member with no phone, and units `QA-TR-01` "QA Tractor Alpha" (₱3,000/ha), `QA-TR-02` "QA Tractor Beta" (₱2,000/ha), `QA-HV-01`, `QA-MT-01` (Under Maintenance) and `QA-RT-01` (Retired). Dates are relative to today (`D+n`).
**Automated** = in `automation/tests/*.spec.js`. Every P1 is automated.

## Booking creation & double-booking

| Test ID | Category | Scenario | Preconditions | Steps | Expected | Priority | Auto |
|---|---|---|---|---|---|---|---|
| TC-01 | positive | Member books an available unit | — | Member A `POST /api/applications` QA-TR-01, 2 ha, D+5..D+6 | 201, `Pending`, owner = member A, total = ₱6,000 | P1 | ✅ |
| TC-02 | negative | Overlap with an Approved booking | Approved QA-TR-01 D+10..D+12 | Book D+12..D+14 | 409 | P1 | ✅ |
| TC-03 | edge | Starts the day after an Approved booking ends | Approved D+10..D+12 | Book D+13..D+14 | 201 | P1 | ✅ |
| TC-04 | negative | Approve a Pending booking that overlaps an Approved one | Approved D+10..12; Pending D+11 | Manager PATCH `status=Approved` | 409 | P1 | ✅ |
| TC-05 | edge | Concurrent approval race | Two Pending overlapping (D+20..22, D+21..23) | Manager and admin approve simultaneously | ≤ 1 Approved | P1 | ✅ |
| TC-06 | negative | Edit a Pending booking to switch to a unit that is already booked | QA-TR-02 Approved D+30..31; member A Pending on QA-TR-01 same dates | Member A PATCH `equipment="QA Tractor Beta"` | 409; unit id and name stay consistent | P1 | ✅ |
| TC-07 | negative | "Decline cancellation" on a Cancelled booking | Approved (A) and Cancelled (B), same unit and dates | Manager `POST /:id/decline-cancellation` on B | 4xx; B stays Cancelled | P1 | ✅ |
| TC-08 | negative | POS walk-in overlapping an Approved booking | Approved D+10..12 | Manager `POST /api/manager/pos-booking` D+11 | 409 | P1 | ✅ |
| TC-42 | negative | Name-substring false conflict (R1) | Approved on "QA Tractor Alpha" (QA-TR-01) | Book different unit "QA Tractor" (QA-TR-03) same dates | 201 (different unit) | P1 | ✅ |
| TC-43 | positive | Two members request the same Pending slot (R1) | — | A and B both request the same unit and dates | Both 201 | P1 | ✅ |
| TC-61 | negative | Reschedule into another member's Pending dates (R1) | A Pending D+60..61; B Pending D+70 | B PATCH dates to D+60..61 | 200 | P1 | ✅ |
| TC-44 | edge | Double-click submit | — | Send an identical create twice within 100 ms | One booking, or the second is flagged as a duplicate | P2 | — |

## Date & availability logic

| Test ID | Category | Scenario | Preconditions | Steps | Expected | Priority | Auto |
|---|---|---|---|---|---|---|---|
| TC-09 | negative | End before start | — | Book D+8..D+6 | 400 | P1 | ✅ |
| TC-10 | edge | Single-day booking | — | Book D+8..D+8 | 201 | P1 | ✅ |
| TC-11 | negative | Start date in the past | — | Member books D-3..D-2 | 400 | P1 | ✅ |
| TC-12 | negative | Non-ISO date format bypasses the overlap check | Approved D+50..52 | Book `MM/DD/YYYY` D+51..D+52, then approve | 400 on create | P1 | ✅ |
| TC-45 | negative | Impossible calendar date | — | Book `2026-02-30` | 400 | P2 | — |
| TC-46 | edge | Timezone around PHT midnight | Server TZ = UTC, clock 00:00–07:59 PHT | POS booking for "yesterday" (local) | 400 | P2 | — |
| TC-47 | positive | Availability calendar hides PII | Bookings exist | `GET /machinery-units/:id/availability` | Only dates and status | P2 | — |

## Pricing, deposits, late fees, payments

| Test ID | Category | Scenario | Preconditions | Steps | Expected | Priority | Auto |
|---|---|---|---|---|---|---|---|
| TC-17 | negative | Client overrides price | Unit ₱3,000/ha | Book 2 ha with `ratePerHectare: 1` | Total ₱6,000 (server price) | P1 | ✅ |
| TC-18 | negative | Negative rate | — | Book with `ratePerHectare: -500` | 400, or total > 0 | P1 | ✅ |
| TC-19 | positive | Server price when none sent | — | Book 2.5 ha | ₱7,500 | P1 | ✅ |
| TC-20 | negative | Overpayment | ₱3,000 booking | Manager pays ₱3,500 | 400 | P1 | ✅ |
| TC-21 | positive | Partial then final payment | ₱3,000 booking | Pay ₱1,000 then ₱2,000 | grossPaid 3,000, balance 0, `Paid` | P1 | ✅ |
| TC-22 | edge | Idempotent retry | ₱3,000 booking | Same `Idempotency-Key` sent twice | One payment entry | P1 | ✅ |
| TC-23 | edge | Concurrent payments | ₱3,000 booking | Two simultaneous ₱3,000 payments, different keys | Total recorded ≤ ₱3,000 | P1 | ✅ |
| TC-24 | positive | Late-fee math | Checked-Out ₱3,000 | Settlement lateDays=2 @ ₱150 | lateFee 300, charge 3,300 | P1 | ✅ |
| TC-25 | negative | Negative late days / repair cost | Checked-Out | Settlement lateDays −5, repairCost −1000 | 400 | P1 | ✅ |
| TC-26 | negative | Settlement on a non-dispatched booking | Cancelled booking | Settlement | Rejected; status stays Cancelled | P1 | ✅ |
| TC-63 | negative | POS walk-in priced by hectares (R2) | Unit ₱3,000/ha | POS booking 3 days, 2 ha, no rate sent | Total ₱6,000 | P1 | ✅ |
| TC-64 | negative | Minimum quantity enforced (R2) | Unit `minRentalQuantity: 2` | Book 1 ha | 400 | P1 | ✅ |
| TC-65 | positive | No deposit added (R3) | Unit `depositRequired: 1000` | Book 2 ha | Total and balance ₱6,000 | P1 | ✅ |
| TC-66 | negative | Self-operated late fee uses the unit rate (R3) | Unit `lateFeePerDay: 200`, self-operated, Checked-Out | Settlement lateDays=2, no rate sent | lateFee ₱400 | P1 | ✅ |
| TC-67 | negative | No late fee when the co-op operates the unit (R3) | Unit `operatorIncluded: true`, Checked-Out | Settlement lateDays=2 | lateFee ₱0 | P1 | ✅ |
| TC-68 | negative | No fuel charge when fuel is included (R3) | Unit `fuelIncluded: true`, Checked-Out | Settlement fuelCharge=500 | Rejected or stored 0 | P1 | ✅ |
| TC-69 | positive | Conflicting Pending requests flagged after approval (F1) | A and B Pending, same slot | Approve A | B flagged "Needs reschedule" and notified | P2 | — (feature not built) |
| TC-70 | positive | Manager records actual hectares at return (F4) | Checked-Out, 10 ha booked | Manager sets 12 ha | Bill = 12 × rate, change in timeline | P2 | — (feature not built) |
| TC-51 | edge | Receipt number collisions | — | Create about 100 bookings in one year | Unique `receiptNo` (currently random 4 digits) | P2 | — |
| TC-52 | positive | Peso formatting in notifications | — | Book | Amounts formatted with ₱ and thousands separators | P3 | — |

## Role-based access

| Test ID | Category | Scenario | Preconditions | Steps | Expected | Priority | Auto |
|---|---|---|---|---|---|---|---|
| TC-27 | negative | Anonymous booking list | 1 booking | `GET /api/applications` with no token | 401 | P1 | ✅ |
| TC-28 | negative | IDOR read | A's booking | Member B `GET /api/applications/:id` | 403/404 | P1 | ✅ |
| TC-29 | positive | Member list scoping | A's and B's bookings | B `GET ?memberEmail=A` | Only B's | P1 | ✅ |
| TC-30 | negative | Anonymous booking under someone else's identity | — | `POST /api/applications` with no token, `memberEmail=A` | 401 | P1 | ✅ |
| TC-31 | negative | Edit another member's booking | A's Pending | B PATCH | 403 | P1 | ✅ |
| TC-32 | negative | Member self-approves | A's Pending | A PATCH `status=Approved` | 403 | P1 | ✅ |
| TC-33 | negative | Member records a payment | A's booking | A `POST /:id/payments` | 403 | P1 | ✅ |
| TC-34 | negative | Member uses POS | — | A `POST /manager/pos-booking` and `/pos-settlement` | 403 | P1 | ✅ |
| TC-35 | negative | Member hard-cancels an Approved booking | A's Approved | A PATCH `status=Cancelled` | 400 | P1 | ✅ |
| TC-36 | negative | Forged JWT | Hard-coded fallback secret | Sign manager token, call `/api/manager/transactions` | 401 | P1 | ✅ |
| TC-53 | negative | Token in query string | — | `?token=` on a member route | Rejected, or at least not logged | P2 | — |
| TC-54 | negative | Suspended member books | Account `isSuspended` | Book | 403 | P2 | — |

## Equipment status

| Test ID | Category | Scenario | Preconditions | Steps | Expected | Priority | Auto |
|---|---|---|---|---|---|---|---|
| TC-13 | negative | Unit Under Maintenance | QA-MT-01 | Book | 400 | P1 | ✅ |
| TC-14 | negative | Retired unit | QA-RT-01 | Book | 400 | P1 | ✅ |
| TC-15 | negative | Maintenance window overlap | Scheduled maintenance D+15..16 | Book D+16..17 | 409 | P1 | ✅ |
| TC-16 | negative | Unit breaks down after the request | Pending request; unit then Under Maintenance and In Repair | Manager approves | 4xx | P1 | ✅ |
| TC-55 | negative | Archived unit | Unit `isArchived: true` | Book by name | 400 | P2 | — |
| TC-56 | negative | Illegal status jump | Returned booking | Manager PATCH `status=Pending` / `Checked-Out` | 400 | P2 | — |
| TC-57 | edge | Damaged on return | Checked-Out | Settlement with `repairCost` | Charge added, unit flagged for maintenance | P2 | — |

## Input validation

| Test ID | Category | Scenario | Preconditions | Steps | Expected | Priority | Auto |
|---|---|---|---|---|---|---|---|
| TC-37 | negative | Missing dates | — | Book with empty dates | 400 | P1 | ✅ |
| TC-38 | negative | Unknown unit id | — | `machineryUnitId: NOPE-999` | 404 | P1 | ✅ |
| TC-39 | negative | Overlong farm location | — | 501 chars | 400 | P1 | ✅ |
| TC-40 | negative | Member without a phone | No-phone member | Book | 400 | P1 | ✅ |
| TC-41 | negative | Negative or zero hectares | — | `hectares: -5` | 400 (not silently set to 0.1) | P2 | ✅ |
| TC-58 | negative | Unknown equipment name, no unit id | — | `equipment: "Spaceship"` | 400/404 | P2 | — |
| TC-59 | negative | Oversized GCash proof | — | ~15 MB base64 image | 413 or a clear error | P2 | — |
| TC-60 | positive | Validation messages shown in the UI | — | Submit an invalid form in EquipmentCatalog | Inline, readable error | P3 | — |
