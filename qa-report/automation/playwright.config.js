const { defineConfig } = require("@playwright/test");

const PORT = Number(process.env.QA_APP_PORT || 3999);

module.exports = defineConfig({
  testDir: "./tests",
  workers: 1, // shared local DB is reset per test
  fullyParallel: false,
  timeout: 30_000,
  reporter: [
    ["list"],
    ["json", { outputFile: "../results/results.json" }],
    ["html", { outputFolder: "../results/html", open: "never" }],
  ],
  use: { baseURL: `http://127.0.0.1:${PORT}` },
  webServer: {
    command: "node harness/server.js",
    url: `http://127.0.0.1:${PORT}/api/machinery-units`,
    timeout: 60_000,
    reuseExistingServer: false,
    stdout: "pipe",
    stderr: "pipe",
  },
});
