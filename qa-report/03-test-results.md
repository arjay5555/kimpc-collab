# 03 — Automated Test Results (real run)

- **Runner:** Playwright Test 1.65.1 (API mode, no browser), Node v24.21.0, Windows 11
- **Target:** `server/app.js` on `127.0.0.1:3999`, backed by a throwaway `mongod` 9.0 on `127.0.0.1:27099`. `.env` / Atlas were not used.
- **Final full run:** 2026-11-28 01:36 UTC, **41 tests: 26 passed, 15 failed**, 2.3 min
- Raw output: `results/results.json`; HTML report: `results/html/index.html`

| Test | Result | Observed |
|---|---|---|
| TC-01 book available unit | ✅ pass | 201 Pending, ₱6,000 |
| TC-02 overlap with Approved → 409 | ✅ pass | |
| TC-03 adjacent day → 201 | ✅ pass | |
| TC-04 approve over Approved → 409 | ✅ pass | |
| TC-05 concurrent approval | ❌ **fail** | HTTP 200, 200. **Both** bookings Approved for overlapping dates |
| TC-06 edit to a booked unit | ❌ **fail** | HTTP 200. Stored `equipment="QA Tractor Beta"` but `machineryUnitId="QA-TR-01"` |
| TC-07 decline-cancel on Cancelled | ❌ **fail** | HTTP 200. Cancelled → **Approved**; 2 Approved bookings in one slot |
| TC-08 POS overlap → 409 | ✅ pass | |
| TC-09 end < start → 400 | ✅ pass | |
| TC-10 single-day → 201 | ✅ pass | |
| TC-11 past start date | ❌ **fail** | HTTP 201 for D-3..D-2 |
| TC-12 non-ISO dates | ❌ **fail** | Create 201 with `01/18/2027 → 01/19/2027` inside an Approved window; manager approve 200 |
| TC-13 Under Maintenance → 400 | ✅ pass | |
| TC-14 Retired → 400 | ✅ pass | |
| TC-15 maintenance window → 409 | ✅ pass | |
| TC-16 approve after breakdown | ❌ **fail** | HTTP 200; approved while unit Under Maintenance / In Repair |
| TC-17 client-supplied rate | ❌ **fail** | `ratePerHectare=1`, `totalAmount=2` (should be 6,000) |
| TC-18 negative rate | ❌ **fail** | 201, `totalAmount=-1000` |
| TC-19 server price | ✅ pass | ₱7,500 |
| TC-20 overpayment → 400 | ✅ pass | |
| TC-21 partial + final | ✅ pass | Paid, balance 0 |
| TC-22 idempotent retry | ✅ pass | 1 entry |
| TC-23 concurrent payments | ⚠️ **intermittent fail** | Final run: passed (201, 400). Repeat run (`--repeat-each=5`): **failed 4/5**: 201, 201, ₱6,000 recorded on a ₱3,000 booking |
| TC-24 late-fee math | ✅ pass | lateFee 300, charge 3,300 |
| TC-25 negative late days | ❌ **fail** | 200; `totalLateFee:-500, repairCost:-1000, netOutcome:+1500, isRefund:true` |
| TC-26 settle a Cancelled booking | ❌ **fail** | 200; status Cancelled → **Returned** |
| TC-27 anonymous list | ❌ **fail** | 200; full records incl. email, phones, farm coordinates |
| TC-28 IDOR read | ❌ **fail** | 200 for member B reading A's booking |
| TC-29 member scoping | ✅ pass | |
| TC-30 anonymous booking as another member | ❌ **fail** | 201; booking created under member A |
| TC-31 edit other's booking → 403 | ✅ pass | |
| TC-32 self-approve → 403 | ✅ pass | |
| TC-33 member payment → 403 | ✅ pass | |
| TC-34 member POS → 403 | ✅ pass | |
| TC-35 member hard-cancel Approved → 400 | ✅ pass | |
| TC-36 forged JWT | ❌ **fail** | 200 on a manager endpoint with a token signed with the in-source secret |
| TC-37..TC-40 validation | ✅ pass ×4 | |
| TC-41 negative hectares (P2) | ❌ **fail** | 201; coerced to 0.1 ha, ₱300 |

