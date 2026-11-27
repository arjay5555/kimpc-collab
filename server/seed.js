// Creates or repairs the demo/test accounts (run with: npm run seed).
// Idempotent: safe to run any number of times. Existing accounts are re-synced so they can always
// sign in with the documented credentials (verified, unlocked, not suspended/archived).
// Change these passwords after your first login in any real deployment.
const path = require("path");
require("dotenv").config({ path: path.join(__dirname, ".env") });
if (!process.env.MONGODB_URI) {
  require("dotenv").config({ path: path.join(__dirname, "..", ".env") });
}

const bcrypt = require("bcryptjs");
const { connectDB, disconnectDB } = require("./config/database");
const Account = require("./models/Account");

const demoAccounts = [
  { fullName: "System Admin", email: "admin@kimpc.test", password: "Admin123!", role: "admin" },
  { fullName: "Alex Manager", email: "manager@kimpc.test", password: "Manager123!", role: "manager" },
  // Primary QA member account (used in test plans).
  { fullName: "Test Member", email: "member@kimpc.test", password: "Member123!", role: "member" },
  // Legacy demo member kept for backwards compatibility.
  { fullName: "Demo Member", email: "demo.member@kimpc.test", password: "Member123!", role: "member" },
];

// Next free member ID in the M(YY)(NNNN) format, matching the registration route.
async function nextCooperativeId(reserved) {
  const year = String(new Date().getFullYear()).slice(-2);
  const prefix = `M${year}`;
  const regex = new RegExp(`^${prefix}(\\d{4})$`, "i");
  const accounts = await Account.find({ cooperativeId: regex }).select("cooperativeId").lean();
  const used = new Set([...accounts.map((a) => String(a.cooperativeId).toUpperCase()), ...reserved]);
  let highest = 0;
  for (const id of used) {
    const seq = parseInt(String(id).slice(3), 10);
    if (id.startsWith(prefix) && !isNaN(seq)) highest = Math.max(highest, seq);
  }
  const id = `${prefix}${String(highest + 1).padStart(4, "0")}`;
  reserved.add(id);
  return id;
}

function loginReadyFields(person, passwordHash) {
  return {
    role: person.role,
    passwordHash,
    emailVerified: true,
    verificationStatus: "verified",
    verifiedAt: new Date(),
    isSuspended: false,
    suspendedAt: null,
    suspensionReason: "",
    isArchived: false,
    archivedAt: null,
    failedLoginAttempts: 0,
    lockoutUntil: null,
    mustChangePassword: false,
  };
}

(async () => {
  await connectDB();
  const reservedIds = new Set();

  for (const person of demoAccounts) {
    const passwordHash = await bcrypt.hash(person.password, 10);
    const existing = await Account.findOne({ email: person.email });

    if (existing) {
      Object.assign(existing, loginReadyFields(person, passwordHash));
      if (!existing.fullName) existing.fullName = person.fullName;
      if (person.role === "member" && !existing.cooperativeId) {
        existing.cooperativeId = await nextCooperativeId(reservedIds);
      }
      await existing.save();
      console.log(
        `Synced ${person.role}: ${person.email}${existing.cooperativeId ? ` [${existing.cooperativeId}]` : ""}  (password: ${person.password})`
      );
      continue;
    }

    const [firstName, ...rest] = person.fullName.split(/\s+/);
    const created = await Account.create({
      fullName: person.fullName,
      firstName,
      lastName: rest.join(" "),
      email: person.email,
      ...(person.role === "member" ? { cooperativeId: await nextCooperativeId(reservedIds) } : {}),
      ...loginReadyFields(person, passwordHash),
    });
    console.log(
      `Created ${person.role}: ${person.email}${created.cooperativeId ? ` [${created.cooperativeId}]` : ""}  (password: ${person.password})`
    );
  }

  await disconnectDB();
})().catch(async (error) => {
  console.error(error);
  try {
    await disconnectDB();
  } catch {
    // ignore
  }
  process.exit(1);
});
