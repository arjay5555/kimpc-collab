// Minimal HTTP helpers for the API integration suite (Node 22 global fetch).
import { API, RECAPTCHA_TEST_TOKEN, qaEmail } from "./config.mjs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
export const db = require("./cleanup.cjs");

export async function call(method, path, { token, body, headers = {} } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = { _raw: text.slice(0, 300) }; }
  return { status: res.status, data, headers: res.headers };
}

export const get = (p, o) => call("GET", p, o);
export const post = (p, body, o = {}) => call("POST", p, { ...o, body });
export const patch = (p, body, o = {}) => call("PATCH", p, { ...o, body });
export const put = (p, body, o = {}) => call("PUT", p, { ...o, body });
export const del = (p, o) => call("DELETE", p, o);

export async function login(email, password, recaptchaToken = RECAPTCHA_TEST_TOKEN) {
  return post("/login", { email, password, recaptchaToken });
}

export async function loginToken(email, password) {
  const res = await login(email, password);
  if (res.status !== 200 || !res.data?.token) {
    throw new Error(`login failed for ${email}: ${res.status} ${JSON.stringify(res.data).slice(0, 200)}`);
  }
  return res.data.token;
}

export const QA_PASSWORD = "QaAuto#2026pass";

/** Profile fields the registration endpoint requires (username, names, PH mobile, address, terms). */
export function qaRegFields(email) {
  return {
    firstName: "Qa",
    lastName: "Autotester",
    username: String(email).split("@")[0].toLowerCase().replace(/[^a-z0-9._-]/g, "-").slice(0, 30),
    phone: `0917${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`,
    address: "QA Test Farm, Kalilangan, Bukidnon",
    acceptTerms: true,
  };
}

/** Registers a fresh QA member, marks it verified in the DB, and returns { email, token, account }. */
export async function createQaMember(tag) {
  const email = qaEmail(tag);
  // Bookings require a mobile number on the account; registration requires one too.
  const fields = qaRegFields(email);
  const { phone } = fields;
  const reg = await post("/register", {
    ...fields,
    fullName: `QA Auto ${tag}`,
    email,
    password: QA_PASSWORD,
    confirmPassword: QA_PASSWORD,
    agreeTerms: true,
    termsAccepted: true,
    recaptchaToken: RECAPTCHA_TEST_TOKEN,
  });
  if (reg.status !== 201 && reg.status !== 200) {
    throw new Error(`register failed for ${email}: ${reg.status} ${JSON.stringify(reg.data).slice(0, 300)}`);
  }
  await db.verifyQaAccount(email);
  const token = await loginToken(email, QA_PASSWORD);
  const prof = await patch("/member/profile", { phone }, { token });
  if (prof.status !== 200) throw new Error(`could not set phone for ${email}: ${prof.status} ${JSON.stringify(prof.data).slice(0, 200)}`);
  return { email, token, phone, registration: reg.data };
}

export function isoDay(offsetDays) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}
