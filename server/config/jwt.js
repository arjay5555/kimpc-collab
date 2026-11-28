/**
 * Central JWT configuration (M7). Every module must sign/verify through this file.
 * The server refuses to start without JWT_SECRET so tokens can never be forged with
 * a public fallback key.
 */
const jwt = require("jsonwebtoken");

const JWT_SECRET = String(process.env.JWT_SECRET || "").trim();
if (!JWT_SECRET || JWT_SECRET.length < 16) {
  throw new Error("[Security] JWT_SECRET is missing or too short. Set a strong JWT_SECRET in server/.env.");
}

function signToken(payload, options) {
  return jwt.sign(payload, JWT_SECRET, options);
}

function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

module.exports = { JWT_SECRET, signToken, verifyToken };
