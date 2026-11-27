// Shared settings for the API + E2E suites.
export const API = process.env.QA_API_URL || "http://localhost:3000/api";
export const WEB = process.env.QA_WEB_URL || "http://localhost:5173";
// Accepted by the backend only when it runs with RECAPTCHA_ALLOW_TEST_TOKENS=true.
export const RECAPTCHA_TEST_TOKEN = "bypass";
// Every account/record the suite creates uses this prefix so teardown can find it.
export const QA_PREFIX = "qa-auto-";
export const QA_EMAIL_DOMAIN = "kimpc.test";
export const SEEDED_MEMBER = { email: "member@kimpc.test", password: "Member123!" };
export const SEEDED_MANAGER = { email: "manager@kimpc.test", password: "Manager123!" };
export const RUN_ID = process.env.QA_RUN_ID || `${Date.now().toString(36)}`;
export function qaEmail(tag) {
  return `${QA_PREFIX}${tag}-${RUN_ID}@${QA_EMAIL_DOMAIN}`;
}
