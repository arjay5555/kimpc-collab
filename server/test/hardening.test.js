process.env.JWT_SECRET = process.env.JWT_SECRET || "x".repeat(48);
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { handleCalendarWebhook } = require("../services/googleCalendarService");

test("calendar webhook rejects calls without a valid channel token", async (t) => {
  t.mock.method(console, "warn", () => {});
  const missing = await handleCalendarWebhook({ "x-goog-channel-id": "channel-1" });
  assert.equal(missing.ok, false);
  assert.equal(missing.message, "Invalid channel token");
  const wrong = await handleCalendarWebhook({ "x-goog-channel-id": "channel-1", "x-goog-channel-token": "nope" });
  assert.equal(wrong.ok, false);
});

test("calendar webhook accepts the token it issued (sync handshake)", async (t) => {
  t.mock.method(console, "log", () => {});
  const token = crypto.createHmac("sha256", require("../config/jwtSecret")).update("calendar-channel:channel-1").digest("hex");
  const result = await handleCalendarWebhook({
    "x-goog-channel-id": "channel-1", "x-goog-channel-token": token, "x-goog-resource-state": "sync",
  });
  assert.equal(result.ok, true);
  assert.equal(result.state, "sync");
});

test("route files no longer return raw error messages on 500/502 responses", () => {
  const routes = path.join(__dirname, "..", "routes");
  const offenders = [];
  for (const file of ["calendar.js", "geoRoutes.js", "adminManagementRoutes.js", "accountRoutes.js"]) {
    const text = fs.readFileSync(path.join(routes, file), "utf8");
    if (/status\((500|502)\)\.json\(\{[^}]*(err|error)\.message/.test(text)) offenders.push(file);
  }
  assert.deepEqual(offenders, []);
});

test("one-time codes use a cryptographic generator", () => {
  const text = fs.readFileSync(path.join(__dirname, "..", "routes", "accountRoutes.js"), "utf8");
  assert.equal(/Math\.random\(\)/.test(text), false);
});
