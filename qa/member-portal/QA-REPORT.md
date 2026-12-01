# KIMPC Member Portal — QA Audit Report

**Date:** 2026-11-27
**Branch:** `fix/qa-testing-report-bugs`
**Scope:** Member Portal routes, frontend components and backend API endpoints only.
**Application source changes:** none. Test files were added under `qa/member-portal/` only.

## How this was run

- **Phase 1 – code review.** I read the backend (`server/`) and frontend (`client/src`) member code. No files were changed.
- **Phase 2 – live testing.**
  - **Servers.** The Vite frontend was already running on :5173. **The backend was not running**, so I started it on :3000 with `RECAPTCHA_ALLOW_TEST_TOKENS=true`, which lets the automated tests pass the "I'm not a robot" check.
  - **Database.** Tests ran against the shared Atlas cluster. Every record they created belonged to a throwaway `qa-auto-*@kimpc.test` account, and all of it was deleted afterwards. A final check found 0 records left.
  - **Not deleted:** audit-log entries written by the test runs. I left these on purpose rather than tamper with the audit trail.
- **Phase 3 – automated tests.** Unit tests (node:test), API integration tests (node:test + fetch) and end-to-end browser tests (Playwright, Chromium desktop and Pixel 7).

### Results

| Suite | Tests | Pass | Fail | Log |
|---|---|---|---|---|
| Unit (validators, client ↔ server parity) | 91 | 91 | 0 | `reports/unit.txt` |
| API integration + security | 99 | 62 | **37** | `reports/api.txt` |
| End-to-end (browser) | 25 | 19 | **6** | `reports/e2e.txt`, `reports/e2e-results.json` |

Every failing test asserts the **secure or correct** behaviour, so each failure below is a confirmed defect.

The happy paths all pass:
- Log in, log out and log back in (BUG-001 fix).
- Register; the form clears afterwards and has no Member ID field (BUG-015 / BUG-028).
- Forgot password shows the friendly message (BUG-029).
- All six member pages load with no console errors and no 5xx API responses, and the sidebar has no broken links.
- Book with Cash, see the booking in My Bookings, and cancel it.
- The 30-day rental limit (BUG-017) is enforced in the browser and on the server.
- Phone and address validation; the profile saves.
- Mark-all-read; logout protects member pages; no horizontal overflow at phone width.
- Members are blocked from every manager-only booking or payment endpoint they were tested against.
- Members cannot read, edit or cancel another member's booking through the booking list, PATCH or DELETE.

### Re-running

```
cd qa/member-portal
npm install && npx playwright install chromium
# backend must run with RECAPTCHA_ALLOW_TEST_TOKENS=true
npm run test:unit
npm run test:api
npm run test:e2e
node lib/cleanup.cjs --dry-run   # confirms no qa-auto-* data is left
```

---

## Severity summary

