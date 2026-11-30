/**
 * Central JWT helpers. The secret itself comes from ./jwtSecret (the single source of truth,
 * which refuses to start without a strong JWT_SECRET), so tokens can never be forged with a
 * public fallback key.
 */
const jwt = require("jsonwebtoken");
const JWT_SECRET = require("./jwtSecret");

function signToken(payload, options) {
  return jwt.sign(payload, JWT_SECRET, options);
}

function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

module.exports = { JWT_SECRET, signToken, verifyToken };