## Run 2: with confirmed business rules (2026-11-28 02:48 UTC)
**50 tests: 27 passed, 23 failed** (3.0 min). `results/` now holds this run. All 15 earlier failures failed again; TC-23 (intermittent) failed this time too.

| Test | Result | Observed |
|---|---|---|
| TC-42 name-substring conflict | ❌ fail | 409 "already reserved" for a different unit (QA-TR-03 vs QA-TR-01) |
| TC-43 two Pending requests, same slot | ✅ pass | both 201 |
| TC-61 reschedule into Pending dates | ❌ fail | 409, blocked by another member's *Pending* request |
| TC-63 POS priced by hectares | ❌ fail | totalAmount ₱360 (default ₱120/day × 3 days), expected ₱6,000 |
| TC-64 minRentalQuantity | ❌ fail | 201 for 1 ha on a 2 ha minimum |
| TC-65 no deposit | ✅ pass | ₱6,000 |
| TC-66 self-operated late fee | ❌ fail | lateFee ₱80 (₱40 default × 2), expected ₱400 |
| TC-67 co-op operated, no late fee | ❌ fail | lateFee ₱80, expected ₱0 |
| TC-68 fuel included | ❌ fail | fuelCharge ₱500 stored |

## Run 4: after QA fixes (2026-11-28 03:58 UTC)
**50 tests: 50 passed, 0 failed.** `results/results.json` holds this run.
Race repeats (`--repeat-each=10`): TC-05, TC-07, TC-23 → **30 / 30 passed**.
Test change: TC-24 now sets `lateFeePerDay` on the unit instead of in the request (rule R3). See `05-fix-report.md`.

## Run 3: after merge `d8ab67a` "Merge member portal security fixes" (2026-11-28 03:21 UTC)
**50 tests: 36 passed, 14 failed** (1.4 min). `results/` now holds this run.

Harness changes needed for the merged code (test setup only, no change to what is tested):
- A random per-run `JWT_SECRET`, because the server now refuses to start without one.
- `RATE_LIMIT_DISABLED=true`, because login is now limited to 10/min and the suite logs in about 4× per test. This switch is provided by `middleware/rateLimit.js` for QA. Rate limiting itself is **not** covered by this suite.

Newly passing: TC-11, 12, 17, 18, 23, 27, 28, 30, 36. Still failing: TC-05, 06, 07, 16, 25, 26, 41, 42, 61, 63, 64, 66, 67, 68 (observed values unchanged from run 2).
Repeats (5×): TC-05 failed 4/5 (still a race). TC-23 passed 5/5, so it counts as fixed.

### Repeatability check (`--repeat-each=5`)
| Test | Failures / runs | Note |
|---|---|---|
| TC-05 concurrent approval | 3 / 5 (and failed in the final run) | Race; timing-dependent |
| TC-23 concurrent payments | 4 / 5 (passed in the final run) | Race; timing-dependent |
| TC-12 non-ISO dates | 5 / 5 | Deterministic |

### Test-design note (TC-12)
The first version used a single-day `MM/DD/YYYY` range and passed. It was rejected only by accident: without end-of-day normalisation, end == start trips the "end after start" check. A realistic two-day range reproduces the bypass every time. The test was revised to the two-day range, and that revision is the one reported above.

### How to re-run
```bash
cd qa-report/automation
npm install
npx playwright test                       # full suite
npx playwright test -g "TC-05|TC-23" --repeat-each=5
```
Requires MongoDB Server at `C:/Program Files/MongoDB/Server/9.0/bin/mongod.exe` (override with `QA_MONGOD`). The harness creates and discards its own temp DB. On Windows the temp folder `%TEMP%\kimpc-qa-db-*` may be left behind after the run and is safe to delete.