| ID | Severity | Title | Verified live |
|---|---|---|---|
| C1 | **Critical** | Account/admin API has no authentication: account takeover, self-promotion to admin, audit-log wipe | ✅ API |
| C2 | **Critical** | Google and Facebook login trust the email the client sends, so anyone can log in as anyone | ✅ API |
| C3 | **Critical** | Anonymous users can read every booking (with personal data) and create bookings for any member | ✅ API |
| H1 | High | Members set their own price (`ratePerHectare`) and an unbounded hectares value | ✅ API |
| H2 | High | The GCash duplicate/mismatch approval gate trusts OCR data the member supplies | static |
| H3 | High | Stored XSS via the local upload fallback (attacker-chosen file extension) | static |
| H4 | High | Password-reset links can be pointed at another site through the `Origin` header | static |
| H5 | High | Calendar endpoints act as a manager with no authentication | static |
| H6 | High | Member catalog charges ₱2,500/ha instead of the unit's member rate | ✅ E2E |
| H7 | High | A session that expires inside the app never logs the user out | ✅ E2E |
| H8 | High | Logging out in one tab doesn't end the session in other tabs (and can act as the wrong user) | ✅ E2E |
| H9 | High | Saved farm location carries over to the next user on a shared device | static |
| M1 | Medium | Sessions aren't revoked on password change; no logout endpoint; tokens accepted in the URL | ✅ API |
| M2 | Medium | Login reveals which accounts exist, lockout counting has a race, no rate limit, registration has no reCAPTCHA | ✅ API |
| M3 | Medium | Member profile PATCH can't clear fields, returns partial data, stores unsafe avatar values | ✅ API |
| M4 | Medium | Reschedule can switch to another machine without re-pricing or a conflict check | static |
| M5 | Medium | Booking state changes overwrite each other under concurrency; double-submit creates duplicate bookings | ✅ API |
| M6 | Medium | Paid third-party APIs (OCR, geocode, routing) open to anonymous callers | ✅ API |
| M7 | Medium | Hard-coded fallback JWT secret; `JWT_SECRET` appears twice in `.env` | static |
| M8 | Medium | Unauthenticated driver personal data and member names in the availability endpoint | ✅ API |
| M9 | Medium | Repeated or malformed query parameters cause 500s, and an unescaped regex allows ReDoS | ✅ API |
| M10 | Medium | Dashboard shows invented approvals, IDs and locations | ✅ E2E |
| M11 | Medium | The hectares input garbles typing ("0.5" becomes "0.15") | ✅ E2E |
| M12 | Medium | Member pages poll from cache, so status changes appear 60–72 s late | static |
| M13 | Medium | Bell badge reads `n.read` (the field doesn't exist); "Mark all read" in the topbar is lost on the next poll | static |
| M14 | Medium | Overdue bookings are labelled "Completed" | static |
| M15 | Medium | Member payment totals ignore refunds and partial statuses | static |
| M16 | Medium | Avatar upload/remove shows success even when the save fails | static |
| M17 | Medium | Booking details modal goes stale while open; "Cancel" is offered for final statuses | static |
| M18 | Medium | A member suspended mid-session stays in a broken session (403 isn't handled) | static |
| L1–L10 | Low | Fake history rows, password policy differences, dead calls, hard-coded contact data, cache residue, accessibility | mixed |

---

## Critical

### C1 — Account/admin API has no authentication
- **Where:** `server/routes/accountRoutes.js`, mounted at `server/routes/api.js:25`, ahead of the `requireAdmin` guard in `adminManagementRoutes.js:15-25`. That guard never runs for these paths.
  - `GET /api/accounts` (:42), `GET /api/accounts/:email` (:51), `POST /api/accounts` (:63), `PATCH /api/accounts/:email` (:152; `role` :208; `oneTimePassword` → `passwordHash` :181-189).
  - `PATCH …/suspend` (:262), `…/archive` (:303).
  - `POST …/profile-update` (:1156), `…/profile-confirm` (:1194; sets `emailVerified=true` :1208).
  - `GET/DELETE /api/audit-logs` (:1236, :1331 — `AuditLog.deleteMany({})`).
  - `/api/admin/*` PIN/OTP routes (:344-1095; default PIN `123456` accepted :510; `demoOtp` returned :1009) and `/api/cooperative-id/next` (:31).
- **Reproduce (all confirmed on QA accounts):**
  1. With no token, `GET /api/accounts` → 200 with all 22 accounts.
  2. As a member, `PATCH /api/accounts/<own email> {"role":"admin"}` → 200, and the member is now **admin**.
  3. Takeover: `POST /api/forgot-password {"email":V}`, then (anonymous) `PATCH /api/accounts/V {"oneTimePassword":"X"}`, then log in as V with password X → **succeeds**.
  4. Email hijack: `POST /api/accounts/V/profile-update {"email":"attacker@…"}`, then `…/profile-confirm` → V's email changes and is marked verified.
  5. With no token, `POST /api/accounts {"role":"admin",…}` → 201, an admin account is created.
  6. `PATCH /api/accounts/V/suspend` with no token → 200.
  - Not run against shared data: `DELETE /api/audit-logs`, which would wipe every log.
- **Tests:** `api/security.api.test.mjs` › *C1* (10 tests, all fail); `member GET /accounts`, `member GET /audit-logs` in `api/member-portal.api.test.mjs`.
- **Fix:**
  - Add `router.use(["/accounts","/audit-logs","/admin","/cooperative-id"], authenticate, authorizeRoles("admin"))` at the top of `accountRoutes.js`.
  - Move member self-service profile-update/confirm under `/member/*`, with `req.user.email === target`.
  - Take the actor from `req.user`, never from `actorEmail` or `x-actor-email`.
  - Remove the default PIN and the `demoOtp` response.

### C2 — Social login trusts the identity the client sends
- **Where:** `server/routes/authRoutes.js`.
  - Google: `/api/auth/google` (:1999) uses `req.body.email` (:2001). The `credential` JWT is only base64-decoded (:2009), with no signature check, and a token is issued at :2118-2120.
  - Facebook: `/api/auth/facebook` (:2128) falls back to the body email when `accessToken` is missing or invalid (:2143-2160).
  - Client side: `client/src/pages/Auth/Login.jsx:350-356` sends the email.
- **Reproduce:**
  - `POST /api/auth/google {"email":"<any verified account>"}` → 200 with a valid JWT. Confirmed on a QA account; this works for admins too.
  - A forged unsigned `credential` also gets a token.
- **Tests:** `security.api.test.mjs` › *C2* (Google: 2 tests fail; the Facebook test passes in this environment because Facebook login is disabled, but the code path is the same).
- **Fix:**
  - Google: verify the ID token with `google-auth-library` `OAuth2Client.verifyIdToken({idToken, audience})` and take the email only from the verified payload.
  - Facebook: require `accessToken`, check it with `/debug_token`, take the email from the Graph API, and fail closed on any error.
  - Client: send only the credential or token, never an email.

### C3 — Anonymous booking read and create (data exposure + IDOR)
- **Where:** `server/routes/applicationRoutes.js`.
  - `optionalAuthentication` (:81-84) skips the auth check entirely when there is no Bearer header.
  - `GET /applications` (:99-102) uses `filter = memberEmail ? {memberEmail} : {}`, so a request with no token gets **every** booking: names, emails, phones, farm GPS, GCash proofs and payment history.
  - `GET /applications/:id` (:472) has no ownership check for any caller.
  - `POST /applications` (:160-162) takes `memberEmail` from the request body when there is no user.
- **Reproduce:**
  - `curl http://localhost:3000/api/applications` → 200 with 16 bookings.
  - Member A `GET /api/applications/<B's id>` → 200 (IDOR).
  - No token, `POST /api/applications {"memberEmail":"victim@…","phone":"09…",…}` → 201. This creates a booking in the victim's name and notifies every manager.
- **Tests:** in `member-portal.api.test.mjs`: *anonymous GET /applications*, *anonymous GET /applications/:id*, *anonymous POST /applications*, *member cannot read another member's booking by id*.
- **Fix:**
  - Replace `optionalAuthentication` with `authenticate` on all three.
  - For members, force `filter = {memberEmail: req.user.email}`.
  - On `:id`, return 404 when `role==="member" && app.memberEmail !== req.user.email`.
  - Staff must pass a registered member email.

---

## High

### H1 — Member sets their own price, and hectares are unbounded
- **Where:** `applicationRoutes.js:287`: `ratePerHectare = Number(req.body.ratePerHectare) || unit.memberRate || …`. Hectares are unbounded at `:167`, and `isWalkIn` is taken from the client at `:407`. The client sends both values from `client/src/pages/Member/EquipmentCatalog.jsx:641-642`.
- **Reproduce:**
  - Member `POST /api/applications {…,"ratePerHectare":1}` → `totalAmount: 1` (the unit's rate is ₱200).
  - `hectares: 1e9` is accepted.
- **Tests:** *client cannot set its own price*, *huge hectares value is rejected or bounded*.
- **Fix:**
  - For non-staff, ignore client pricing and `isWalkIn`, and always price from `MachineryUnit` on the server.
  - Require that the unit exists.
  - Cap hectares (for example ≤ 1000) and reject values that aren't finite numbers.

### H2 — GCash approval gate trusts OCR data the member supplies
- **Where:**
  - `applicationRoutes.js:323-339` stores `req.body.gcashOcr` (`amount`, `referenceNumber`, `matchesKimpcNumber`).
  - `server/services/ocrService.js:256-293` `assessGcashPaymentRisk` builds its flags from those stored values.
- **Reproduce:** create a GCash booking with any image and `gcashOcr:{referenceNumber:<new>, amount:<exact total>}`. The manager sees no "duplicate" or "mismatch" flag, so the BUG-031 safeguard is bypassed.
- **Fix:** never accept `gcashOcr` from members. Run `scanGcashReceipt` on the server when the booking is created or approved, or store the client's values in a separate field marked untrusted.

### H3 — Stored XSS via the upload fallback
- **Where:** `server/services/cloudinaryService.js:112-123`.
  - The file extension comes from the data-URL's MIME subtype, which the attacker controls (`html`, `svg`).
  - The file is saved locally when Cloudinary rejects a non-image, and is served from the same origin by `express.static` (`server/app.js:42`).
  - Entry points: `POST /api/upload/image` (`uploadRoutes.js:25`, no type or size check) and `gcashProof`.
- **Reproduce:** member `POST /api/upload/image {"image":"data:image/html;base64,<script>"}` → `/uploads/….html`. Opening it runs script on the app's origin, which can steal manager tokens.
- **Live result:** in this environment, Cloudinary was enabled and the API test passed (no `.html` was stored). The bug only appears when Cloudinary is disabled or errors, so it is marked *static*.
- **Fix:**
  - Allow only jpeg, png and webp, and check the file's magic bytes.
  - Set the extension from that allowlist and cap the size at 5 MB.
  - Restrict `folder` to an allowlist.
  - Serve `/uploads` with `nosniff`.

### H4 — Password-reset link poisoning
- **Where:** `authRoutes.js:1803-1810` builds the link from `req.get("origin")` first. The full reset link, token included, is also written to the console at :1816.
- **Reproduce:** `POST /api/forgot-password` with header `Origin: https://evil.example` → the victim's email contains a valid reset token pointing at evil.example. Not run live, because it would email a real user.
- **Fix:** build the link only from `APP_BASE_URL` (or an allowlist), and remove the log line.

### H5 — Calendar endpoints act as a manager
- **Where:** `server/routes/calendar.js:34-79`. `resolveManager` trusts `x-admin-email` or `?email=`, and otherwise falls back to the primary manager. This applies to `/disconnect` (:294), `/sync-now` (:319), `/status` and `/weather`.
- **Reproduce:** anonymous `POST /api/calendar/disconnect` disconnects the manager's Google Calendar. Not run, because it is destructive to real data.
- **Fix:** put the `authManager` middleware on these routes.

### H6 — Catalog charges the default rate instead of the member rate
- **Where:** `EquipmentCatalog.jsx:524` and `:1470` use `unit.ratePerHectare || unit.memberRate || 2500`. `ratePerHectare` defaults to 2500 in the model (`server/models/MachineryUnit.js:136-140`) and nothing ever writes it, so the member rate is never used.
- **Reproduce:** a unit with member rate ₱200 shows ₱2,500 in the catalog and the booking modal.
- **Test:** E2E *quoted price matches the unit's member rate* (fails).
- **Fix:** use `memberRate ?? ratePerHectare`, and price on the server only (see H1).

### H7 — A session that expires inside the app never logs the user out
- **Where:** `client/src/services/api.js:54-60`. `getAuthToken()` silently drops an expired token, so the request goes out unauthenticated. `notifyIfAuthRejected` (:74) only fires when a token was sent, so `kimpc:auth-expired` never fires.
- **Reproduce:** log in, let the token expire (8 h without Remember me), then navigate inside the app and save. You stay on the page, every save fails with "Missing Bearer token", and cached data keeps showing.
- **Test:** E2E *expired session redirects to login* (fails; it does pass if you reload the page).
- **Fix:**
  - Treat "stored tokens exist but are all expired" as session end, and dispatch `kimpc:auth-expired` on any 401 while logged in.
  - Add an expiry timer in `AuthContext` based on the token's `exp`.

### H8 — Logging out in one tab doesn't reach other tabs
- **Where:** `client/src/context/AuthContext.jsx`. There is no `storage` event listener anywhere in the client.
- **Reproduce:**
  1. Log in with Remember me and open two tabs.
  2. Log out in tab 1. Tab 2 stays on `/member/settings` while its requests now go out unauthenticated.
  3. If user B then logs in in tab 1, tab 2 still shows A's name but sends **B's** token.
- **Test:** E2E *logout in one tab ends the session in another tab* (fails).
- **Fix:** listen for `storage` events on the auth keys and log out or re-sync, clearing the in-memory cache.

### H9 — Saved farm location carries over to the next user
- **Where:**
  - `client/src/pages/Member/Settings.jsx:99,158` write `localStorage["member-default-location"]`, and `logout` (`AuthContext.jsx:7-27`) doesn't clear it.
  - `EquipmentCatalog.jsx:500` pre-fills the booking from it.
  - Also, BOOK NOW (`:754-759`) resets the location to `""`, so the server-saved default never pre-fills.
- **Fix:** clear member-scoped keys on logout (or key them by email), and seed the booking form from `/member/preferences`.

---

## Medium

### M1 — Session handling
Confirmed by the tests *old token is invalidated after password change* and *token in ?token= query string*.
- **Password change doesn't revoke sessions.** `/api/auth/change-password` (`authRoutes.js:2305`) and `/api/member/change-password` (`memberRoutes.js:352`) don't increment `tokenVersion`. Only reset-password does (:1952).
- **No server logout.** Tokens with Remember me last 30 days (:1700).
- **Tokens accepted in the URL.** `authenticate` accepts `?token=` (`server/middleware/authenticate.js:16-17`).
- **Fix:**
  - Increment `tokenVersion` on both change-password routes.
  - Add `POST /api/auth/logout`.
  - Accept `?token` only on the OAuth connect route.

### M2 — Login hardening
Confirmed by the tests *parallel wrong-password attempts* (12 parallel failures were recorded as 1 attempt), *login endpoint is rate limited* (40 rapid attempts, never a 429) and *registration requires reCAPTCHA* (a bot registration got 201).
- **Reveals which accounts exist.** "No account was found…" (`authRoutes.js:1544`) differs from "wrong password". Account state is reported before the password is checked (:1563-1608), and the lockout message echoes the email (:1555).
- **Lockout counting race.** The read-then-save of `failedLoginAttempts` (:1616) loses counts under parallel requests.
- **No rate limiting anywhere.** `express-rate-limit` is installed but never used.
- **Registration** (`POST /api/register`, :92) has no reCAPTCHA and no length caps.
- **Fix:**
  - Return one generic 401 and check account status after the password.
  - Increment the counter atomically with `$inc`.
  - Add `express-rate-limit` to the auth routes.
  - Add reCAPTCHA and length caps to registration.

### M3 — Member profile PATCH
Confirmed by 3 tests in *M3 member profile*.
- **Cause:** `authenticate.js:33` loads the user with only a few fields, so `PATCH /api/member/profile` (`memberRoutes.js:257-328`) compares against `""`.
- **Effects:**
  - Clearing a field is ignored.
  - The response omits fields you didn't send.
  - `avatar: "javascript:alert(1)"` is stored (:295).
  - When Cloudinary fails, the raw base64 (up to 15 MB) is stored on the account (:292).
- **Fix:** reload the account with `Account.findById` inside the handler, and validate the avatar as an https URL or an image upload.

### M4 — Reschedule can switch the machine
`applicationRoutes.js:791` lets a member change `equipment` without updating the unit ID or price. The conflict check still uses the old unit (:842). `bookingType` isn't checked against allowed values (:899), and `farmLocation` has no length cap on edit (:877).
- **Fix:** let members change only dates, location and hectares, or re-resolve the unit, re-price, and re-check conflicts.

### M5 — Concurrency
Confirmed by the test *double-submit of an identical booking is not duplicated* (two bookings were created).
- **Cause:** cancel, request-cancellation and approve each do find → mutate → `save()` with no version check (:1194, :1316, `handleApplicationUpdate`). The availability check runs before the insert, not with it.
- **Receipt numbers:** `receiptNo` is 4 random digits (:361), so collisions are likely.
- **Fix:**
  - Use conditional `findOneAndUpdate({_id, status:"Pending"})`, or handle `VersionError` as a 409.
  - Accept an `Idempotency-Key` on create.
  - Generate sequential receipt numbers.

### M6 — Paid third-party APIs open to anonymous callers
Confirmed for OCR (anonymous gets 503, which means it reached the provider call path) and `/geo/route` (anonymous gets 200).
- **Where:** `POST /api/ocr/gcash` (`server/routes/ocrRoutes.js:9`; it also reveals whether a GCash reference is already in the database), `GET /api/geocode` (`geocodeRoutes.js:30`), `POST /api/geo/route` (`geoRoutes.js:81`).
- **Fix:** require `authenticate`, and rate-limit geocoding.

### M7 — JWT secret
`"minders-secret-jwt-key-cooperative-2026"` is the fallback secret in `authenticate.js:5`, `routeHelpers.js:5`, `machineryRoutes.js:20` and `calendar.js:20`. `JWT_SECRET` appears twice in `server/.env`. `requireAdmin`, `resolveManager` and the machinery `optionalAuth` skip the `tokenVersion` check.
- **Fix:**
  - Refuse to start the server when `JWT_SECRET` is missing.
  - Verify tokens in one central place.
  - Remove the duplicate `.env` entry.

### M8 — Unauthenticated personal data
Confirmed by tests.
- `GET /api/drivers` (`driverRoutes.js:147`) returns driver phones and license numbers to anyone, and seeds the database on an empty read.
- `GET /api/machinery-availability` (`machineryRoutes.js:1553,1636`) exposes `memberName`.
- `GET /api/machinery-units` includes `driverPhone` in member responses.
- **Fix:** add authentication and use field projections.

### M9 — Robustness and 500s
Confirmed by tests.
- `?search=a&search=b` and `?search=(a+)+$[` → 500 on `/api/machinery-units` (`machineryRoutes.js:636`). The search text goes into `$regex` unescaped.
- `/api/geocode?query=a&query=b` → 500 and echoes the `TypeError` (`geocodeRoutes.js:31`).
- `errorHandler.js:26-29` returns internal error messages to the client.
- `PATCH /api/member/preferences {"notifications":null}` (`memberRoutes.js:125`): static finding; it returned < 500 in this environment.
- **Fix:** coerce query values with `String()`, escape regex input, and return a generic message on 500.

### M10 — Dashboard invents data
Confirmed by an E2E test: a brand-new member sees "Ninoy Aquino".
- `client/src/pages/Member/MemberDashboard.jsx:216-228` shows "Your … booking is approved • 1 hour ago" and "Deposit recorded" when there are no notifications.
- Fake IDs `BK-1042`/`BK-1045` (:140,220,233), a fake location (:572), "1 hectare" (:588), and a ₱2,500 fallback balance (:125-127).
- **Fix:** show real empty states.

### M11 — Hectares input
Confirmed by an E2E test (typing "0.5" gives "0.15"). `EquipmentCatalog.jsx:898-903` clamps every keystroke with `Math.max(0.1, val)`.
- **Fix:** keep the raw string while typing, validate on blur or submit, and add a maximum.

### M12 — Stale polling
`MemberDashboard.jsx:94`, `Applications.jsx:526`, `BookingHistory.jsx:39` and `Payments.jsx:59` poll through a 60 s cache (`api.js:103,305-313`). Nothing listens for `kimpc:data-updated` (`api.js:274`). Availability isn't refreshed after booking (`api.js:215-219`).
- **Fix:** use `skipCache` for polling and invalidate availability after booking changes.

### M13 — Bell badge
`client/src/components/MemberTopbar.jsx:92` reads `n.read`, but the model only has `readAt` (`server/models/Notification.js:11`). `handleMarkAllRead` (:174-177) only updates the screen and never calls the server.
- **E2E:** the Notifications-page path passes, because that page does call the server. The topbar path is a static finding.
- **Fix:** use `!n.readAt` and call `PATCH /notifications/read-all`.

### M14 — Overdue shown as Completed
`client/src/services/memberPortal.js:11` treats any booking with `end < now` as completed. Show "Overdue" for checked-out bookings past their end date.

### M15 — Member payment totals
`client/src/pages/Member/Payments.jsx:66-100` only understands paid, settled and partial, and uses `totalPaid` as the fallback total. Reuse `computePaymentSummary` (`client/src/utils/paymentSummary.js`) so members and managers see the same figures.

### M16 — Avatar save reports false success
`Settings.jsx:281-293` and `:306-316` ignore `patchRes.ok` and send the whole unsaved profile.
- **Fix:** send only `{avatar}`, check the result, and roll back on failure.

### M17 — Stale booking details modal
`client/src/pages/Member/Applications.jsx:556` keeps a snapshot that polling never refreshes. "Request → Cancel" is offered for final statuses (:1028-1110).
- **Fix:** re-derive the selected booking by ID from the latest data, and hide actions that no longer apply.

### M18 — Suspended mid-session
`authenticate.js:46-52` returns 403 for suspended accounts, but the client only handles 401.
- **Fix:** treat a 403 marked as suspended or archived as the end of the session.

---

## Low

- **L1 — Fake history.** `client/src/pages/Member/BookingHistory.jsx:8-14,107-123` renders 5 fake completed bookings. Confirmed by E2E: a new member sees 7 "completed" matches. The `/member/history` route isn't linked from anywhere.
- **L2 — Password rules differ.** Minimum length is 6 on register and reset but 8 on change. The Settings change-password form has no confirm field, so its confirm check never runs (`Settings.jsx:319-323`). bcrypt silently ignores anything past 72 bytes.
- **L3 — Dead code.** `AuthContext.changeTempPassword` calls `/auth/change-temp-password`, which doesn't exist. `/verify` always returns 403 (`authRoutes.js:183`).
- **L4 — Hard-coded contact data.** Phone, location and GCash number fallbacks are hard-coded (`Applications.jsx:735,740`; `EquipmentCatalog.jsx:246`).
- **L5 — Reset token cached.** `verify-reset-token` is cached for 60 s (use `skipCache`).
- **L6 — Over-eager cache clearing.** Every map click or OCR scan clears the whole API cache (`api.js:244-246`).
- **L7 — UI races.** A brief "unavailable" flash appears on the details page (`EquipmentCatalog.jsx:672`). Unit and receipt responses can arrive out of order. Submit stays enabled while OCR runs. Deleting a notification has no confirmation.
- **L8 — Accessibility.** The profile pill is a `<div>` (`MemberTopbar.jsx:395`), and calendar days have no `aria-label`.
- **L9 — Client-side role.** The role is read from localStorage (`api.js:17`), so the admin UI can render, though the API still refuses. Members can't read the manager notifications the server writes, because of `requireMember` (`memberRoutes.js:75`).
- **L10 — Lockout risk.** If reCAPTCHA is enabled with an empty site key, nobody can log in (`Login.jsx:131-133,830`).
- **Support requests.** `POST /api/member/support-request` (`memberRoutes.js:374`) has no rate limit. Cancellation and reschedule reasons have no length cap.

**Checked and not a bug:** the suspected leak of one user's cached API responses to the next user doesn't happen. Cache keys include the email, and logout clears the cache (`api.js:106-111`, `AuthContext.jsx:21`).

---

## Backend restarts when fixing

- **Started with `npm run dev`:** `node --watch` watches `server.js`, `app.js`, `config/`, `routes/`, `models/`, `services/`, `controllers/`, `middleware/` and `utils/`, so every server-side fix above (C1–C3, H1–H5, M1–M9) reloads automatically.
- **Started with `node server.js` or in production:** every server fix needs a restart. **The QA backend I started is this kind.**
- **`.env` changes always need a restart:** the `JWT_SECRET` duplicate (M7) and turning `RECAPTCHA_ALLOW_TEST_TOKENS` off afterwards.
- **New dependency:** adding `google-auth-library` (C2) needs `npm install` and then a restart.
- **Frontend fixes** (H6–H9, M10–M18, L*) hot-reload in Vite and need no restart.

## Fix order

1. **Ship the same day:** C1, C2, C3. Each can be exploited with one anonymous request.
2. **Next:** H1, H2 and H5. Then H4, M1, M2 and M7.
3. **Then:** the frontend Highs H6–H9, followed by the Mediums.
