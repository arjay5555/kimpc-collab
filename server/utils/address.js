/**
 * Shared address field validation (street / municipality-city / province-region).
 * Values are trimmed and internal whitespace collapsed. Empty values are allowed
 * (fields are optional); non-empty values must satisfy length + character rules.
 */
const ADDRESS_RULES = {
  address: {
    label: "Purok / Street Address",
    max: 120,
    // letters (any language, incl. n-tilde), digits, spaces and common address punctuation
    pattern: /^[\p{L}\p{M}0-9 .,'#/()&-]+$/u,
    charsHint: "letters, numbers, spaces and . , ' # / ( ) & -",
  },
  city: {
    label: "Municipality / City",
    max: 80,
    pattern: /^[\p{L}\p{M} .,'()-]+$/u,
    charsHint: "letters, spaces and . , ' ( ) -",
  },
  region: {
    label: "Province / Region",
    max: 80,
    pattern: /^[\p{L}\p{M}0-9 .,'()-]+$/u,
    charsHint: "letters, numbers, spaces and . , ' ( ) -",
  },
};

function normalizeAddressText(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

/**
 * Validates one address field. Returns { ok: true, value } or { ok: false, error }.
 */
function validateAddressField(field, value) {
  const rule = ADDRESS_RULES[field];
  const normalized = normalizeAddressText(value);
  if (!rule || !normalized) return { ok: true, value: normalized };
  if (normalized.length < 2) {
    return { ok: false, error: `${rule.label} must be at least 2 characters.` };
  }
  if (normalized.length > rule.max) {
    return { ok: false, error: `${rule.label} must be ${rule.max} characters or fewer.` };
  }
  if (!rule.pattern.test(normalized)) {
    return { ok: false, error: `${rule.label} may only contain ${rule.charsHint}.` };
  }
  if (!/\p{L}/u.test(normalized)) {
    return { ok: false, error: `${rule.label} must contain letters.` };
  }
  if (/(.)\1{4,}/u.test(normalized)) {
    return { ok: false, error: `${rule.label} does not look like a valid entry.` };
  }
  return { ok: true, value: normalized };
}

module.exports = { ADDRESS_RULES, normalizeAddressText, validateAddressField };
