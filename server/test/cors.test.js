const assert = require("node:assert/strict");
const { test } = require("node:test");
const { once } = require("node:events");

test("API preflight allows only configured frontend origins", async (t) => {
  process.env.JWT_SECRET ||= "test-only-secret-for-the-cors-suite";
  process.env.CORS_ALLOWED_ORIGINS = "https://portal.example.test";
  const app = require("../app");
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/api/sessions`;
  const preflight = (origin) => fetch(url, {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization,content-type",
    },
  });

  const allowed = await preflight("https://portal.example.test");
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("access-control-allow-origin"), "https://portal.example.test");
  assert.match(allowed.headers.get("access-control-allow-headers"), /authorization/i);
  assert.match(allowed.headers.get("vary"), /origin/i);

  const denied = await preflight("https://other.example.test");
  assert.equal(denied.headers.get("access-control-allow-origin"), null);

  const direct = await fetch(url);
  assert.equal(direct.headers.get("access-control-allow-origin"), null);
  assert.match(direct.headers.get("content-type"), /application\/json/);
});
