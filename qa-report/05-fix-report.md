# 05 — Fix Report: what changed and what was fixed

**Date:** 2026-11-28 · **Base:** branch `Updated-System-1` @ `d8ab67a` (after the member-portal security merge)
**Status:** all 14 bugs still open after the merge are fixed. **50 / 50 automated tests pass.** Race tests were repeated 10× each: 30 / 30 passed.
**Changes are uncommitted** in the working tree. Nothing was committed or pushed.

## 1. Results

| Run | Code | Passed | Failed |
|---|---|---|---|
| Run 1 (original QA) | `f59f672` | 26 / 41 | 15 |
| Run 2 (+ confirmed rules) | `f59f672` | 27 / 50 | 23 |
| Run 3 (after your merge) | `d8ab67a` | 36 / 50 | 14 |
| **Run 4 (after these fixes)** | `d8ab67a` + this change | **50 / 50** | **0** |

Race repeats (`--repeat-each=10`): TC-05 double approval 10/10 · TC-07 decline-cancellation 10/10 · TC-23 double payment 10/10.

## 2. Bugs fixed in this change

| Bug | Problem | Fix | Test (before → after) |
|---|---|---|---|
| BUG-06 (High) | Two managers approving overlapping requests at the same moment both succeeded | Approvals now hold a short **per-machine lock** for the whole check-and-save. A second approval waits, then sees the first and gets 409. The lock is stored in MongoDB (`booking_locks`, auto-expires after 30 s), so it also works with several server instances. | TC-05: 2 Approved → 1 Approved, 409 for the other |
| BUG-07 (High) | "Decline cancellation" turned *any* booking (e.g. Cancelled) back into Approved | Only works when the status is **Cancellation Requested**, re-checks for conflicts, and saves under the same lock | TC-07: 200 → 400 |
| BUG-09 (High) | Switching a pending booking to another machine skipped the conflict check and left the old unit id | Changing equipment now looks up the new machine, checks its condition, maintenance and bookings, and updates unit id, model, photo, rate and total | TC-06: 200 → 409 |
| BUG-11 (High) | A request could be approved after its machine broke down or was scheduled for maintenance | Approval re-checks machine condition and maintenance windows | TC-16: 200 → 400 |
| BUG-17 (High) | Machines clashed when one name contained the other ("QA Tractor" vs "QA Tractor Alpha") | When both records have a unit id, the **unit id decides**. Name matching is only a fallback for old records and must be an exact match. | TC-42: 409 → 201 |
| BUG-18 (High) | Walk-in (POS) bookings were charged by days (₱120/day default) | Walk-ins are priced **machine rate × hectares**, like online bookings. Any rate, days or hours sent in the request is ignored. | TC-63: ₱360 → ₱6,000 |
| BUG-12 (Medium) | Return settlement accepted negative late days or costs and reported a fake refund | Every amount must be ≥ 0, and late days must be a whole number. Otherwise 400. | TC-25: 200 → 400 |
| BUG-13 (Medium) | Settlement turned any booking (even Cancelled) into Returned | It needs a real booking that is **Checked-Out**, and the status change happens in one step so a booking can't be settled twice | TC-26: Returned → stays Cancelled |
| BUG-16 (Medium) | Rescheduling was blocked by other members' pending requests | Only bookings that hold the slot block a reschedule (rule R1) | TC-61: 409 → 200 |
| BUG-19 (Medium) | A machine's minimum hectares was ignored | Enforced on online booking, edits and walk-ins | TC-64: 201 → 400 |
| BUG-20 (Medium) | Late fee always used a ₱40/day default | Uses the **machine's own** `lateFeePerDay`. The rate sent in the request is ignored. | TC-66: ₱80 → ₱400 |
| BUG-21 (Medium) | Late fee charged when a co-op operator runs the machine | Late fee only for **self-operated** rentals. Co-op-operated gives ₱0 and a note in the response. | TC-67: ₱80 → ₱0 |
| BUG-22 (Medium) | Fuel charged even when fuel is included in the rate | Rejected with 400 and a clear message | TC-68: 200 → 400 |
| BUG-15 (Low) | Negative or zero hectares were silently changed to 0.1 | Rejected with 400 (must be 0.1 – 1,000). A missing value still defaults to 1 ha, as before. | TC-41: 201 → 400 |

