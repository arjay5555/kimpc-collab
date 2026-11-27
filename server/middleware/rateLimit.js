/**
 * Rate limiting middleware (M2).
 * Limits are configurable via environment variables so the QA test suite
 * can raise them without code changes.
 */
const { rateLimit } = require("express-rate-limit");

function limiter(windowMs, max, message) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (req, res) => res.status(429).json({ error: message }),
    skip: () => process.env.RATE_LIMIT_DISABLED === "true",
  });
}

const n = (envKey, fallback) => Math.max(1, Number(process.env[envKey]) || fallback);

module.exports = {
  loginLimiter: limiter(
    60 * 1000,
    n("RATE_LIMIT_MAX_LOGIN", 10),
    "Too many sign-in attempts. Please wait a minute and try again."
  ),
  registerLimiter: limiter(
    10 * 60 * 1000,
    n("RATE_LIMIT_MAX_REGISTER", 5),
    "Too many registration attempts. Please try again in 10 minutes."
  ),
  forgotPasswordLimiter: limiter(
    15 * 60 * 1000,
    n("RATE_LIMIT_MAX_FORGOT", 5),
    "Too many password reset requests. Please try again in 15 minutes."
  ),
  socialAuthLimiter: limiter(
    60 * 1000,
    n("RATE_LIMIT_MAX_SOCIAL", 10),
    "Too many sign-in attempts. Please wait a minute and try again."
  ),
};
