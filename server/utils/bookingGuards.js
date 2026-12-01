/**
 * Shared booking guards used by online bookings, approvals, cancellation handling and POS.
 *
 * - HOLDING_STATUSES: statuses that hold a unit's dates. Business rule R1 ("first approval wins"):
 *   Pending requests never hold a slot. "Cancellation Requested" still holds it, because the
 *   manager may decline the request and the booking returns to Approved.
 * - findBookingConflict / findUnitBlocker: one place for overlap, condition and maintenance checks.
 * - parseHectares / checkMinimumHectares: hectare validation (R2).
 * - withUnitLock: a short MongoDB-backed lock per machinery unit, so two approvals for the same
 *   unit cannot run their check-then-save at the same time (QA BUG-06). Works across server
 *   instances and does not need replica-set transactions.
 */
const mongoose = require("mongoose");
const Application = require("../models/Application");
const MachineryMaintenance = require("../models/MachineryMaintenance");
const { isSameMachineryMatch } = require("../routes/routeHelpers");

const HOLDING_STATUSES = ["Approved", "Checked-Out", "Cancellation Requested"];
const ACTIVE_MAINTENANCE_STATUSES = ["Out of Service", "In Repair", "Scheduled Maintenance"];
const BLOCKED_CONDITIONS = ["Under Maintenance", "Maintenance", "Repair", "Retired", "Dispose"];
const MIN_HECTARES = 0.1;
const MAX_HECTARES = 1000;

async function findBookingConflict({ unitId, equipment, startDate, endDate, excludeId }) {
  const query = {
    status: { $in: HOLDING_STATUSES },
    startDate: { $lte: endDate },
    endDate: { $gte: startDate },
  };
  if (excludeId) query._id = { $ne: excludeId };
  const rows = await Application.find(query)
    .select("machineryUnitId equipment memberName startDate endDate status")
    .lean();
  return rows.find((b) => isSameMachineryMatch(b.machineryUnitId, b.equipment, unitId, equipment)) || null;
}

/** Returns { status, error } when the unit cannot be booked/approved for the dates, else null. */
async function findUnitBlocker({ unit, unitId, equipment, startDate, endDate }) {
  if (unit) {
    const cond = unit.operatingCondition || unit.status;
    if (BLOCKED_CONDITIONS.includes(cond)) {
      return { status: 400, error: `Machinery unit "${unit.unitId || equipment}" is currently ${cond}.` };
    }
  }
  const maints = await MachineryMaintenance.find({
    status: { $in: ACTIVE_MAINTENANCE_STATUSES },
    startDate: { $lte: endDate },
    endDate: { $gte: startDate },
  }).lean();
  const m = maints.find((x) => isSameMachineryMatch(x.equipmentUnitId, x.equipmentName, unitId || unit?.unitId, equipment));
  if (m) {
    return {
      status: 409,
      error: `"${equipment}" is scheduled for ${m.maintenanceType || "maintenance"} (${m.status}) from ${m.startDate} to ${m.endDate}.`,
    };
  }
  return null;
}

/** QA BUG-15: reject invalid hectares instead of silently coercing them. Missing -> fallback. */
function parseHectares(raw, fallback = 1) {
  if (raw === undefined || raw === null || raw === "") return { value: fallback };
  const n = Number(raw);
  if (!Number.isFinite(n) || n < MIN_HECTARES || n > MAX_HECTARES) {
    return { error: `Hectares must be a number between ${MIN_HECTARES} and ${MAX_HECTARES}.` };
  }
  return { value: n };
}

/** QA BUG-19: enforce the unit's minimum rental quantity (hectares). */
function checkMinimumHectares(unit, hectares) {
  const min = Number(unit?.minRentalQuantity);
  if (Number.isFinite(min) && min > 0 && hectares < min) {
    return `The minimum booking for ${unit.name || unit.unitId} is ${min} hectare${min === 1 ? "" : "s"}.`;
  }
  return "";
}

/** Unit rate per hectare, always from the server-side unit record (R2). */
function unitRatePerHectare(unit) {
  const memberRate = Number(unit?.memberRate);
  const legacyRate = Number(unit?.ratePerHectare);
  if (memberRate > 0) return memberRate;
  if (legacyRate > 0) return legacyRate;
  return 0;
}

function unitLockKey({ machineryUnitId, unitId, equipment }) {
  const id = String(machineryUnitId || unitId || "").trim().toUpperCase();
  if (id) return `unit:${id}`;
  const name = String(equipment || "").trim().toLowerCase();
  return name ? `name:${name}` : "";
}

class UnitLockBusyError extends Error {
  constructor() {
    super("Another booking change for this machinery unit is in progress. Please try again.");
    this.status = 409;
  }
}

let lockIndexReady = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function withUnitLock(key, fn, { waitMs = 8000, ttlMs = 30000 } = {}) {
  if (!key) return fn();
  const col = mongoose.connection.collection("booking_locks");
  if (!lockIndexReady) {
    lockIndexReady = col.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }).catch(() => {});
  }
  await lockIndexReady;

  const token = new mongoose.Types.ObjectId().toString();
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      await col.insertOne({ _id: key, token, expiresAt: new Date(Date.now() + ttlMs) });
      break;
    } catch (err) {
      if (err?.code !== 11000) throw err;
      // Clear a lock left behind by a crashed request.
      await col.deleteOne({ _id: key, expiresAt: { $lt: new Date() } });
      if (Date.now() > deadline) throw new UnitLockBusyError();
      await sleep(40 + Math.random() * 60);
    }
  }
  try {
    return await fn();
  } finally {
    await col.deleteOne({ _id: key, token }).catch(() => {});
  }
}

module.exports = {
  HOLDING_STATUSES,
  ACTIVE_MAINTENANCE_STATUSES,
  BLOCKED_CONDITIONS,
  findBookingConflict,
  findUnitBlocker,
  parseHectares,
  checkMinimumHectares,
  unitRatePerHectare,
  unitLockKey,
  withUnitLock,
  UnitLockBusyError,
};