Fixed earlier by your merge `d8ab67a` and still passing: BUG-01, 02, 03, 04, 05, 08, 10, 14.

## 3. Files changed

| File | What changed |
|---|---|
| `server/utils/bookingGuards.js` | **New.** Shared booking checks used by all booking paths: conflict check, machine condition/maintenance check, hectare validation, minimum-hectare check, machine rate lookup, per-machine lock. |
| `server/routes/routeHelpers.js` | `isSameMachineryMatch`: the unit id is authoritative; name fallback requires an exact match (BUG-17). |
| `server/routes/applicationRoutes.js` | Create: hectare validation, minimum hectares, shared checks. Edit/reschedule: new-machine lookup, conflict check against slot-holding bookings only (BUG-09, 16). Approve: condition/maintenance re-check plus the lock (BUG-06, 11). Decline-cancellation: status guard, conflict check, lock (BUG-07). |
| `server/routes/transactionRoutes.js` | POS walk-in: hectare pricing from the machine, same date rules as online, condition/maintenance check, conflict check under the lock (BUG-18, 19). Return settlement: input validation, Checked-Out only, machine-based late fee and fuel rules, one-step status update (BUG-12, 13, 20, 21, 22). |
| `qa-report/automation/harness/server.js` | Test harness only: random `JWT_SECRET` and `RATE_LIMIT_DISABLED=true` for the merged code. |
| `qa-report/automation/tests/p1-pricing-payments.spec.js` | TC-24 now sets the late fee on the machine instead of sending it in the request, to match rule R3. |

No client (UI) files and no database models were changed.

## 4. Behaviour changes you should know about

1. **Bookings under 1 ha may now be refused.** New machines default to a 1 ha minimum (`minRentalQuantity`), and members can type as little as 0.1 ha. On those machines a 0.5 ha booking now gets "The minimum booking for … is 1 hectare." If small farms are common, lower the minimum on each machine (Manager → Units). Alternatively, I can show the minimum in the booking form.
2. **A booking with a pending cancellation request now keeps its slot.** Until the manager grants or declines the cancellation, nobody else can be approved for those dates. Without this, declining a cancellation could produce a double-booking.
3. **Walk-in (POS) bookings need a real machine and take hectares.** The `rate`, `rentalType`, `rentalDays` and `rentalHours` fields are ignored. They also follow the online date rules: no past dates, at most 30 days, at most 180 days ahead. The client UI doesn't call this endpoint today.
4. **Return settlement ignores `lateFeePerDay` in the request.** The rate comes from the machine, so set `lateFeePerDay` on self-operated machines (Manager → Units). If it's 0, no late fee is charged.
5. **Old bookings without a unit id** now match machines by exact name only. Before, partial names matched.

## 5. Not fixed / still to do

- **Add `JWT_SECRET` to `server/.env`.** The merged server won't start without it. This is from your merge, not this change.
- **Not bugs, still open: the feature gaps from your rules (F1–F5).** These are: notify members whose pending request clashes with a newly approved one; booking by machine type; removing the "Per Day / Per Hour" option from the machinery form; recording actual hectares at return; hiding the unused deposit settings.
- **Seen in the code but not tested:** `grant-cancellation` still cancels a booking in any status. It's the same pattern as BUG-07. I didn't change it because no test reproduced a problem.
- Rate limiting (new in your merge) is switched off in the test run and isn't covered by this suite.

## 6. How to verify
```bash
cd qa-report/automation
npx playwright test                                         # expect 50 passed
npx playwright test -g "TC-05|TC-07|TC-23" --repeat-each=10 # expect 30 passed
```
