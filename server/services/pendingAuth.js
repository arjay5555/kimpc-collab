/**
 * Short-lived administrator authorization state kept in MongoDB (collection SystemSetting) instead of server memory:
 *  - one-time delete tokens (also used as the PIN proof for integration approvals)
 *  - the e-mailed account-deletion OTP and its attempt counter
 *
 * Nothing here depends on one Node process, so it survives restarts and works behind several server instances.
 * Tokens and codes are stored hashed, expire on their own, and a token can be consumed only once (atomic delete).
 */
const crypto = require("crypto");
const SystemSetting = require("../models/SystemSetting");

const TOKEN_PREFIX = "pending_auth:token:";
const OTP_PREFIX = "pending_auth:otp:";
const sha256 = (value) => crypto.createHash("sha256").update(String(value)).digest("hex");
const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** Removes expired records so abandoned tokens and codes do not pile up. */
async function purgeExpired() {
  await SystemSetting.deleteMany({
    key: { $regex: "^pending_auth:" },
    "value.expiresAt": { $lt: Date.now() },
  });
}

// ---------- single-use authorization tokens ----------

/** Stores token data ({ adminEmail, targetEmail, purpose, tokenVersion, expiresAt }) under the token's hash. */
async function saveToken(token, data) {
  await purgeExpired().catch(() => {});
  await SystemSetting.updateOne(
    { key: TOKEN_PREFIX + sha256(token) },
    { $set: { value: data, description: "Pending administrator authorization token", updatedBy: data.adminEmail || "system" } },
    { upsert: true }
  );
}

/** Returns the stored data for a token, or null when it is unknown or expired (expired records are removed). */
async function readToken(token) {
  if (!token || typeof token !== "string") return null;
  const key = TOKEN_PREFIX + sha256(token);
  const doc = await SystemSetting.findOne({ key }).lean();
  if (!doc) return null;
  if (!doc.value || doc.value.expiresAt <= Date.now()) {
    await SystemSetting.deleteOne({ key });
    return null;
  }
  return doc.value;
}

/** Single-use: true only for the one caller that actually removes the token. */
async function consumeToken(token) {
  if (!token || typeof token !== "string") return false;
  const result = await SystemSetting.deleteOne({ key: TOKEN_PREFIX + sha256(token) });
  return result.deletedCount === 1;
}

// ---------- e-mailed OTP ----------

async function saveOtp(adminEmail, { code, targetEmail, expiresAt }) {
  await purgeExpired().catch(() => {});
  await SystemSetting.updateOne(
    { key: OTP_PREFIX + adminEmail },
    {
      $set: {
        value: { codeHash: sha256(adminEmail + "|" + targetEmail + "|" + code), targetEmail, expiresAt, attempts: 0 },
        description: "Pending account-deletion OTP",
        updatedBy: adminEmail,
      },
    },
    { upsert: true }
  );
}

async function readOtp(adminEmail) {
  const key = OTP_PREFIX + adminEmail;
  const doc = await SystemSetting.findOne({ key }).lean();
  if (!doc) return null;
  if (!doc.value || doc.value.expiresAt <= Date.now()) {
    await SystemSetting.deleteOne({ key });
    return { expired: true };
  }
  return doc.value;
}

/** Atomically counts one verification attempt and returns the new attempt number. */
async function countOtpAttempt(adminEmail) {
  const doc = await SystemSetting.findOneAndUpdate(
    { key: OTP_PREFIX + adminEmail },
    { $inc: { "value.attempts": 1 } },
    { returnDocument: "after" }
  ).lean();
  return doc?.value?.attempts ?? 0;
}

function otpMatches(session, adminEmail, targetEmail, enteredCode) {
  return safeEqual(session.codeHash, sha256(adminEmail + "|" + targetEmail + "|" + enteredCode));
}

async function clearOtp(adminEmail) {
  await SystemSetting.deleteOne({ key: OTP_PREFIX + adminEmail });
}

module.exports = { saveToken, readToken, consumeToken, saveOtp, readOtp, countOtpAttempt, otpMatches, clearOtp, purgeExpired };
