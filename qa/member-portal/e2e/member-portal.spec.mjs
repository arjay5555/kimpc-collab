// End-to-end Member Portal workflows against the running local stack.
import { test, expect, loginViaUi, memberCreds } from "./fixtures.mjs";
import { isoDay } from "../lib/http.mjs";
import { qaEmail } from "../lib/config.mjs";

const MEMBER_PAGES = [
  ["/member", /dashboard/i],
  ["/member/book", /machinery|equipment|browse/i],
  ["/applications", /booking/i],
  ["/member/payments", /payment/i],
  ["/member/notifications", /notification/i],
  ["/member/settings", /settings|personal information/i],
];

test.describe("Authentication", () => {
  test("login page renders with reCAPTCHA and gated submit", async ({ page, diagnostics }) => {
    await page.goto("/login");
    // The redesigned login page has no Sign In / Register tabs: the login form is shown directly.
    await expect(page.locator("#member-login-identifier")).toBeVisible();
    await expect(page.locator("#member-login-password")).toBeVisible();
    await expect(page.locator("#login-recaptcha [data-testid=recaptcha-stub]")).toBeVisible();
    await expect(page.locator("#btn-login-submit")).toBeEnabled();
    expect(diagnostics.apiFailures).toEqual([]);
  });

  test("member logs in and lands on the dashboard", async ({ page, diagnostics }) => {
    await loginViaUi(page);
    await expect(page).toHaveURL(/\/member/);
    await expect(page.getByText(/dashboard/i).first()).toBeVisible();
    expect(diagnostics.apiFailures).toEqual([]);
  });

  test("wrong password shows an error and stays on login", async ({ page }) => {
    await page.goto("/login");
    await page.locator("#member-login-identifier").fill(memberCreds().email);
    await page.locator("#member-login-password").fill("Definitely#Wrong1");
    await page.locator("#btn-login-submit").click();
    await expect(page.locator(".form-feedback.error, [role=alert]").first()).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });

  test("logout then log back in works (BUG-001 regression)", async ({ page }) => {
    await loginViaUi(page);
    await page.goto("/member/settings");
    await page.getByRole("button", { name: /^log out$/i }).first().click();
    await page.getByRole("button", { name: /yes, log out/i }).click();
    await expect(page).toHaveURL(/\/login/);
    await loginViaUi(page);
    await expect(page).toHaveURL(/\/member/);
  });

  test("unauthenticated visit to /member redirects to login", async ({ page }) => {
    await page.goto("/member/settings");
    await expect(page).toHaveURL(/\/login/);
  });

  test("member cannot open manager or admin pages", async ({ page }) => {
    await loginViaUi(page);
    for (const path of ["/manager", "/booking-approvals", "/account-management", "/audit-logs"]) {
      await page.goto(path);
      await expect(page, `member reached ${path}`).not.toHaveURL(new RegExp(`${path}$`));
    }
  });

  test("expired session redirects to login (frontend H1)", async ({ page }) => {
    await loginViaUi(page);
    await page.waitForLoadState("networkidle").catch(() => {});
    await page.evaluate(() => {
      const b64 = (o) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
      const expired = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ exp: Math.floor(Date.now() / 1000) - 60 })}.x`;
      for (const store of [localStorage, sessionStorage]) {
        for (const k of ["kimpc-jwt-token", "minders-jwt-token", "token"]) if (store.getItem(k)) store.setItem(k, expired);
      }
    });
    // Stay inside the SPA (no reload): a client-side navigation must end the expired session.
    // (The app may redirect before /member/settings ever renders, so don't wait for that URL.)
    await page.getByRole("link", { name: /^\s*settings\s*$/i }).first().click();
    await expect(page).toHaveURL(/\/login/, { timeout: 15_000 });
    await expect(page.locator("#member-login-identifier")).toBeVisible();
    await expect(page.getByRole("button", { name: /save personal information/i })).toHaveCount(0);
  });
});

// The redesigned page has no Register tab: sign-up is a two-step form at /login#signup.
const randomPhone = () => `0917${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`;
async function fillSignup(page, { email, username }) {
  await page.goto("/login#signup");
  await page.locator("#reg-first-name").fill("Qa");
  await page.locator("#reg-last-name").fill("Autotester");
  await page.locator("#reg-phone").fill(randomPhone());
  await page.locator("#reg-address").fill("QA Test Farm, Kalilangan, Bukidnon");
  await page.locator("#btn-register-next").click();
  await page.locator("#reg-username").fill(username);
  await page.locator("#reg-email").fill(email);
  await page.locator("#reg-password").fill("QaAuto#2026pass");
  await page.locator("#reg-confirm-password").fill("QaAuto#2026pass");
  // Ticking the terms opens the By-laws; the box only stays checked after "I Agree".
  await page.locator("#reg-terms").check({ force: true }).catch(() => {});
  await page.getByRole("button", { name: /^i agree$/i }).click();
  await expect(page.locator("#reg-terms")).toBeChecked();
  // Bug #2: the sign-up form shows the "I'm not a robot" check, and submit waits for it.
  await expect(page.locator("#signup-recaptcha [data-testid=recaptcha-stub]")).toBeVisible();
  await expect(page.locator("#btn-register-submit")).toBeEnabled();
}

test.describe("Registration", () => {
  test("register form has no editable Member ID and clears after success (BUG-015/028)", async ({ page }) => {
    await page.goto("/login#signup");
    await expect(page.locator("#reg-first-name")).toBeVisible();
    await expect(page.locator("#coop-registration-form").getByPlaceholder(/user id|member id|cooperative no/i)).toHaveCount(0);
    const email = qaEmail("e2ereg");
    await fillSignup(page, { email, username: email.split("@")[0] });
    await page.locator("#btn-register-submit").click();
    await expect(page.getByText(/account created/i).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/M\d{6}/).first()).toBeVisible();
    // Opening sign-up again (via the "First time here?" link, as a user would) shows an empty form.
    // (The URL still ends in #signup after success, so navigating to it again would not reopen it.)
    await page.locator("a.coop-join-link[href=\"#signup\"]").click();
    await expect(page.locator("#reg-first-name")).toHaveValue("");
    await expect(page.locator("#reg-phone")).toHaveValue("");
  });

  test("duplicate email shows a clear error", async ({ page }) => {
    await fillSignup(page, { email: memberCreds().email, username: qaEmail("e2edup").split("@")[0] });
    await page.locator("#btn-register-submit").click();
    await expect(page.getByText(/already|exists|registered/i).first()).toBeVisible();
  });

  test("forgot password with unknown email shows friendly message (BUG-029)", async ({ page }) => {
    await page.goto("/forgot-password");
    await page.getByPlaceholder(/cooperative no\. id or email|email/i).first().fill("qa-auto-ghost@kimpc.test");
    await page.getByRole("button", { name: /send|reset/i }).first().click();
    // Generic answer that reveals nothing about whether the account exists.
    await expect(page.getByText(/if the account is eligible|if an account exists/i)).toBeVisible();
  });
});

test.describe("Member pages", () => {
  test("every member page loads without console errors or 5xx API calls", async ({ page, diagnostics }) => {
    await loginViaUi(page);
    const problems = [];
    for (const [path, heading] of MEMBER_PAGES) {
      diagnostics.consoleErrors.length = 0;
      diagnostics.apiFailures.length = 0;
      await page.goto(path);
      await page.waitForLoadState("networkidle").catch(() => {});
      if (!(await page.getByText(heading).first().isVisible().catch(() => false))) problems.push(`${path}: expected heading ${heading}`);
      const errs = diagnostics.consoleErrors.filter((e) => !/favicon|OneSignal|recaptcha|Download the React DevTools/i.test(e));
      if (errs.length) problems.push(`${path}: console errors → ${errs.slice(0, 3).join(" | ")}`);
      if (diagnostics.apiFailures.length) problems.push(`${path}: API failures → ${diagnostics.apiFailures.join(", ")}`);
    }
    expect(problems, problems.join("\n")).toEqual([]);
  });

  test("sidebar links navigate to real pages (no broken links)", async ({ page }) => {
    await loginViaUi(page);
    const broken = [];
    for (const name of ["Dashboard", "Browse Machinery", "My Bookings", "Payments", "Settings"]) {
      await page.goto("/member");
      const link = page.getByRole("link", { name: new RegExp(`^\\s*${name}\\s*$`, "i") }).first();
      if (!(await link.isVisible().catch(() => false))) { broken.push(`${name}: link not found`); continue; }
      await link.click();
      await page.waitForLoadState("domcontentloaded");
      if (/\/login|\/$/.test(new URL(page.url()).pathname) && name !== "Dashboard") broken.push(`${name} → ${page.url()}`);
    }
    expect(broken, broken.join("\n")).toEqual([]);
  });

  test("new member dashboard does not invent approvals or fake IDs (frontend M5)", async ({ page }) => {
    await loginViaUi(page);
    await page.goto("/member");
    await page.waitForLoadState("networkidle").catch(() => {});
    await expect(page.getByText(/BK-1042|BK-1045|Ninoy Aquino/)).toHaveCount(0);
  });

  test("booking history does not show placeholder bookings (frontend L1)", async ({ page }) => {
    await loginViaUi(page);
    await page.goto("/member/history");
    await page.waitForLoadState("networkidle").catch(() => {});
    // Only booking rows count; the empty-state hint ("Completed, rejected, and cancelled ...") is not a booking.
    const rows = await page.locator("article.member-app-row").filter({ hasText: /completed/i }).count();
    expect(rows, "fresh QA member should have no completed bookings").toBe(0);
  });
});

test.describe("Browse & book", () => {
  async function openFirstUnit(page) {
    await page.goto("/member/book");
    const card = page.locator("a.member-product-card").first();
    await expect(card).toBeVisible();
    await card.click();
    await page.getByRole("button", { name: /book now/i }).click();
    await expect(page.locator("#booking-start")).toBeVisible();
  }

  test("rental over 30 days disables Confirm Booking (BUG-017)", async ({ page }) => {
    await loginViaUi(page);
    await openFirstUnit(page);
    await page.locator("#booking-start").fill(isoDay(5));
    await page.locator("#booking-end").fill(isoDay(60));
    await expect(page.locator(".mb-book-btn-submit").first()).toBeDisabled();
  });

  test("hectares field accepts typing 0.5 (frontend M3)", async ({ page }) => {
    await loginViaUi(page);
    await openFirstUnit(page);
    const ha = page.locator("#booking-hectares");
    await ha.fill("");
    await ha.pressSequentially("0.5");
    await expect(ha).toHaveValue("0.5");
  });

  test("quoted price matches the unit's member rate (frontend H3)", async ({ page, request }) => {
    await loginViaUi(page);
    const units = await (await request.get("http://localhost:3000/api/machinery-units")).json();
    const unit = (units.data || []).find((u) => Number(u.memberRate) > 0 && Number(u.memberRate) !== Number(u.ratePerHectare));
    test.skip(!unit, "no unit with a distinct member rate");
    await page.goto(`/member/book/${unit.unitId}`);
    const rate = Number(unit.memberRate).toLocaleString("en-US");
    await expect(page.getByText(new RegExp(`₱\\s?${rate.replace(/,/g, ",?")}`)).first()).toBeVisible();
  });

  test("member books with Cash, sees it in My Bookings, and cancels it", async ({ page, diagnostics }) => {
    await loginViaUi(page);
    await openFirstUnit(page);
    await page.locator("#booking-start").fill(isoDay(140));
    await page.locator("#booking-end").fill(isoDay(140));
    const loc = page.getByPlaceholder(/barangay, purok/i).first();
    if (await loc.isVisible().catch(() => false)) await loc.fill("QA automated test farm, Diclum");
    const submit = page.locator(".mb-book-btn-submit").first();
    await expect(submit).toBeEnabled();
    await submit.click();
    await page.waitForURL(/\/applications/, { timeout: 20_000 });
    await expect(page.getByText(/pending/i).first()).toBeVisible();
    await page.getByRole("button", { name: /view details/i }).first().click();
    await page.getByRole("button", { name: /cancel booking/i }).first().click();
    const confirm = page.getByRole("button", { name: /confirm cancellation|yes|cancel booking/i }).last();
    if (await confirm.isVisible().catch(() => false)) await confirm.click();
    await expect(page.getByText(/cancelled/i).first()).toBeVisible({ timeout: 15_000 });
    expect(diagnostics.apiFailures).toEqual([]);
  });
});

test.describe("Settings & notifications", () => {
  test("invalid phone is rejected in Settings (BUG-010/018)", async ({ page }) => {
    await loginViaUi(page);
    await page.goto("/member/settings");
    const phone = page.locator("input[type=tel]").first();
    await phone.fill("");
    await phone.pressSequentially("12345");
    await page.getByRole("button", { name: /save personal information/i }).click();
    await expect(page.getByText(/valid phone number/i).first()).toBeVisible();
  });

  test("valid profile save shows success", async ({ page }) => {
    await loginViaUi(page);
    await page.goto("/member/settings");
    const phone = page.locator("input[type=tel]").first();
    await phone.fill(memberCreds().phone);
    await page.getByRole("button", { name: /save personal information/i }).click();
    await expect(page.getByText(/saved successfully/i).first()).toBeVisible();
  });

  test("notifications page loads and mark-all-read clears the bell badge (frontend M6)", async ({ page }) => {
    await loginViaUi(page);
    await page.goto("/member/notifications");
    const markAll = page.getByRole("button", { name: /mark all as read/i });
    if (await markAll.isVisible().catch(() => false)) await markAll.click();
    await page.reload();
    await page.waitForLoadState("networkidle").catch(() => {});
    const badge = page.locator(".wz-notif-badge, .notification-badge, [class*=notif][class*=badge]").first();
    await expect(badge).toBeHidden();
  });

  test("logout from Settings returns to login and protects pages", async ({ page }) => {
    await loginViaUi(page);
    await page.goto("/member/settings");
    await page.getByRole("button", { name: /^log out$/i }).first().click();
    await page.getByRole("button", { name: /yes, log out/i }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto("/member");
    await expect(page).toHaveURL(/\/login/);
  });

  test("logout in one tab ends the session in another tab (frontend H2)", async ({ page, context }) => {
    await loginViaUi(page, { remember: true });
    const second = await context.newPage();
    await second.goto("/member/settings");
    await expect(second).toHaveURL(/\/member\/settings/);
    await page.goto("/member/settings");
    await page.getByRole("button", { name: /^log out$/i }).first().click();
    await page.getByRole("button", { name: /yes, log out/i }).click();
    await expect(second).toHaveURL(/\/login/, { timeout: 10_000 });
  });
});

test.describe("Mobile @mobile", () => {
  test("member dashboard has no horizontal overflow and shows bottom nav @mobile", async ({ page }) => {
    await loginViaUi(page);
    for (const path of ["/member", "/member/book", "/applications", "/member/settings"]) {
      await page.goto(path);
      await page.waitForLoadState("networkidle").catch(() => {});
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${path} overflows by ${overflow}px`).toBeLessThanOrEqual(1);
    }
  });
});
