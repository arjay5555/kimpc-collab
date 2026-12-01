// Sign-up form rules. Keep in sync with the checks in server/routes/authRoutes.js (POST /registrations).

export const STEP_FIELDS = {
  1: ["firstName", "lastName", "phone", "address"],
  2: ["username", "email", "password", "confirmPassword"],
};

const NAME_RE = /^\p{L}[\p{L}\s.'-]*$/u;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_RE = /^[a-z0-9][a-z0-9._-]*$/i;

/** "0917 123 4567" / "+63 917-123-4567" -> "09171234567" / "+639171234567". */
export function normalizePhone(value) {
  const v = String(value || "").trim();
  const digits = v.replace(/\D/g, "");
  return v.startsWith("+") ? `+${digits}` : digits;
}

function nameError(value) {
  const v = value.trim();
  if (!v) return "Required";
  if (v.length < 2) return "Too short";
  if (!NAME_RE.test(v)) return "Letters only";
  return "";
}

export function validateSignupField(name, raw, all = {}) {
  const value = String(raw ?? "");
  switch (name) {
    case "firstName":
      return nameError(value);
    case "lastName":
      return nameError(value);
    case "phone": {
      if (!value.trim()) return "Required";
      if (!/^(09\d{9}|\+639\d{9})$/.test(normalizePhone(value))) {
        return "Enter a valid PH number";
      }
      return "";
    }
    case "address": {
      const v = value.trim();
      if (!v) return "Required";
      if (v.length < 10) return "Add barangay and town";
      if (v.length > 150) return "Too long";
      return "";
    }
    case "username": {
      const v = value.trim();
      if (!v) return "Required";
      if (v.length < 4) return "At least 4 characters";
      if (v.length > 30) return "Too long";
      if (!USERNAME_RE.test(v)) {
        return "Letters, numbers . _ - only";
      }
      return "";
    }
    case "email": {
      const v = value.trim();
      if (!v) return "Required";
      if (v.length > 120 || !EMAIL_RE.test(v)) return "Enter a valid email";
      return "";
    }
    case "password":
      if (!value) return "Required";
      if (value.length < 8) return "At least 8 characters";
      if (value.length > 72) return "Too long";
      if (!/[A-Za-z]/.test(value) || !/\d/.test(value)) return "Add a letter and a number";
      if (all.username && value.toLowerCase().includes(String(all.username).trim().toLowerCase()) && String(all.username).trim().length >= 4) {
        return "Must not contain username";
      }
      return "";
    case "confirmPassword":
      if (!value) return "Required";
      if (value !== all.password) return "Does not match";
      return "";
    default:
      return "";
  }
}

/** Returns { field: message } for the invalid fields of a step (1, 2) or all fields ("all"). */
export function validateSignup(values, step = "all") {
  const fields = step === "all" ? [...STEP_FIELDS[1], ...STEP_FIELDS[2]] : STEP_FIELDS[step];
  const errors = {};
  for (const f of fields) {
    const msg = validateSignupField(f, values[f], values);
    if (msg) errors[f] = msg;
  }
  return errors;
}

// Password checklist. "required" rules block sign-up; the others only raise the strength level.
export const PASSWORD_RULES = [
  { id: "length", label: "8+ chars", required: true, test: (p) => p.length >= 8 },
  { id: "letter", label: "Letter", required: true, test: (p) => /[A-Za-z]/.test(p) },
  { id: "number", label: "Number", required: true, test: (p) => /\d/.test(p) },
  { id: "case", label: "Aa mixed case", required: false, test: (p) => /[a-z]/.test(p) && /[A-Z]/.test(p) },
  { id: "symbol", label: "Symbol !@#", required: false, test: (p) => /[^A-Za-z0-9]/.test(p) },
  { id: "long", label: "12+ chars", required: false, test: (p) => p.length >= 12 },
];

export const PASSWORD_LEVEL_LABELS = ["", "Too weak", "Okay", "Good", "Strong"];

/** 0 = empty, 1 = a required rule is missing, 2 = required only, 3 = +1 tip, 4 = +2 tips or more. */
export function passwordLevel(pwd) {
  if (!pwd) return 0;
  if (PASSWORD_RULES.some((r) => r.required && !r.test(pwd))) return 1;
  const tips = PASSWORD_RULES.filter((r) => !r.required && r.test(pwd)).length;
  return tips >= 2 ? 4 : tips === 1 ? 3 : 2;
}
