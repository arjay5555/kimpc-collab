const { createHash } = require("crypto");
const SystemSetting = require("../models/SystemSetting");

function fingerprint(path, body) {
  let values;
  if (/^\/admin\/settings\/(google-login|recaptcha|weather|ors|ocr-space|onesignal|cloudinary|email-reset|google-calendar)$/.test(path) &&
      typeof body?.enabled === "boolean") values = [body.enabled];
  if (/^\/admin\/integrations\/[a-zA-Z-]+\/(activate|use-default)$/.test(path) && Number.isInteger(body?.expectedVersion)) {
    if (path.endsWith("/use-default")) values = [body.expectedVersion];
    else if (typeof body.testId === "string") values = [body.expectedVersion, body.testId];
  }
  return values && createHash("sha256").update(JSON.stringify([path, values])).digest("hex");
}

async function requireIntegrationApproval(req, res, next) {
  const action = fingerprint(req.path, req.body);
  const id = req.body?.approvalId;
  if (!action || typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) {
    return res.status(403).json({ error: "PIN and developer approval are required. Use the Integrations page." });
  }
  const consumed = await SystemSetting.updateOne({
    key: "dev_auth_req:" + id, "value.adminEmail": req.admin.email,
    "value.expiresAt": { $gt: Date.now() }, "value.status": "APPROVED",
    "value.action": action, "value.tokenVersion": req.admin.tokenVersion || 0,
    "value.consumedAt": { $exists: false },
  }, { $set: { "value.consumedAt": Date.now() } });
  if (!consumed.modifiedCount) return res.status(403).json({ error: "Approval is invalid, expired, or already used." });
  return next();
}

function integrationApprovalServerUrl(env = process.env) {
  const publicUrl = env.SERVER_PUBLIC_URL?.trim();
  if (publicUrl) return publicUrl.replace(/\/+$/, "");

  const backendPort = env.PORT || 3000;
  const appUrl = new URL(env.APP_BASE_URL?.trim() || `http://localhost:${backendPort}`);
  if (["localhost", "127.0.0.1", "[::1]"].includes(appUrl.hostname)) {
    appUrl.port = backendPort;
  }
  return appUrl.origin;
}

module.exports = { fingerprint, requireIntegrationApproval, integrationApprovalServerUrl };
