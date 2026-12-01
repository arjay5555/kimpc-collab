# QA Report: Equipment Booking Flow (search → confirmation)

**Date:** 2026-11-28 · **Branch:** `Updated-System-1` @ `f59f672` · **Environment:** local only (throwaway `mongod`). Production / Atlas and all third-party credentials were not used.

## Results at a glance
- **50 automated tests** (incl. 9 for the business rules confirmed 2026-11-28)
- **22 reproduced bugs:** 3 Critical, 10 High, 8 Medium, 1 Low
- **Re-test after merge `d8ab67a`:** 36 passed, 14 failed. **8 bugs fixed** (all 3 Critical), **14 open** (6 High, 7 Medium, 1 Low). See the fix-status table in `04-bug-reports.md`.
- **After QA fixes (uncommitted):** **50 / 50 passed. All 22 bugs fixed.** See **`05-fix-report.md`** for what changed.
- ⚠️ `server/.env` has no `JWT_SECRET`, and the merged server refuses to start without one.

**Most urgent**
1. **BUG-01** Anyone can download every booking with phone numbers and farm GPS. No login needed.
2. **BUG-02** The JWT signing secret is hard-coded in source and `.env` doesn't override it, so manager/admin tokens can be forged.
3. **BUG-03** The client sends the price. A member got a ₱6,000 rental for ₱2.
4. **BUG-06/07/08** Three separate ways to end up with two *Approved* bookings for the same machine on the same dates.

## Files
| File | Contents |
|---|---|
| `01-exploration-and-gaps.md` | Stack, data model, routes, requirement gaps, security risks, 3 open business-rule questions |
| `02-test-plan.md` | Full test plan table (60 cases, P1–P3) |
| `03-test-results.md` | Per-test real results and repeatability of the race tests |
| `04-bug-reports.md` | 15 bug reports (Summary / Environment / Steps / Expected / Actual / Severity) |
| `05-fix-report.md` | **What was changed and fixed**: per-bug fix, files changed, behaviour changes, remaining work |
| `automation/` | Playwright API suite + isolated harness (`harness/server.js`) |
| `results/` | `results.json` and HTML report from the final run |

## Confirmed business rules (2026-11-28)
- **R1** First approval wins; Pending requests don't hold a slot.
- **R2** Price = unit rate × hectares on every channel, with the rate set on the server.
- **R3** No deposit. Late fee only for self-operated units, at the unit's rate. Fuel charge only when fuel isn't included.

Details and the five feature gaps (F1–F5) these rules imply are in `01-exploration-and-gaps.md` §5.
