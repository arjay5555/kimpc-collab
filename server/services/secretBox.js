/**
 * Server-managed encryption for persisted integration secrets.
 *
 * Key source (first match wins):
 *   1. INTEGRATION_SECRET_KEY  - 32 bytes as 64 hex chars or base64 (recommended for production)
 *   2. Development only: derive from JWT_SECRET via HKDF.
 * INTEGRATION_PREVIOUS_SECRET_KEY can decrypt records written before key rotation.
 *
 * Ciphertext format: "enc:v1:<base64url(iv | authTag | ciphertext)>" using AES-256-GCM.
 */
const crypto = require("crypto");

const PREFIX = "enc:v1:";
let cachedKeys = null;
let warnedDerived = false;

function readKey(name) {
  const raw = String(process.env[name] || "").trim();
  if (!raw) return null;
  const key = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error(`[secretBox] ${name} must decode to exactly 32 bytes.`);
  }
  return key;
}

function loadKeys() {
  if (cachedKeys) return cachedKeys;
  const current = readKey("INTEGRATION_SECRET_KEY");
  const previous = readKey("INTEGRATION_PREVIOUS_SECRET_KEY");
  if (current) return (cachedKeys = previous ? [current, previous] : [current]);
  if (process.env.NODE_ENV === "production") {
    throw new Error("[secretBox] INTEGRATION_SECRET_KEY is required in production.");
  }
  const jwtSecret = require("../config/jwtSecret");
  if (!warnedDerived) {
    warnedDerived = true;
    console.warn("[secretBox] INTEGRATION_SECRET_KEY not set; deriving integration encryption key from JWT_SECRET.");
  }
  cachedKeys = [Buffer.from(crypto.hkdfSync("sha256", jwtSecret, "kimpc-integrations", "integration-secrets-v1", 32))];
  return cachedKeys;
}

function isEncrypted(value) {
  return typeof value === "string" && value.startsWith(PREFIX);
}

function encrypt(plain) {
  const text = String(plain ?? "");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", loadKeys()[0], iv);
  const ct = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return PREFIX + Buffer.concat([iv, tag, ct]).toString("base64url");
}

/** Returns the plaintext, or null when the value cannot be decrypted (wrong key / tampered). */
function decrypt(value) {
  if (!isEncrypted(value)) return null;
  const buf = Buffer.from(value.slice(PREFIX.length), "base64url");
  if (buf.length < 28) return null;
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const ct = buf.subarray(28);
  for (const key of loadKeys()) {
    try {
      const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
    } catch {
      // Try the previous key during rotation.
    }
  }
  return null;
}

/** Keyed fingerprint of a configuration; binds test results to the exact values tested. */
function fingerprint(provider, values) {
  const keys = Object.keys(values || {}).sort();
  const canonical = JSON.stringify([provider, keys.map((k) => [k, String(values[k] ?? "")])]);
  return crypto.createHmac("sha256", loadKeys()[0]).update(canonical).digest("base64url");
}

module.exports = { encrypt, decrypt, isEncrypted, fingerprint, validateKeys: () => { loadKeys(); }, _resetForTests: () => { cachedKeys = null; } };
