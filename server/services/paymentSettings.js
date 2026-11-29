const SystemSetting = require("../models/SystemSetting");
const { round2, computePaymentSummary } = require("../utils/paymentSummary");

const key = "rental_payment_settings";
const defaults = {
  cashEnabled: true, managerRecording: true, fullPayment: false, partialPayments: true,
  gcashEnabled: true, bankTransferEnabled: false,
  gcashInstructions: "KIMPC · 0926 463 8983", bankTransferInstructions: "",
  expenseCategories: ["Machinery Maintenance", "Staff Salaries", "Labor", "Driver pay", "Fuel", "Insurance", "Office Supplies", "Marketing"]
    .map((name) => ({ name, enabled: true })),
  downPaymentType: "percent", downPayment: 0, dueDaysBefore: 0, latePaymentFee: 0, securityDeposit: 0,
  refundsEnabled: true, adminRefundApproval: false, cancellationFee: 0, refundPolicy: "",
  receiptPrefix: "OR", autoReceipt: true, businessName: "", contact: "", receiptFooter: "", terms: "",
  taxRate: 0, taxInclusive: true, rounding: "cent", confirmationAlerts: true, dueAlerts: false,
  overdueAlerts: false, refundAlerts: true,
};
const choices = { downPaymentType: ["percent", "fixed"], rounding: ["cent", "peso"] };
const limits = { taxRate: 100, dueDaysBefore: 365 };

async function getPaymentSettings() {
  const record = await SystemSetting.findOne({ key }).select("value").lean();
  return { ...defaults, ...record?.value };
}

function validatePaymentSettings(input) {
  if (!input || Object.keys(input).length !== Object.keys(defaults).length) return null;
  const values = {};
  for (const [field, fallback] of Object.entries(defaults)) {
    if (!Object.hasOwn(input, field) || typeof input[field] !== typeof fallback) return null;
    if (field === "expenseCategories") {
      if (!Array.isArray(input[field]) || input[field].length > 100) return null;
      const names = new Set();
      values[field] = [];
      for (const item of input[field]) {
        const name = typeof item?.name === "string" ? item.name.trim() : "";
        if (!name || name.length > 80 || names.has(name.toLowerCase()) || typeof item.enabled !== "boolean") return null;
        names.add(name.toLowerCase());
        values[field].push({ name, enabled: item.enabled });
      }
      continue;
    }
    const value = typeof fallback === "string" ? input[field].trim() : input[field];
    if (choices[field] && !choices[field].includes(value)) return null;
    if (typeof value === "number" && (!Number.isFinite(value) || value < 0 ||
      value > (limits[field] ?? 10000000) || round2(value) !== value)) return null;
    if (typeof value === "string" && value.length > 2000) return null;
    values[field] = value;
  }
  if (!Number.isInteger(values.dueDaysBefore) || !/^[A-Z0-9-]{1,12}$/i.test(values.receiptPrefix) ||
    (values.downPaymentType === "percent" && values.downPayment > 100) ||
    (values.gcashEnabled && !values.gcashInstructions) ||
    (values.bankTransferEnabled && !values.bankTransferInstructions)) return null;
  return values;
}

function bookingPaymentTerms(settings, date) {
  const due = new Date(date + "T00:00:00Z");
  if (!Number.isFinite(due.getTime())) return undefined;
  due.setUTCDate(due.getUTCDate() - settings.dueDaysBefore);
  return {
    taxRate: settings.taxRate, taxInclusive: settings.taxInclusive, rounding: settings.rounding,
    dueDate: due.toISOString().slice(0, 10), dueDaysBefore: settings.dueDaysBefore, latePaymentFee: settings.latePaymentFee,
    securityDeposit: settings.securityDeposit, cancellationFee: settings.cancellationFee,
  };
}

function checkPayment(settings, req, method, amount, balance, paid) {
  if (req.user.role !== "admin" && !settings.managerRecording) return "Manual manager payments are disabled.";
  if (!recordingOptions(settings).methods.some((option) => option.name.toLowerCase() === method.toLowerCase())) {
    return "This payment method is disabled in Payment Settings.";
  }
  if (amount >= balance - 0.001) return "";
  if (settings.fullPayment) return "The full balance is required.";
  if (paid > 0 && !settings.partialPayments) return "The remaining balance must be paid in full.";
  const minimum = settings.downPaymentType === "percent" ? round2(balance * settings.downPayment / 100) : settings.downPayment;
  if (paid === 0 && amount < minimum) return `The minimum down payment is ₱${minimum}.`;
  return "";
}

function recordingOptions(settings) {
  return {
    methods: [
      settings.cashEnabled && { name: "Cash" },
      settings.gcashEnabled && { name: "GCash", instructions: settings.gcashInstructions },
      settings.bankTransferEnabled && { name: "Bank Transfer", instructions: settings.bankTransferInstructions },
    ].filter(Boolean),
    managerRecording: settings.managerRecording,
    fullPayment: settings.fullPayment,
    partialPayments: settings.partialPayments,
    refundsEnabled: settings.refundsEnabled,
    adminRefundApproval: settings.adminRefundApproval,
  };
}

function receiptNumber(settings, id, sequence, date = new Date()) {
  return `${settings.receiptPrefix.toUpperCase()}-${date.getFullYear()}-${String(id).toUpperCase()}-${String(sequence).padStart(2, "0")}`;
}

function receiptDetails(settings, booking) {
  const summary = computePaymentSummary(booking);
  return {
    businessName: settings.businessName, contact: settings.contact,
    footer: settings.receiptFooter, terms: settings.terms, refundPolicy: settings.refundPolicy,
    currency: "PHP", taxRate: booking.paymentTerms?.taxRate || 0,
    taxAmount: summary.taxAmount, invoiceTotal: summary.rentalCharge,
  };
}

module.exports = { key, getPaymentSettings, validatePaymentSettings, bookingPaymentTerms, checkPayment, receiptNumber, receiptDetails, recordingOptions };
