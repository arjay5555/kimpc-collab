/**
 * Shared Philippine mobile number validation / normalization (mirrors server/utils/phone.js).
 *
 * Accepted input formats (spaces and hyphens allowed as separators only):
 *   09XXXXXXXXX     (11 digits)
 *   +639XXXXXXXXX
 *   639XXXXXXXXX
 * Normalized format: 09XXXXXXXXX
 */
export const PHONE_ERROR = "Enter a valid phone number (e.g. 09171234567 or +639171234567).";
export const PHONE_PLACEHOLDER = "09XXXXXXXXX";
export const PHONE_MAX_LENGTH = 16;

export function normalizePhone(value) {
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

export function isValidPhone(value) {
  const normalized = normalizePhone(value);
  return typeof normalized === "string" && normalized.length === 11;
}

/**
 * Returns { ok: true, value } (normalized, "" if empty and optional) or { ok: false, error }.
 */
export function validatePhone(value, { required = false } = {}) {
  const raw = String(value ?? "").trim();
  if (!raw) {
    return required ? { ok: false, error: "Phone number is required." } : { ok: true, value: "" };
  }
  const normalized = normalizePhone(raw);
  if (!normalized) return { ok: false, error: PHONE_ERROR };
  return { ok: true, value: normalized };
}

/** Strips characters that can never be part of a phone number while typing. */
export function sanitizePhoneInput(value) {
  return String(value ?? "").replace(/[^\d+\s-]/g, "").slice(0, PHONE_MAX_LENGTH);
}
