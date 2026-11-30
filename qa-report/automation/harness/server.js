/**
 * Isolated QA server harness.
 *
 * - Starts a throwaway mongod on 127.0.0.1:27099 with a fresh temp dbpath.
 * - Boots server/app.js directly (NOT server.js) so server/.env is never loaded:
 *   no Atlas URI, no SMTP / Cloudinary / OneSignal / Google / OCR credentials.
 * - Refuses to run if the DB URI is anything other than the local test instance.
 */
const path = require("path");
const fs = require("fs");
const os = require("os");
const { spawn } = require("child_process");

const SERVER_DIR = path.resolve(__dirname, "..", "..", "..", "server");
const MONGOD = process.env.QA_MONGOD || "C:/Program Files/MongoDB/Server/9.0/bin/mongod.exe";
const DB_PORT = 27099;
const APP_PORT = Number(process.env.QA_APP_PORT || 3999);
const MONGODB_URI = `mongodb://127.0.0.1:${DB_PORT}/kimpc_qa`;

// Hard environment isolation: wipe anything integration-related that may exist in the shell.
for (const key of Object.keys(process.env)) {
  if (/SMTP|CLOUDINARY|ONESIGNAL|GOOGLE|RECAPTCHA|WEATHER|OCR|ORS_|FACEBOOK|RESEND|MONGODB/i.test(key)) {
    delete process.env[key];
  }
}
process.env.MONGODB_URI = MONGODB_URI;
process.env.NODE_ENV = "test";
process.env.RECAPTCHA_ENABLED = "false";
process.env.SMTP_ENABLED = "false";
process.env.GOOGLE_ENABLED = "false";
process.env.WEATHER_ENABLED = "false";
process.env.PORT = String(APP_PORT);
// Since d8ab67a the server refuses to start without JWT_SECRET (config/jwt.js).
// Use a random per-run secret; TC-36 checks that the OLD hard-coded literal no longer works.
process.env.JWT_SECRET = require("crypto").randomBytes(32).toString("hex");
// Login is limited to 10/min (middleware/rateLimit.js); the suite logs in ~4x per test.
// The code provides this switch for QA. Rate limiting itself is not covered by this suite.
process.env.RATE_LIMIT_DISABLED = process.env.QA_KEEP_RATE_LIMIT === "true" ? "false" : "true";

if (!/^mongodb:\/\/127\.0\.0\.1:27099\//.test(process.env.MONGODB_URI)) {
  console.error("[qa-harness] Refusing to start: DB URI is not the local QA instance.");
  process.exit(1);
}

const dbpath = fs.mkdtempSync(path.join(os.tmpdir(), "kimpc-qa-db-"));
// Single-node replica set: the server's booking guard (services/reservationGuard) uses
// MongoDB transactions, which a standalone mongod does not support.
const mongod = spawn(MONGOD, ["--dbpath", dbpath, "--port", String(DB_PORT), "--bind_ip", "127.0.0.1", "--replSet", "qa", "--quiet"], {
  stdio: ["ignore", "ignore", "inherit"],
});
mongod.on("exit", (code) => {
  console.error(`[qa-harness] mongod exited (${code})`);
});

function cleanup() {
  try { mongod.kill(); } catch {}
  setTimeout(() => {
    try { fs.rmSync(dbpath, { recursive: true, force: true }); } catch {}
    process.exit(0);
  }, 1500);
}
process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);
process.on("exit", () => { try { mongod.kill(); } catch {} });

async function main() {
  const mongoose = require(path.join(SERVER_DIR, "node_modules", "mongoose"));
  // Initiate the replica set once mongod accepts connections (direct connection to this node).
  for (let i = 0; i < 60; i++) {
    try {
      const admin = await mongoose.createConnection(`mongodb://127.0.0.1:${DB_PORT}/admin?directConnection=true`, { serverSelectionTimeoutMS: 1000 }).asPromise();
      try {
        await admin.db.admin().command({ replSetInitiate: { _id: "qa", members: [{ _id: 0, host: `127.0.0.1:${DB_PORT}` }] } });
      } catch (err) {
        if (!/already initialized/i.test(err.message)) throw err;
      }
      // Wait until this node is PRIMARY.
      for (let j = 0; j < 60; j++) {
        const hello = await admin.db.admin().command({ hello: 1 });
        if (hello.isWritablePrimary) break;
        await new Promise((r) => setTimeout(r, 250));
      }
      await admin.close();
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  for (let i = 0; i < 60; i++) {
    try {
      await mongoose.connect(MONGODB_URI, { serverSelectionTimeoutMS: 1000 });
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  if (mongoose.connection.readyState !== 1) throw new Error("Could not connect to local mongod");
  console.log(`[qa-harness] connected to ${mongoose.connection.host}:${mongoose.connection.port}/${mongoose.connection.name}`);

  const app = require(path.join(SERVER_DIR, "app.js"));
  app.get("/__qa/health", (req, res) => res.json({ ok: true, db: mongoose.connection.name }));
  app.listen(APP_PORT, "127.0.0.1", () => console.log(`[qa-harness] app listening on ${APP_PORT}`));
}

main().catch((err) => {
  console.error("[qa-harness] fatal:", err);
  cleanup();
});
