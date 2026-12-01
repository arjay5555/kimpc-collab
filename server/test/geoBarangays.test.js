process.env.JWT_SECRET = process.env.JWT_SECRET || "geo-barangays-test-secret".padEnd(48, "x");
const assert = require("node:assert/strict");
const { test } = require("node:test");
const geoService = require("../services/geoService");

test("Kalilangan barangay list uses the names the map knows (Barorawon, Central Poblacion)", async (t) => {
  const psgc = [
    { code: "1", name: "Baborawon" }, { code: "2", name: "Poblacion" }, { code: "3", name: "West Poblacion" },
    { code: "4", name: "Ninoy Aquino" },
  ];
  t.mock.method(globalThis, "fetch", async () => ({ ok: true, status: 200, text: async () => JSON.stringify(psgc) }));
  const list = await geoService.getBarangays("101307999"); // unique code: bypasses the cache
  const names = list.map((item) => item.name);
  assert.ok(names.includes("Barorawon"));
  assert.ok(names.includes("Central Poblacion"));
  assert.equal(names.includes("Baborawon"), false);
  assert.equal(names.includes("Poblacion"), false);
  assert.ok(names.includes("West Poblacion"));
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b)));
});
