const assert = require("node:assert/strict");
const { test } = require("node:test");
const errorHandler = require("../middleware/errorHandler");

test("version conflict logs omit booking details and preserve the client response", (t) => {
  const log = t.mock.method(console, "error", () => {});
  const current = { version: 3, memberEmail: "member@example.test", paymentAmount: 1000 };
  const error = Object.assign(new Error("Booking was updated."), {
    name: "VersionConflictError",
    current,
  });
  const response = {
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
    },
  };

  errorHandler(error, { method: "PUT", originalUrl: "/api/bookings/123" }, response);

  assert.equal(log.mock.callCount(), 1);
  assert.deepEqual(log.mock.calls[0].arguments, ["[API Error] PUT: 409 VERSION_CONFLICT"]);
  assert.equal(response.statusCode, 409);
  assert.deepEqual(response.body, {
    error: "VERSION_CONFLICT",
    message: "Booking was updated.",
    currentVersion: 3,
    current,
  });
});
