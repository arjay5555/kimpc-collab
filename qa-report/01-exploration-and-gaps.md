# 01 — Exploration & Requirement Gaps

**Scope:** Booking an equipment rental from search to confirmation. That covers member booking creation, reschedule/edit, manager approval, cancellation, payments, POS walk-in and return settlement. The scope placeholder in the request was left blank, so this uses the example flow it gave.

## 1. What the codebase is

| Area | Finding |
|---|---|
| Stack | Express 5 + Mongoose 9 (MongoDB) backend in `server/`; React 19 + Vite SPA in `client/`. JWT bearer auth. |
| Domain | KIMPC co-op machinery rental. Roles: `member`, `manager`, `admin` (`server/models/Account.js`). There is no separate "owner" role; the co-op (manager/admin) owns all equipment. |
| Booking model | `server/models/Application.js`. Dates are **strings** `"YYYY-MM-DD"`. Status: `Pending → Approved → Checked-Out → Returned`, plus `Rejected`, `Cancelled`, `Cancellation Requested`. Embedded `paymentHistory[]`, `refunds[]`, `financials{deposit,lateFee,...}`. |
| Equipment model | `server/models/MachineryUnit.js`. `operatingCondition` (Operational / Under Maintenance / Retired), `memberRate`, `pricingUnit`, `depositRequired`, `lateFeePerDay`, `isArchived`. |
| Maintenance | `server/models/MachineryMaintenance.js`: date windows that block bookings. |
| Booking routes | `server/routes/applicationRoutes.js` (create `:160`, update/approve `:694`, cancel `:1080`, decline-cancel `:1390`, payments `:1520`). |
| POS / settlement | `server/routes/transactionRoutes.js` (walk-in `:17`, return settlement `:199`). |
| Money math | `server/utils/paymentSummary.js` (`computePaymentSummary`). |
| Auth | `server/middleware/authenticate.js`, `authManager.js`. `/api/manager/*` is guarded globally in `app.js`. |
| Existing tests | **No test framework.** There are three ad-hoc scripts in `server/scripts/` that hit `localhost:3000` with demo accounts. Playwright Test was added in `qa-report/automation/` and is used as an API runner. |

### Environment safety note
`server/.env` points `MONGODB_URI` at a hosted **MongoDB Atlas** cluster. It also holds live SMTP, Cloudinary, OneSignal and Google credentials. I treated all of that as production. The harness (`automation/harness/server.js`) boots `server/app.js` directly, so **`.env` is never loaded**. It runs against a throwaway `mongod` on `127.0.0.1:27099`, strips integration env vars, and refuses to start if the DB URI is anything else. No email, push, upload or payment provider was contacted.

## 2. Ambiguous / missing requirements

| # | Gap | Evidence |
|---|---|---|
| G1 | **Does a Pending request hold the slot?** Creating a booking ignores other Pending requests, so many members can request the same unit and dates. Rescheduling *does* block on Pending. The behaviour is inconsistent. | `applicationRoutes.js:239-243` vs `:776-779` |
| G2 | **Per-Day / Per-Hour pricing is not implemented.** Every online booking is forced to `bookingType: "hectare"` and priced `rate × hectares`, whatever the unit's `pricingUnit`. Rental length in days never affects price. | `applicationRoutes.js:280-281, :381` |
| G3 | **Deposits are never charged.** `MachineryUnit.depositRequired` and the admin "deposit & cancellation policy" (20 %, 24 h window) exist, but no booking path reads them. POS hard-codes `deposit: 0`. | `transactionRoutes.js:138`; `adminManagementRoutes.js:342` |
| G4 | **Late fees are manual only.** Nothing detects an overdue return. The manager types `lateDays`, and `lateFeePerDay` defaults to ₱40 instead of the unit's configured `lateFeePerDay`. | `transactionRoutes.js:203-204` |
| G5 | **No status state machine.** A manager can PATCH any status from any status (e.g. `Returned → Pending`, `Rejected → Checked-Out`). Only `Approved` gets a conflict check. | `applicationRoutes.js:888-1003` |
| G6 | **Cancellation fees.** `cancellationFee` exists and the policy mentions free-cancellation hours, but no code computes it. | `Application.js`, `paymentSummary.js` |
| G7 | **Timezone.** Dates are bare strings with no zone. The availability API treats them as UTC (`...Z`). The POS "today" check uses the UTC date, so for the first 8 hours of each Philippine (UTC+8) day "today" is still yesterday. | `transactionRoutes.js:48`, `machineryRoutes.js:752` |
| G8 | **Unit identity is fuzzy.** Conflicts are matched by unit ID **or** by case-insensitive *substring* of the equipment name, so "Tractor" collides with "Hand Tractor 2". | `routeHelpers.js:117-127` |
| G9 | **No duplicate-submit protection on booking create.** A double-click produces two Pending requests, and there is no idempotency key. | `applicationRoutes.js:160` |

