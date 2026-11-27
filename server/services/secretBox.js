/**
 * Server-managed encryption for persisted integration secrets.
 *
 * Key source (first match wins):
 *   1. INTEGRATION_SECRET_KEY  - 32 bytes as 64 hex chars or base64 (recommended for production)
 *   2. Derived from JWT_SECRET via HKDF (works out of the box; rotating JWT_SECRET then
 *      makes stored custom secrets unreadable, so those integrations fall back to Default)
 *
 * Ciphertext format: "enc:v1:<base64url(iv | authTag | ciphertext)>" using AES-256-GCM.
 */
const crypto = require("crypto");

const PREFIX = "enc:v1:";
let cachedKey = null;
let warnedDerived = false;

function loadKey() {
  if (cachedKey) return cachedKey;
  const raw = String(process.env.INTEGRATION_SECRET_KEY || "").trim();
  if (raw) {
    const buf = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
    if (buf.length !== 32) {
      throw new Error("[secretBox] INTEGRATION_SECRET_KEY must decode to exactly 32 bytes.");
    }
    cachedKey = buf;
    return cachedKey;
  }
  const jwtSecret = require("../config/jwtSecret");
  if (!warnedDerived) {
    warnedDerived = true;
    console.warn("[secretBox] INTEGRATION_SECRET_KEY not set; deriving integration encryption key from JWT_SECRET.");
  }
  cachedKey = Buffer.from(crypto.hkdfSync("sha256", jwtSecret, "kimpc-integrations", "integration-secrets-v1", 32));
  return cachedKey;
}

function isEncrypted(value) {
  return typeof value === "string" && value.startsWith(PREFIX);
}

function encrypt(plain) {
  const text = String(plain ?? "");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", loadKey(), iv);
  const ct = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + Buffer.concat([iv, tag, ct]).toString("base64url");
}

/** Returns the plaintext, or null when the value cannot be decrypted (wrong key / tampered). */
function decrypt(value) {
  if (!isEncrypted(value)) return null;
  try {
    const buf = Buffer.from(value.slice(PREFIX.length), "base64url");
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const ct = buf.subarray(28);
    const decipher = crypto.createDecipheriv("aes-256-gcm", loadKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

/** Keyed fingerprint of a configuration; binds test results to the exact values tested. */
function fingerprint(provider, values) {
  const keys = Object.keys(values || {}).sort();
  const canonical = JSON.stringify([provider, keys.map((k) => [k, String(values[k] ?? "")])]);
  return crypto.createHmac("sha256", loadKey()).update(canonical).digest("base64url");
}

module.exports = { encrypt, decrypt, isEncrypted, fingerprint, _resetForTests: () => { cachedKey = null; } };
