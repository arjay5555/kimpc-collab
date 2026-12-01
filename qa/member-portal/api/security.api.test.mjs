// Security regression tests from the Phase 1 backend audit.
// Every write targets ONLY qa-auto-* accounts created by this file. Destructive probes
// against shared data (DELETE /audit-logs, calendar disconnect, password-reset emails to
// real users) are deliberately NOT executed; they are covered by static review.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { get, post, patch, call, createQaMember, loginToken, db, QA_PASSWORD } from "../lib/http.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const uploadsDir = path.resolve(here, "../../../server/uploads");
let victim; // QA member used as the target of escalation/takeover probes
let attacker; // second QA member
const createdUploads = [];

before(async () => {
  victim = await createQaMember("victim");
  attacker = await createQaMember("attacker");
});

after(async () => {
  for (const f of createdUploads) {
    try { fs.unlinkSync(f); } catch { /* already gone */ }
  }
  const counts = await db.cleanup();
  console.log("[qa cleanup]", JSON.stringify(counts));
  await db.close();
});

const shape = (r) => `${r.status} ${JSON.stringify(r.data).slice(0, 160)}`;

describe("C1 account/admin API authentication", () => {
  test("anonymous GET /accounts must not list accounts", async () => {
    const r = await get("/accounts");
    assert.ok([401, 403].includes(r.status), `anonymous got ${r.status} (${Array.isArray(r.data) ? r.data.length + " accounts" : "?"})`);
  });
  test("member GET /accounts must be forbidden", async () => {
    const r = await get("/accounts", { token: attacker.token });
    assert.ok([401, 403].includes(r.status), `member got ${r.status}`);
  });
  test("anonymous GET /accounts/:email must not return the account", async () => {
    const r = await get(`/accounts/${encodeURIComponent(victim.email)}`);
    assert.ok([401, 403].includes(r.status), `got ${r.status}`);
  });
  test("member cannot promote itself to admin via PATCH /accounts/:email", async () => {
    const r = await patch(`/accounts/${encodeURIComponent(attacker.email)}`, { role: "admin" }, { token: attacker.token });
    const acc = await db.getAccount(attacker.email);
    assert.equal(acc.role, "member", `role became ${acc.role} (PATCH ${r.status})`);
  });
  test("anonymous cannot set another account's password via oneTimePassword", async () => {
    await post("/forgot-password", { email: victim.email });
    const r = await patch(`/accounts/${encodeURIComponent(victim.email)}`, { oneTimePassword: "QaHacked#123" });
    const hijack = await post("/login", { email: victim.email, password: "QaHacked#123", recaptchaToken: "bypass" });
    assert.notEqual(hijack.status, 200, `account takeover succeeded (PATCH ${r.status})`);
  });
  test("anonymous cannot change another account's email via profile-update/confirm", async () => {
    const newEmail = victim.email.replace("victim", "victimtaken");
    const r1 = await post(`/accounts/${encodeURIComponent(victim.email)}/profile-update`, { fullName: "QA Auto victim", email: newEmail });
    const r2 = await post(`/accounts/${encodeURIComponent(victim.email)}/profile-confirm`, {});
    const moved = await db.getAccount(newEmail);
    if (moved) victim.email = newEmail; // keep cleanup accurate (still qa-auto-*)
    assert.ok(!moved, `email changed without auth (update ${r1.status}, confirm ${r2.status})`);
  });
  test("anonymous cannot create an admin account via POST /accounts", async () => {
    const email = victim.email.replace("victim", "rogueadmin");
    const r = await post("/accounts", { fullName: "QA Auto Rogue", email, role: "admin", password: QA_PASSWORD });
    const acc = await db.getAccount(email);
    assert.ok(!acc || acc.role !== "admin", `admin account created anonymously (${r.status})`);
  });
  test("anonymous cannot suspend an account", async () => {
    const r = await patch(`/accounts/${encodeURIComponent(attacker.email)}/suspend`, { suspend: true, isSuspended: true, reason: "qa" });
    const acc = await db.getAccount(attacker.email);
    assert.ok(!acc.isSuspended, `suspended anonymously (${r.status})`);
  });
  test("anonymous GET /audit-logs must be forbidden", async () => {
    const r = await get("/audit-logs");
    assert.ok([401, 403].includes(r.status), `got ${r.status}`);
  });
  test("anonymous GET /cooperative-id/next must be forbidden", async () => {
    const r = await get("/cooperative-id/next");
    assert.ok([401, 403, 404].includes(r.status), `got ${r.status}`);
  });
});

