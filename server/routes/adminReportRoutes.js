const express = require("express");
const PDFDocument = require("pdfkit");
const Expense = require("../models/Expense");
const { requireAdmin, fail } = require("./routeHelpers");
const { Account, Application, MachineryUnit, MachineryMaintenance, MachineryUsage } = require("../models");
const { listCashMovements } = require("../utils/paymentSummary");
const { drawReportLetterhead, drawReportFooter, getPHTNowString } = require("../services/reportService");
const { readUploadedLogo } = require("../services/publicPortalSettings");

const router = express.Router();
const manilaDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", dateStyle: "short" });

router.post("/admin/reports/pdf-exports", requireAdmin, async (req, res) => {
  const { title, scope, headers, rows, totals = [], currencyFrom, paperSize } = req.body || {};
  const text = (value, limit) => typeof value === "string" && value.length <= limit;
  const cell = (value) => value == null || text(value, 1000) || Number.isFinite(value);
  if (!text(title, 100) || !Array.isArray(scope) || scope.length > 6 || !scope.every((line) => text(line, 350)) ||
      !Array.isArray(headers) || headers.length < 1 || headers.length > 14 || !headers.every((label) => text(label, 80)) ||
      !Array.isArray(rows) || rows.length > 15000 || !rows.every((row) => Array.isArray(row) && row.length === headers.length && row.every(cell)) ||
      !Array.isArray(totals) || totals.length > 20 || !totals.every((row) => Array.isArray(row) && row.length === 2 && text(row[0], 100) && Number.isFinite(row[1])) ||
      (currencyFrom !== undefined && (!Number.isInteger(currencyFrom) || currencyFrom < 0 || currencyFrom >= headers.length))) {
    return fail(res, 400, "The report is too large or invalid. Try a shorter date range.");
  }
  const logo = await readUploadedLogo().catch(() => null);
  const generatedAt = getPHTNowString();
  const generatedBy = req.admin.fullName || req.admin.email || "Administrator";
  const pdf = new PDFDocument({ size: ["LETTER", "A4", "LEGAL"].includes(paperSize) ? paperSize : "A4", layout: "landscape", margin: 40, bufferPages: true });
  res.type("pdf").set("Cache-Control", "no-store");
  pdf.pipe(res);
  const width = pdf.page.width - 80;
  const bottom = pdf.page.height - 55;
  const amount = new Intl.NumberFormat("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  let y;
  const heading = () => { y = drawReportLetterhead(pdf, title.replace(/^KIMPC\s+/i, ""), scope, logo?.buffer); };

  const table = (labels, values, moneyStart) => {
    const columnWidth = width / labels.length;
    const options = (index) => ({ width: columnWidth - 12, align: index >= moneyStart ? "right" : "left" });
    const measure = (cells) => Math.max(...cells.map((value, index) => pdf.heightOfString(value, options(index)))) + 12;
    const header = () => {
      pdf.font("Helvetica-Bold").fontSize(8);
      const height = measure(labels);
      pdf.rect(40, y, width, height).fill("#1e293b");
      labels.forEach((label, index) => pdf.fillColor("#ffffff").text(label, 46 + index * columnWidth, y + 6, options(index)));
      y += height;
    };
    if (y > bottom - 65) { pdf.addPage(); heading(); }
    header();
    values.forEach((row, rowIndex) => {
      const cells = row.map((value, index) => typeof value === "number" && index >= moneyStart ? amount.format(value) : String(value ?? ""));
      pdf.font("Helvetica").fontSize(8);
      const measuredHeight = measure(cells);
      let height = Math.min(measuredHeight, bottom - 240);
      if (y + height > bottom) {
        pdf.addPage(); heading(); header();
        pdf.font("Helvetica").fontSize(8);
        height = Math.min(measuredHeight, bottom - y);
      }
      pdf.rect(40, y, width, height).fillAndStroke(rowIndex % 2 === 0 ? "#ffffff" : "#f8fafc", "#e2e8f0");
      cells.forEach((value, index) => pdf.fillColor("#334155").text(value, 46 + index * columnWidth, y + 6,
        { ...options(index), height: height - 12, ellipsis: true }));
      y += height;
    });
    y += 16;
  };
  heading();
  if (totals.length) table(["Summary", "Amount (PHP)"], totals, 1);
  if (rows.length) table(headers, rows, currencyFrom ?? Infinity);
  else pdf.fontSize(10).fillColor("#475569").text("No matching records.", 40, y);
  drawReportFooter(pdf, generatedAt, generatedBy);
  pdf.end();
});

function reportDate(value) {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)) return value.slice(0, 10);
  if (!value) return "";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? manilaDate.format(date) : "";
}

