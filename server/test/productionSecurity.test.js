const assert = require("node:assert/strict");
const { test } = require("node:test");
const request = require("supertest");
const secretBox = require("../services/secretBox");

process.env.JWT_SECRET ||= "test-only-secret-for-production-security";
process.env.NODE_ENV = "production";
process.env.TRUST_PROXY = "loopback";

test("production rejects plaintext requests and sends HSTS on secure requests", async () => {
  const app = require("../app");
  await request(app).get("/api/unknown").expect(403, { ok: false, error: "HTTPS is required." });
  await request(app).get("/api/unknown").set("X-Forwarded-Proto", "https")
    .expect("Strict-Transport-Security", /max-age=/)
    .expect(404);
});

test("production validates the key and reads older encrypted values during rotation", () => {
  delete process.env.INTEGRATION_SECRET_KEY;
  delete process.env.INTEGRATION_PREVIOUS_SECRET_KEY;
  assert.throws(() => secretBox.validateKeys(), /required in production/);

  const previous = "11".repeat(32);
  const current = "22".repeat(32);
  process.env.INTEGRATION_SECRET_KEY = previous;
  const oldValue = secretBox.encrypt("old value");

  secretBox._resetForTests();
  process.env.INTEGRATION_SECRET_KEY = current;
  process.env.INTEGRATION_PREVIOUS_SECRET_KEY = previous;
  assert.equal(secretBox.decrypt(oldValue), "old value");
  const newValue = secretBox.encrypt("new value");

  secretBox._resetForTests();
  delete process.env.INTEGRATION_PREVIOUS_SECRET_KEY;
  assert.equal(secretBox.decrypt(oldValue), null);
  assert.equal(secretBox.decrypt(newValue), "new value");
});
