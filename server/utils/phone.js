/**
 * Shared Philippine mobile number validation / normalization.
 *
 * Accepted input formats (spaces and hyphens allowed as separators only):
 *   09XXXXXXXXX     (11 digits)
 *   +639XXXXXXXXX
 *   639XXXXXXXXX
 * Stored/normalized format: 09XXXXXXXXX
 */
const PHONE_ERROR = "Enter a valid phone number (e.g. 09171234567 or +639171234567).";

function normalizePhone(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (!/^\+?[\d\s-]+$/.test(raw)) return null;
  const compact = raw.replace(/[\s-]/g, "");
  let match = compact.match(/^09(\d{9})$/);
  if (match) return `09${match[1]}`;
  match = compact.match(/^\+?639(\d{9})$/);
  if (match) return `09${match[1]}`;
  return null;
}

function isValidPhone(value) {
  const normalized = normalizePhone(value);
  return typeof normalized === "string" && normalized.length === 11;
}

/**
 * Validates a phone field.
 * Returns { ok: true, value } with normalized value ("" when empty & optional),
 * or { ok: false, error }.
 */
function validatePhone(value, { required = false } = {}) {
  const raw = String(value ?? "").trim();
  if (!raw) {
    return required ? { ok: false, error: "Phone number is required." } : { ok: true, value: "" };
  }
  const normalized = normalizePhone(raw);
  if (!normalized) return { ok: false, error: PHONE_ERROR };
  return { ok: true, value: normalized };
}

module.exports = { PHONE_ERROR, normalizePhone, isValidPhone, validatePhone };