router.get("/admin/reports/accounts", requireAdmin, async (req, res) => {
  const status = req.query.status || "all";
  if (!["all", "active", "inactive", "declined", "pending"].includes(status)) return fail(res, 400, "Invalid account status.");
  const accounts = await Account.find().select("fullName cooperativeId username email role verificationStatus emailVerified isSuspended isArchived").sort({ fullName: 1 }).lean();
  const rows = accounts.map(({ fullName, cooperativeId, username, email, role, verificationStatus, emailVerified, isSuspended, isArchived }) => ({
    fullName, cooperativeId, username, email, role,
    status: verificationStatus === "declined" ? "declined" :
      isSuspended || isArchived ? "inactive" : verificationStatus === "pending" || !emailVerified ? "pending" : "active",
  }));
  res.json(rows.filter((row) => status === "all" || row.status === status));
});

router.get("/admin/reports/operations", requireAdmin, async (req, res) => {
  const { start, end } = req.query;
  const validDate = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  if (!validDate(start) || !validDate(end) || start > end) return fail(res, 400, "Choose a valid date range.");
  const inPeriod = (date) => date >= start && date <= end;
  const [units, bookings, maintenance, usage, manualExpenses] = await Promise.all([
    MachineryUnit.find().select("unitId name").sort({ unitId: 1 }).lean(),
    Application.find({ createdAt: { $lte: new Date(end + "T23:59:59.999+08:00") } })
      .select("equipment machineryUnitId createdAt paymentHistory refunds paymentStatus receivedBy paymentDateTime paymentAmount financials totalAmount isWalkIn paymentTerms").lean(),
    MachineryMaintenance.find({ status: "Completed", endDate: { $gte: start, $lte: end }, maintenanceCost: { $gt: 0 } })
      .select("equipmentUnitId equipmentName maintenanceCost maintenanceType endDate").lean(),
    MachineryUsage.find({ startAt: { $gte: new Date(start + "T00:00:00+08:00"), $lte: new Date(end + "T23:59:59.999+08:00") } })
      .select("unitId equipmentName operator startAt runtimeHours").lean(),
    Expense.find({ voidedAt: null, date: { $gte: start, $lte: end } })
      .select("date category amount unitId title").lean(),
  ]);
  const unitIdOf = (id, name) => {
    if (id) return id;
    const matching = units.filter((unit) => unit.name === name);
    return matching.length === 1 ? matching[0].unitId : "";
  };
  const payments = bookings.flatMap((booking) => {
    const movements = listCashMovements([booking]);
    const depositRefund = booking.paymentTerms?.depositRefund;
    if (depositRefund?.amount > 0) movements.push({ date: depositRefund.date, amount: -depositRefund.amount });
    return movements.map(({ date, amount }) => ({
      date: reportDate(date), amount, unitId: unitIdOf(booking.machineryUnitId, booking.equipment),
      description: booking.equipment, reference: `APP-${String(booking._id).slice(-6).toUpperCase()}`,
    })).filter(({ date }) => inPeriod(date));
  });
  const expenses = maintenance.map((row) => ({
    date: row.endDate, category: "Repair & maintenance", amount: row.maintenanceCost,
    unitId: row.equipmentUnitId, description: row.maintenanceType, source: "Maintenance log",
  }));
  for (const { date, category, amount, unitId, title } of manualExpenses) {
    expenses.push({ date, category, amount, unitId, description: title, source: "Recorded expense" });
  }
  res.json({ units: units.map(({ unitId, name }) => ({ unitId, name })), payments, expenses,
    usage: usage.map(({ unitId, operator, startAt, runtimeHours }) => ({ unitId, operator, date: reportDate(startAt), runtimeHours })) });
});

module.exports = router;
