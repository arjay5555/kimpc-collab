const express = require("express");
const mongoose = require("mongoose");
const Expense = require("../models/Expense");
const Driver = require("../models/Driver");
const { getPaymentSettings } = require("../services/paymentSettings");
const { logAudit } = require("../services/auditLogger");
const media = require("../services/cloudinaryService");

const router = express.Router();
const summary = "-image";
const validId = (id) => typeof id === "string" && /^EXP-[a-z0-9-]{1,80}$/i.test(id);
const audit = (req, action, id) => logAudit({ req, action, module: "Financials", affectedRecord: id });

router.get("/expenses", async (req, res) => {
  const full = req.query.details === "true" &&
    (!req.auth?.coverPermissions || Boolean(req.auth.coverPermissions.expenses));
  const query = Expense.find(full ? {} : { voidedAt: null }).sort({ date: -1, createdAt: -1 });
  res.json(await (full ? query : query.select(summary)).lean());
});

router.get("/expenses/:id/receipt", async (req, res) => {
  if (req.auth?.coverPermissions && !req.auth.coverPermissions.expenses) return res.sendStatus(403);
  const expense = await Expense.findOne({ id: req.params.id }).select("image").lean();
  if (!expense?.image) return res.sendStatus(404);
  const url = await media.restrictedImageUrl(expense.image);
  if (!url && !/^data:image\//.test(expense.image)) return res.sendStatus(404);
  res.json({ url: url || expense.image });
});

router.put("/expenses/:id", async (req, res) => {
  const { id } = req.params;
  const { title, category, categoryColor, amount, date, unitId = "", driverId = "", image = "", importing } = req.body || {};
  const short = (value, limit) => typeof value === "string" && value.length <= limit;
  if (!validId(id) || !short(title, 200) || !title.trim() || !short(category, 100) ||
      !Number.isFinite(amount) || amount <= 0 || amount > 1e9 ||
      !short(date, 10) || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date ||
      !short(unitId, 100) || !short(driverId, 100) ||
      !short(image, 5_000_000) || (image && !/^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/.test(image))) {
    return res.status(400).json({ error: "Enter valid expense details and use a PNG, JPEG, WebP or GIF receipt." });
  }
  const existing = await Expense.findOne({ id });
  if (existing && importing === true) return res.json(existing);
  if (existing?.voidedAt) return res.status(409).json({ error: "This expense has been voided." });
  if (existing && req.body.revision !== existing.updatedAt.toISOString()) {
    return res.status(409).json({ error: "This expense changed. Reload and try again." });
  }
  const settings = await getPaymentSettings();
  if (importing !== true && existing?.category !== category &&
      !settings.expenseCategories.some((entry) => entry.enabled && entry.name === category)) {
    return res.status(400).json({ error: "Select an enabled expense category." });
  }
  let driver = "";
  if (category.toLowerCase() === "driver pay") {
    const record = mongoose.isValidObjectId(driverId) ? await Driver.findById(driverId).select("name").lean() : null;
    driver = record?.name || (existing?.driverId === driverId ? existing?.driver : "") ||
      (importing === true && short(req.body.driver, 200) ? req.body.driver : "");
    if (!driver && importing !== true) return res.status(400).json({ error: "Select a driver." });
  }
  let receipt = existing?.image || "";
  if (image && image !== receipt) {
    try {
      receipt = await media.uploadRestrictedImage(image, "kimpc/expense-receipts");
    } catch {
      return res.status(503).json({ error: "Could not store the receipt securely. Check Cloudinary and retry." });
    }
  }
  const values = { title: title.trim(), category, amount, date, unitId, driverId, driver, image: receipt,
    categoryColor: /^#[0-9a-f]{6}$/i.test(categoryColor) ? categoryColor : "#64748b" };
  if (existing) {
    const saved = await Expense.findOneAndUpdate(
      { id, voidedAt: null, updatedAt: existing.updatedAt }, { $set: values }, { returnDocument: "after" }
    );
    if (!saved) return res.status(409).json({ error: "This expense changed. Reload and try again." });
    await audit(req, "EXPENSE_UPDATED", id);
    return res.json(saved);
  }
  if (importing === true && Number.isFinite(Date.parse(req.body.voidedAt))) {
    values.voidedAt = new Date(req.body.voidedAt);
    values.voidReason = String(req.body.voidReason || "").slice(0, 300);
    values.voidedBy = req.user.email;
  }
  try {
    const saved = await Expense.create({ id, ...values });
    await audit(req, importing === true ? "EXPENSE_IMPORTED" : "EXPENSE_CREATED", id);
    return res.status(201).json(saved);
  } catch (error) {
    if (error.code !== 11000) throw error;
    if (importing === true) return res.json(await Expense.findOne({ id }));
    return res.status(409).json({ error: "This expense already exists." });
  }
});

router.post("/expenses/:id/voids", async (req, res) => {
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (!reason || reason.length > 300) return res.status(400).json({ error: "Enter a void reason up to 300 characters." });
  const saved = await Expense.findOneAndUpdate(
    { id: req.params.id, voidedAt: null },
    { $set: { voidedAt: new Date(), voidReason: reason, voidedBy: req.user.email } },
    { returnDocument: "after" }
  );
  if (!saved) return res.status(409).json({ error: "This expense is no longer active." });
  await audit(req, "EXPENSE_VOIDED", saved.id);
  res.json(saved);
});

module.exports = router;