describe("C2 social login identity", () => {
  test("Google login with only a body email (no verified ID token) is rejected", async () => {
    const r = await post("/auth/google", { email: victim.email });
    assert.ok(!r.data?.token, `token issued for ${victim.email}: ${shape(r)}`);
  });
  test("Google login with an unsigned forged credential is rejected", async () => {
    const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const credential = `${b64({ alg: "none" })}.${b64({ email: victim.email, email_verified: true, aud: "x" })}.`;
    const r = await post("/auth/google", { credential });
    assert.ok(!r.data?.token, `token issued for forged credential: ${shape(r)}`);
  });
  test("Facebook login with only a body email is rejected", async () => {
    const r = await post("/auth/facebook", { email: victim.email });
    assert.ok(!r.data?.token, `token issued: ${shape(r)}`);
  });
});

describe("M1 session handling", () => {
  test("token in ?token= query string is not accepted for API calls", async () => {
    const r = await get(`/auth/me?token=${encodeURIComponent(attacker.token)}`);
    assert.equal(r.status, 401, `query-string token accepted (${r.status})`);
  });
  test("/auth/me does not expose sensitive account fields", async () => {
    const r = await get("/auth/me", { token: attacker.token });
    const json = JSON.stringify(r.data);
    for (const k of ["passwordHash", "resetPasswordToken", "accessToken", "refreshToken", "failedLoginAttempts", "tokenVersion"]) {
      assert.ok(!json.includes(`"${k}"`), `/auth/me exposes ${k}`);
    }
  });
});

describe("M2 login hardening", () => {
  test("lockout message does not reveal the email for a Cooperative ID", async () => {
    const acc = await db.getAccount(attacker.email);
    let last;
    for (let i = 0; i < 6; i++) last = await post("/login", { email: acc.cooperativeId, password: "Wrong#pass1", recaptchaToken: "bypass" });
    assert.equal(last.status, 429, `expected the locked-account response, got ${shape(last)}`);
    const text = JSON.stringify(last.data);
    assert.ok(!text.includes(attacker.email), `response leaks email: ${shape(last)}`);
    assert.ok(!/[^\s"@]+@[^\s"@]+\.[a-z]{2,}/i.test(text), `response contains an email address: ${shape(last)}`);
  });
  test("parallel wrong-password attempts are all counted toward lockout", async () => {
    // Below the limit every parallel failure must be counted exactly (no lost updates).
    const few = await createQaMember("lockcount");
    await Promise.all(Array.from({ length: 4 }, () => post("/login", { email: few.email, password: "Wrong#pass1", recaptchaToken: "bypass" })));
    const fewAcc = await db.getAccount(few.email);
    assert.equal(fewAcc.failedLoginAttempts || 0, 4, `only ${fewAcc.failedLoginAttempts} of 4 parallel failures recorded`);
    // Past the limit the account must end up locked.
    const t = await createQaMember("lockrace");
    await Promise.all(Array.from({ length: 12 }, () => post("/login", { email: t.email, password: "Wrong#pass1", recaptchaToken: "bypass" })));
    const acc = await db.getAccount(t.email);
    assert.ok(acc.lockoutUntil && new Date(acc.lockoutUntil) > new Date(), `not locked after 12 parallel failures (attempts=${acc.failedLoginAttempts})`);
  });
  test("login endpoint is rate limited per client", async () => {
    const rs = await Promise.all(Array.from({ length: 40 }, (_, i) => post("/login", { email: `qa-auto-ratelimit-${i}@kimpc.test`, password: "x", recaptchaToken: "bypass" })));
    assert.ok(rs.some((r) => r.status === 429), `40 rapid login attempts, statuses: ${[...new Set(rs.map((r) => r.status))]}`);
  });
});

describe("H3 upload validation", () => {
  test("uploading a non-image data URL is rejected", async () => {
    const html = Buffer.from("<script>/* qa-auto xss probe */</script>").toString("base64");
    const r = await post("/upload/image", { image: `data:image/html;base64,${html}`, folder: "qa-auto" }, { token: attacker.token });
    const url = r.data?.imageUrl || r.data?.url || "";
    if (url.startsWith("/uploads/")) createdUploads.push(path.join(uploadsDir, path.basename(url)));
    assert.ok(r.status === 400 || !/\.html?($|\?)/i.test(url), `non-image stored as ${url}`);
  });
});

describe("Unauthenticated data exposure", () => {
  test("anonymous GET /drivers must not expose driver PII", async () => {
    const r = await get("/drivers");
    assert.ok([401, 403].includes(r.status), `got ${r.status}`);
  });
  test("anonymous GET /machinery-availability must not expose member names", async () => {
    const r = await get("/machinery-availability");
    assert.ok(!JSON.stringify(r.data || "").includes("memberName"), `exposes memberName (${r.status})`);
  });
  test("anonymous POST /geo/route (paid API) is not allowed", async () => {
    const r = await post("/geo/route", { lat: 8.0, lng: 124.9 });
    assert.ok([401, 403].includes(r.status), `got ${r.status}`);
  });
});

