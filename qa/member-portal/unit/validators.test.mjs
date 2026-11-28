// Unit tests for the shared Member Portal validators (client + server copies must agree).
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import * as clientPhone from "../../../client/src/utils/phone.js";
import * as clientDates from "../../../client/src/utils/bookingDateRules.js";
import * as clientAddress from "../../../client/src/utils/address.js";

const require = createRequire(import.meta.url);
const serverPhone = require("../../../server/utils/phone.js");
const serverDates = require("../../../server/utils/bookingDateRules.js");
const serverAddress = require("../../../server/utils/address.js");

const VALID_PHONES = [
  ["09171234567", "09171234567"],
  ["+639171234567", "09171234567"],
  ["639171234567", "09171234567"],
  ["0917-123-4567", "09171234567"],
  ["0917 123 4567", "09171234567"],
];
const INVALID_PHONES = ["0", "1233", "455.4.", "222-333-4444", "welokpo3ked", "0917123456", "091712345678", "08171234567", "+1 415 555 0100", "09171234567x"];

describe("phone validator", () => {
  for (const [side, mod] of [["client", clientPhone], ["server", serverPhone]]) {
    for (const [input, normalized] of VALID_PHONES) {
      test(`${side}: accepts ${input}`, () => {
        assert.equal(mod.isValidPhone(input), true);
        assert.equal(mod.normalizePhone(input), normalized);
        assert.deepEqual(mod.validatePhone(input), { ok: true, value: normalized });
      });
    }
    for (const input of INVALID_PHONES) {
      test(`${side}: rejects ${JSON.stringify(input)}`, () => {
        assert.equal(mod.isValidPhone(input), false);
        assert.equal(mod.validatePhone(input).ok, false);
      });
    }
    test(`${side}: empty is ok when optional, error when required`, () => {
      assert.deepEqual(mod.validatePhone(""), { ok: true, value: "" });
      assert.deepEqual(mod.validatePhone(null), { ok: true, value: "" });
      assert.equal(mod.validatePhone("", { required: true }).ok, false);
    });
    test(`${side}: non-string input does not throw`, () => {
      assert.doesNotThrow(() => mod.validatePhone({ $ne: null }));
      assert.equal(mod.validatePhone(["09171234567", "x"]).ok, false);
    });
  }
  test("client sanitizePhoneInput strips letters and caps length", () => {
    assert.equal(clientPhone.sanitizePhoneInput("09a17b1234567"), "09171234567");
    assert.ok(clientPhone.sanitizePhoneInput("9".repeat(40)).length <= clientPhone.PHONE_MAX_LENGTH);
  });
});

describe("booking date rules", () => {
  const today = "2026-11-27";
  const cases = [
    ["2026-11-27", "2026-11-27", true, "same-day booking"],
    ["2026-11-28", "2026-12-27", true, "exactly 30 days"],
    ["2026-11-28", "2026-12-28", false, "31 days"],
    ["2026-11-17", "2027-01-29", false, "QA BUG-017 range (past start, 74 days)"],
    ["2026-12-01", "2027-01-29", false, "60 days"],
    ["2026-11-26", "2026-11-27", false, "start in the past"],
    ["2026-12-05", "2026-12-01", false, "end before start"],
    ["2027-05-26", "2027-05-27", true, "start exactly 180 days ahead"],
    ["2027-05-27", "2027-05-28", false, "start 181 days ahead"],
    ["2026-02-30", "2026-03-02", false, "impossible calendar date"],
    ["not-a-date", "2026-12-01", false, "garbage input"],
  ];
  for (const [side, mod] of [["client", clientDates], ["server", serverDates]]) {
    for (const [start, end, ok, label] of cases) {
      test(`${side}: ${label} → ${ok ? "valid" : "rejected"}`, () => {
        const err = mod.validateBookingDates(start, end, { todayKey: today });
        assert.equal(err === "", ok, `got error: "${err}"`);
      });
    }
    test(`${side}: allowPastStart permits an already-started booking`, () => {
      assert.equal(mod.validateBookingDates("2026-11-20", "2026-11-30", { todayKey: today, allowPastStart: true }), "");
    });
    test(`${side}: constants`, () => {
      assert.equal(mod.MAX_RENTAL_DAYS, 30);
      assert.equal(mod.MAX_BOOKING_LEAD_DAYS, 180);
    });
  }
  test("server accepts full ISO timestamps (sliced to the day)", () => {
    assert.equal(serverDates.validateBookingDates("2026-11-28T00:00:00.000Z", "2026-11-30T00:00:00.000Z", { todayKey: today }), "");
  });
  test("client and server disagree on missing dates (documented gap)", () => {
    // Client treats missing dates as "not yet chosen" (""), server treats them as invalid.
    assert.equal(clientDates.validateBookingDates("", "", { todayKey: today }), "");
    assert.notEqual(serverDates.validateBookingDates("", "", { todayKey: today }), "");
  });
});

describe("address validator", () => {
  const cases = [
    ["address", "Purok 3, Brgy. Diclum", true],
    ["address", "Zone 1 #12 (near chapel) & Sons-St.", true],
    ["city", "Manolo Fortich", true],
    ["city", "Parañaque", true],
    ["region", "Region X (Northern Mindanao)", true],
    ["address", "x", false],
    ["address", "a".repeat(121), false],
    ["city", "a b".repeat(30), false],
    ["city", "City 123", false],
    ["region", "12345", false],
    ["address", "Skip to content Accessibility Feedback dsads <script>", false],
    ["address", "aaaaaa street", false],
    ["region", "Bukidnon; DROP TABLE", false],
  ];
  for (const [side, mod] of [["client", clientAddress], ["server", serverAddress]]) {
    for (const [field, value, ok] of cases) {
      test(`${side}: ${field}=${JSON.stringify(value.slice(0, 40))} → ${ok ? "valid" : "rejected"}`, () => {
        assert.equal(mod.validateAddressField(field, value).ok, ok);
      });
    }
    test(`${side}: empty values are allowed and whitespace collapses`, () => {
      assert.deepEqual(mod.validateAddressField("city", "   "), { ok: true, value: "" });
      assert.deepEqual(mod.validateAddressField("city", "  Manolo   Fortich "), { ok: true, value: "Manolo Fortich" });
    });
  }
});
