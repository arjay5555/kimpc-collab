const crypto = require("node:crypto");
const Account = require("../models/Account");
const { dispatchEmail } = require("./mailer");

const hashToken = (token) => crypto.createHash("sha256").update(token).digest("hex");

async function sendAccountActivation(account) {
  try {
    const token = crypto.randomBytes(32).toString("hex");
    const base = String(process.env.APP_BASE_URL || "http://localhost:3000").trim().replace(/\/+$/, "");
    const link = new URL(base + "/activate-account");
    if (!["http:", "https:"].includes(link.protocol)) return false;
    link.hash = new URLSearchParams({ token }).toString();
    const updated = await Account.updateOne(
      { _id: account._id, email: account.email, emailVerified: { $ne: true }, isArchived: { $ne: true }, verificationStatus: { $ne: "declined" } },
      { $set: { emailActivationToken: hashToken(token), emailActivationExpiresAt: new Date(Date.now() + 24 * 60 * 60_000) }, $inc: { version: 1 } }
    );
    if (!updated.modifiedCount) return false;
    const result = await dispatchEmail({
      to: account.email,
      subject: "Activate your KIMPC account",
      text: "Confirm your email address using the link below. The link expires in 24 hours.\n\n" + link.toString(),
    });
    return Boolean(result?.sent);
  } catch {
    return false;
  }
}

async function activateAccountEmail(token) {
  if (typeof token !== "string" || !/^[0-9a-f]{64}$/.test(token)) return null;
  return Account.findOneAndUpdate(
    {
      emailActivationToken: hashToken(token),
      emailActivationExpiresAt: { $gt: new Date() },
      emailVerified: { $ne: true },
      isArchived: { $ne: true },
      isSuspended: { $ne: true },
      verificationStatus: { $ne: "declined" },
    },
    [
      { $set: {
        emailVerified: true,
        emailVerifiedAt: "$$NOW",
        verificationStatus: { $cond: ["$activateAfterEmailVerification", "verified", "$verificationStatus"] },
        verifiedAt: { $cond: ["$activateAfterEmailVerification", "$$NOW", "$verifiedAt"] },
        activateAfterEmailVerification: false,
        version: { $add: [{ $ifNull: ["$version", 0] }, 1] },
      } },
      { $unset: ["emailActivationToken", "emailActivationExpiresAt"] },
    ],
    { returnDocument: "after", updatePipeline: true }
  );
}

module.exports = { sendAccountActivation, activateAccountEmail };
