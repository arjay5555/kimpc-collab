// Deletes ONLY records created by this QA suite: accounts whose email starts with
// "qa-auto-" and member-scoped documents (bookings, notifications, support messages)
// belonging to those accounts. Audit-log entries are intentionally left in place.
// Usage: node lib/cleanup.cjs [--dry-run]
const path = require("node:path");
const { createRequire } = require("node:module");
const serverDir = path.resolve(__dirname, "../../../server");
const serverRequire = createRequire(path.join(serverDir, "package.json"));
serverRequire("dotenv").config({ path: path.join(serverDir, ".env"), quiet: true });
const mongoose = serverRequire("mongoose");
const { Account, Application, Notification, SupportMessage } = serverRequire("./models");

const QA_EMAIL = /^qa-auto-[a-z0-9-]+@kimpc\.test$/;

async function cleanup({ dryRun = false } = {}) {
  if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGODB_URI);
  const filterAcc = { email: { $regex: QA_EMAIL } };
  const filterMember = { memberEmail: { $regex: QA_EMAIL } };
  const qaAppIds = (await Application.find(filterMember).select("_id").lean()).map((a) => a._id);
  const filterNotif = { $or: [filterMember, ...(qaAppIds.length ? [{ relatedApplicationId: { $in: qaAppIds } }] : [])] };
  const counts = {
    accounts: await Account.countDocuments(filterAcc),
    applications: await Application.countDocuments(filterMember),
    notifications: await Notification.countDocuments(filterNotif),
    supportMessages: await SupportMessage.countDocuments(filterMember),
  };
  if (!dryRun) {
    await Notification.deleteMany(filterNotif); // incl. manager notifications about QA bookings
    await Application.deleteMany(filterMember);
    await SupportMessage.deleteMany(filterMember);
    await Account.deleteMany(filterAcc);
  }
  return counts;
}

async function getAccount(email) {
  if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGODB_URI);
  return Account.findOne({ email: String(email).toLowerCase() }).lean();
}

// Marks a QA account as email-verified so login tests can proceed without a mailbox.
async function verifyQaAccount(email) {
  if (!QA_EMAIL.test(String(email))) throw new Error("refusing to modify non-QA account");
  if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGODB_URI);
  const doc = await Account.findOne({ email });
  if (!doc) return null;
  await Account.updateOne({ _id: doc._id }, { $set: { verificationStatus: "verified", verifiedAt: new Date(), emailVerified: true } });
  return Account.findById(doc._id).lean();
}

// Sets a QA account's stored avatar directly (simulates a legacy / local-upload value).
async function setQaAvatar(email, avatar) {
  if (!QA_EMAIL.test(String(email))) throw new Error("refusing to modify non-QA account");
  if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGODB_URI);
  await Account.updateOne({ email }, { $set: { avatar } });
}

// Counts a QA member's bookings matching extra filters (e.g. dates).
async function countQaApplications(email, filter = {}) {
  if (!QA_EMAIL.test(String(email))) throw new Error("refusing to query non-QA account");
  if (mongoose.connection.readyState !== 1) await mongoose.connect(process.env.MONGODB_URI);
  return Application.countDocuments({ memberEmail: email, ...filter });
}

async function close() {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
}

module.exports = { cleanup, getAccount, verifyQaAccount, setQaAvatar, countQaApplications, close, QA_EMAIL };

if (require.main === module) {
  cleanup({ dryRun: process.argv.includes("--dry-run") })
    .then((c) => console.log((process.argv.includes("--dry-run") ? "[dry-run] would delete " : "deleted ") + JSON.stringify(c)))
    .catch((e) => { console.error(e.message); process.exitCode = 1; })
    .finally(close);
}