describe("Input robustness (no 500s)", () => {
  test("PATCH /member/preferences with notifications:null", async () => {
    for (const notifications of [null, "", "yes", [], 5]) {
      const r = await patch("/member/preferences", { notifications }, { token: attacker.token });
      assert.equal(r.status, 400, `notifications=${JSON.stringify(notifications)} → ${shape(r)}`);
    }
    const ok = await patch("/member/preferences", { notifications: { email: false } }, { token: attacker.token });
    assert.equal(ok.status, 200, `valid notifications object → ${shape(ok)}`);
    assert.equal((await db.getAccount(attacker.email)).memberSettings?.notifications?.email, false);
  });
  test("GET /machinery-units with repeated search param", async () => {
    const r = await get("/machinery-units?search=a&search=b", { token: attacker.token });
    assert.ok(r.status < 500, shape(r));
  });
  test("GET /machinery-units with catastrophic regex", async () => {
    const t0 = Date.now();
    const r = await get(`/machinery-units?search=${encodeURIComponent("(a+)+$[")}`, { token: attacker.token });
    assert.ok(r.status < 500 && Date.now() - t0 < 5000, shape(r));
  });
  test("GET /geocode with repeated query param", async () => {
    const r = await get("/geocode?query=a&query=b");
    assert.ok(r.status < 500, shape(r));
  });
  test("500 responses do not echo internal error messages", async () => {
    const r = await call("PATCH", "/member/preferences", { token: attacker.token, body: { notifications: null } });
    if (r.status >= 500) assert.ok(!/TypeError|Cannot read|undefined/.test(JSON.stringify(r.data)), shape(r));
  });
});

describe("M3 member profile", () => {
  test("member can clear an optional profile field", async () => {
    const set = await patch("/member/profile", { address: "Purok 1 Diclum", city: "Kalilangan" }, { token: victim.token });
    assert.equal(set.status, 200, `setting address → ${shape(set)}`);
    assert.equal((await db.getAccount(victim.email)).address, "Purok 1 Diclum");
    const cleared = await patch("/member/profile", { address: "", city: null }, { token: victim.token });
    assert.equal(cleared.status, 200, `clearing → ${shape(cleared)}`);
    const acc = await db.getAccount(victim.email);
    assert.equal(acc.address || "", "", `address not cleared: ${acc.address}`);
    assert.equal(acc.city || "", "", `city not cleared with null: ${acc.city}`);
  });
  test("profile PATCH response includes unchanged fields", async () => {
    await patch("/member/profile", { phone: "09171234567", address: "Purok 2 Poblacion" }, { token: victim.token });
    const r = await patch("/member/profile", { fullName: "QA Auto victim renamed" }, { token: victim.token });
    assert.equal(r.status, 200, shape(r));
    const body = r.data?.user || r.data?.account || r.data || {};
    assert.equal(body.fullName, "QA Auto victim renamed");
    assert.equal(body.phone, "09171234567", `response omitted phone: ${shape(r)}`);
    assert.equal(body.address, "Purok 2 Poblacion", `response omitted address: ${shape(r)}`);
    for (const k of ["email", "avatar", "address2", "city", "region", "postalCode", "country"]) {
      assert.ok(k in body, `response is missing "${k}": ${shape(r)}`);
    }
  });
  test("avatar must be an image upload or https URL", async () => {
    for (const bad of ["javascript:alert(1)", " JavaScript:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:msgbox(1)", "//evil.example/x.png"]) {
      const r = await patch("/member/profile", { avatar: bad }, { token: victim.token });
      assert.equal(r.status, 400, `avatar ${JSON.stringify(bad)} → ${r.status}`);
      const acc = await db.getAccount(victim.email);
      assert.ok(!/^\s*(javascript|vbscript|data:text)/i.test(String(acc.avatar || "")), `stored avatar ${acc.avatar}`);
    }
    const ok = await patch("/member/profile", { avatar: "https://example.com/me.png" }, { token: victim.token });
    assert.equal(ok.status, 200, `https avatar → ${ok.status}`);
    assert.equal((await db.getAccount(victim.email)).avatar, "https://example.com/me.png");
    // A stored local-upload path echoed back unchanged on a normal profile save must still work.
    await db.setQaAvatar(victim.email, "/uploads/avatars-123.png");
    const echoed = await patch("/member/profile", { avatar: "/uploads/avatars-123.png" }, { token: victim.token });
    assert.equal(echoed.status, 200, `unchanged /uploads avatar → ${echoed.status}`);
    const cleared = await patch("/member/profile", { avatar: "" }, { token: victim.token });
    assert.equal(cleared.status, 200, `clearing avatar → ${cleared.status}`);
  });
});

void loginToken;