## 3. Security risks (found by reading the code; the P1 ones were then exercised by the tests)

| # | Risk | Evidence | Tested |
|---|---|---|---|
| S1 | `GET /api/applications` with **no token** returns every booking, including names, emails, phones and farm GPS. | `applicationRoutes.js:99-103` (`optionalAuthentication`) | TC-27 ❌ |
| S2 | `GET /api/applications/:id` has no ownership check (IDOR). | `applicationRoutes.js:465` | TC-28 ❌ |
| S3 | `POST /api/applications` with no token accepts any `memberEmail`, so anyone can book in another member's name. | `applicationRoutes.js:162, :271` | TC-30 ❌ |
| S4 | JWT secret falls back to a literal string committed in source. `server/.env` defines no `JWT_SECRET`, so the fallback is what's running. | `authenticate.js:4`, `routeHelpers.js:5` | TC-36 ❌ |
| S5 | Price comes from the request body (`ratePerHectare`). | `applicationRoutes.js:280` | TC-17/18 ❌ |
| S6 | Auth token is also accepted via `?token=` query string, so it leaks into logs and Referer headers. | `authenticate.js:13-15` | not automated (P2) |
| S7 | Read-modify-write on bookings with no locking or versioning (approval, payments). | `applicationRoutes.js:909-1003, :539-647` | TC-05, TC-23 ❌ |
| S8 | `pos-settlement` trusts every number from the client (negatives allowed) and changes status on any booking id. | `transactionRoutes.js:199-251` | TC-25/26 ❌ |

## 4. Edge cases considered
Overlap boundaries (touching, inside, spanning), single-day bookings, end before start, past dates, non-ISO date strings, invalid calendar dates (Feb 30), concurrent approvals, concurrent payments, idempotent retries, unit going into maintenance after a request, retired and archived units, negative or zero quantities and rates, overpayment, settlement on a non-dispatched booking, cross-member access, role escalation (member → approve / pay / POS), forged tokens.

## 5. Business rules: confirmed by product owner 2026-11-28

| Rule | Decision | Effect on this report |
|---|---|---|
| **R1** Slot holding (G1) | **First approval wins.** Pending requests don't hold a slot; only Approved / Checked-Out do. When a request is approved, other pending requests for the same dates should be flagged "Needs reschedule" and the members notified. They get the next free date or another unit of the same type, and the member confirms. Pending requests show on the calendar as "requested, not confirmed". | Create ignoring Pending is correct (TC-43 ✅). Reschedule blocked by Pending is a bug (BUG-16). Name-substring matching is a bug (BUG-17). Conflict flagging/notification and type-based booking are **not built yet** (feature gaps F1, F2). |
| **R2** Pricing (G2) | **Hectares × unit rate only, on every channel.** Rate comes from the server. The unit's `minRentalQuantity` is enforced. The manager can record actual hectares when the job finishes. | POS charging by days is a bug (BUG-18). Minimum quantity ignored is a bug (BUG-19). Per Day / Per Hour options in the machinery form should be removed (F3). Adjusting actual hectares at return is not built (F4). |
| **R3** Deposits & extra charges (G3, G4) | **No security deposit.** Late fee **only for self-operated** units, at the unit's own `lateFeePerDay`. Repair charge kept. Fuel charge only when the rate doesn't include fuel. Cancellation fee optional, not now. | No deposit added ✅ (TC-65). Late-fee bugs BUG-20 and BUG-21. Fuel bug BUG-22. Unused admin deposit-policy settings should be hidden (F5). |

### Feature gaps from confirmed rules (not built yet, so not filed as bugs)
- **F1** After an approval, flag conflicting Pending requests "Needs reschedule" and notify those members with suggested dates or units.
- **F2** Let members request by machine type when the co-op owns several units of it. The manager assigns the unit at approval.
- **F3** Remove the "Per Day / Per Hour" pricing options from the machinery form (`MachineryUnit.pricingUnit`).
- **F4** Let the manager record actual hectares worked at return. Editing is currently Pending-only (`applicationRoutes.js:734`).
- **F5** Hide the unused admin deposit-policy settings (`adminManagementRoutes.js:342`).
