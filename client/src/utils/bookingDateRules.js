// Shared booking date rules (mirrors server/utils/bookingDateRules.js).
// No financial policy / system setting defines these limits, so they are fixed constants.
export const MAX_RENTAL_DAYS = 30;
export const MAX_BOOKING_LEAD_DAYS = 180;

const DAY_MS = 24 * 60 * 60 * 1000;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

function toUtcDay(key) {
  if (!ISO_RE.test(String(key || ""))) return null;
  const [y, m, d] = key.split("-").map(Number);
  const t = Date.UTC(y, m - 1, d);
  const check = new Date(t);
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m - 1 || check.getUTCDate() !== d) return null;
  return t;
}

export function localTodayKey(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function addDaysKey(key, days) {
  const t = toUtcDay(key);
  if (t === null) return "";
  return new Date(t + days * DAY_MS).toISOString().slice(0, 10);
}

export function inclusiveDays(startKey, endKey) {
  const s = toUtcDay(startKey);
  const e = toUtcDay(endKey);
  if (s === null || e === null) return 0;
  return Math.round((e - s) / DAY_MS) + 1;
}


/**
 * Rental days allowed for a booked area (hectares):
 *   up to 2 ha        -> 1 day only
 *   over 2 up to 3 ha -> 1 or 2 days
 *   over 3 ha         -> exactly 2 days
 */
export function hectareDayLimits(hectares) {
  const area = Number(hectares);
  if (!Number.isFinite(area) || area <= 2) return { min: 1, max: 1 };
  if (area <= 3) return { min: 1, max: 2 };
  return { min: 2, max: 2 };
}

/** Returns an error message when the number of days does not match the area, or "" when it does. */
export function validateHectareDays(hectares, startKey, endKey) {
  const days = inclusiveDays(String(startKey || "").slice(0, 10), String(endKey || "").slice(0, 10));
  if (!days) return "";
  const { min, max } = hectareDayLimits(hectares);
  if (days >= min && days <= max) return "";
  if (max === 1) return "Bookings of up to 2 hectares are for 1 day only.";
  if (min === 1) return "Bookings of more than 2 and up to 3 hectares can be 1 or 2 days.";
  return "Bookings of more than 3 hectares must be exactly 2 days.";
}

/**
 * Returns a human-readable error for an invalid booking date range, or "" when valid.
 * Options: todayKey (YYYY-MM-DD, defaults to local today), allowPastStart.
 */
export function validateBookingDates(startKey, endKey, { todayKey = localTodayKey(), allowPastStart = false } = {}) {
  if (!startKey || !endKey) return "";
  const s = toUtcDay(startKey);
  const e = toUtcDay(endKey);
  if (s === null || e === null) return "Enter valid booking dates.";
  if (!allowPastStart && startKey < todayKey) return "Start date cannot be in the past.";
  if (endKey < startKey) return "End date must be on or after start date.";
  const days = inclusiveDays(startKey, endKey);
  if (days > MAX_RENTAL_DAYS) {
    return `Rental period is ${days} days. The maximum rental duration is ${MAX_RENTAL_DAYS} days.`;
  }
  const maxStart = addDaysKey(todayKey, MAX_BOOKING_LEAD_DAYS);
  if (maxStart && startKey > maxStart) {
    return `Bookings can only be made up to ${MAX_BOOKING_LEAD_DAYS} days in advance.`;
  }
  return "";
}
