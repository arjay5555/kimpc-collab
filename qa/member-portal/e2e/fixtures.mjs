import fs from "node:fs";
import { test as base, expect } from "@playwright/test";
import { stubRecaptcha } from "./recaptcha-stub.mjs";
import { QA_PASSWORD } from "../lib/http.mjs";

export const memberCreds = () => ({ ...JSON.parse(fs.readFileSync(".auth/member.json", "utf8")), password: QA_PASSWORD });

// Every page: reCAPTCHA stubbed, console errors + failed API calls collected.
export const test = base.extend({
  diagnostics: [async ({ page }, use) => {
    const consoleErrors = [];
    const apiFailures = [];
    page.on("console", (m) => {
      if (m.type() === "error") consoleErrors.push(m.text());
    });
    page.on("pageerror", (e) => consoleErrors.push(`pageerror: ${e.message}`));
    page.on("response", (r) => {
      const u = r.url();
      if (u.includes("/api/") && r.status() >= 500) apiFailures.push(`${r.status()} ${r.request().method()} ${u.replace(/^https?:\/\/[^/]+/, "")}`);
    });
    await stubRecaptcha(page);
    await use({ consoleErrors, apiFailures });
  }, { auto: true }],
});

export async function loginViaUi(page, { email, password, remember = false } = {}) {
  ({ email = memberCreds().email, password = memberCreds().password } = { email, password });
  await page.goto("/login");
  await page.locator("#member-login-identifier").fill(email);
  await page.locator("#member-login-password").fill(password);
  if (remember) await page.locator("#remember-me").check();
  await expect(page.locator("#btn-login-submit")).toBeEnabled();
  await page.locator("#btn-login-submit").click();
  await page.waitForURL(/\/member(\/|$|\?)/, { timeout: 20_000 });
}

export { expect };
