const express = require("express");
const mongoose = require("mongoose");
const router = express.Router();

const Application = require("../models/Application");
const Transaction = require("../models/Transaction");
const MachineryUnit = require("../models/MachineryUnit");
const { validateBookingDates } = require("../utils/bookingDateRules");
const {
  findBookingConflict,
  findUnitBlocker,
  parseHectares,
  checkMinimumHectares,
  unitRatePerHectare,
  unitLockKey,
  withUnitLock,
  UnitLockBusyError,
} = require("../utils/bookingGuards");

const authManager = require("../middleware/authManager");
const { logAudit } = require("../services/auditLogger");
const { clean, cleanEmail, fail } = require("./routeHelpers");

/**
 * POST /api/pos-booking and /api/manager/pos-booking
 * Walk-in terminal booking for farmers without online accounts.
 */
const handlePosBooking = async (req, res) => {
  try {
    const farmerName = clean(req.body.farmerName);
    const farmerPhone = clean(req.body.farmerPhone);
    const coopId = clean(req.body.coopId) || "WALK-IN";
    const equipment = clean(req.body.equipment);
    const machineryUnitId = clean(req.body.machineryUnitId) || "";
    const startDate = clean(req.body.startDate);
    const endDate = clean(req.body.endDate);
    // Rule R2 / QA BUG-18: walk-ins are priced like online bookings, unit rate x hectares.
    // Any client-sent rate / rentalType / rentalDays / rentalHours is ignored.
    const parsedHectares = parseHectares(req.body.hectares);
    if (parsedHectares.error) return fail(res, 400, parsedHectares.error);
    const hectares = parsedHectares.value;
    const paymentMethod = clean(req.body.paymentMethod) || "Cash";
    const managerEmail = cleanEmail(req.body.managerEmail || req.user?.email || "manager@coop.local");
    const isPaidNow = req.body.isPaid === true && Boolean(req.user);

    if (!farmerName || !equipment || !startDate || !endDate) {
      return fail(res, 400, "Farmer name, machinery, and valid dates are required.");
    }

    // Same date rules as online bookings ("today" in Asia/Manila, max duration, max lead time).
    const dateError = validateBookingDates(startDate, endDate);
    if (dateError) return fail(res, 400, dateError);

    const unit = await MachineryUnit.findOne(machineryUnitId ? { unitId: machineryUnitId } : { name: equipment }).lean();
    if (!unit) return fail(res, 404, "Selected machinery unit was not found.");
    const rate = unitRatePerHectare(unit);
    if (!(rate > 0)) return fail(res, 400, `Machinery unit "${unit.unitId}" has no rate per hectare configured.`);
    const minError = checkMinimumHectares(unit, hectares);
    if (minError) return fail(res, 400, minError);

    // Unit condition + maintenance windows
    const blocker = await findUnitBlocker({ unit, unitId: unit.unitId, equipment: unit.name, startDate, endDate });
    if (blocker) return fail(res, blocker.status, `Cannot book: ${blocker.error}`);

    // BUG-003: a payment reference number may only be recorded once across all bookings
    const posReference = clean(req.body.referenceNumber);
    if (isPaidNow && posReference) {
      const escapedRef = posReference.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const duplicateRef = await Application.findOne(
        {
          paymentHistory: {
            $elemMatch: { referenceNumber: new RegExp("^\\s*" + escapedRef + "\\s*$", "i"), isVoided: { $ne: true } },
          },
        },
        { displayId: 1 }
      ).lean();
      if (duplicateRef) {
        const ownerLabel = duplicateRef.displayId || `APP-${String(duplicateRef._id).slice(-6).toUpperCase()}`;
        return fail(
          res,
          409,
          `Reference number "${posReference}" has already been recorded for booking ${ownerLabel}. Duplicate payments are not allowed.`
        );
      }
    }
    if (isPaidNow && paymentMethod.toLowerCase() !== "cash" && !posReference) {
      return fail(res, 400, `A ${paymentMethod} reference number is required to record this payment.`);
    }

    const rentalFee = Math.round(rate * hectares);
    const totalPaid = isPaidNow ? rentalFee : 0;
    const txId = isPaidNow ? `TX-${Date.now().toString().slice(-6)}` : "";
    const posReceiver = clean(req.user?.fullName || req.user?.email || managerEmail) || "Manager";
    const initialHistory = isPaidNow
      ? [
          {
            receiptNo: txId,
            amount: totalPaid,
            paymentMethod,
            paymentType: "Walk-In POS Full Payment",
            referenceNumber: clean(req.body.referenceNumber),
            dateTime: new Date().toISOString(),
            receivedBy: posReceiver,
            recordedAt: new Date(),
          },
        ]
      : [];

    const durationLabel = `${hectares} ha @ ₱${rate}/ha`;

    // POS bookings are created Approved, so the conflict check + insert run under the unit lock
    // (same lock as manager approvals, QA BUG-06).
    const created = await withUnitLock(unitLockKey({ unitId: unit.unitId }), async () => {
      const bookingConflict = await findBookingConflict({ unitId: unit.unitId, equipment: unit.name, startDate, endDate });
      if (bookingConflict) {
        return {
          error: `Equipment "${unit.name}" (Quantity: 1) is already booked by ${bookingConflict.memberName} from ${bookingConflict.startDate} to ${bookingConflict.endDate}. Please select other dates.`,
        };
      }
      const doc = await Application.create({
      memberEmail: `walkin.${Date.now()}@coop.local`,
      memberName: `${farmerName} (${coopId})`,
      equipment: unit.name,
      machineryUnitId: unit.unitId,
      startDate,
      endDate,
      bookingType: "hectare",
      hectares,
      totalAmount: rentalFee,
      ratePerHectare: rate,
      paymentStatus: isPaidNow ? "Paid" : "Pending",
      paymentAmount: totalPaid,
      paymentMethod,
      receiptNo: txId,
      receivedBy: isPaidNow ? posReceiver : "",
      paymentDateTime: isPaidNow ? new Date().toISOString() : "",
      paymentHistory: initialHistory,
      status: "Approved",
      isWalkIn: true,
      farmerPhone,
      financials: {
        dailyRate: rate,
        ratePerHectare: rate,
        hectares,
        deposit: 0,
        totalPaid,
        paymentMethod,
        isSettled: isPaidNow,
      },
      });
      return { app: doc };
    });
    if (created.error) return fail(res, 409, created.error);
    const { app } = created;

    // Only log cash ledger revenue immediately when payment is collected upfront
    if (isPaidNow) {
      await Transaction.create({
        txId,
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        farmer: farmerName,
        equipment: unit.name,
        type: "Rental Fee",
        amount: totalPaid,
        paymentMethod,
        notes: `Walk-in Rental (${durationLabel}) - Zero Security Deposit`,
      });
    }

    await logAudit({
      action: "POS_WALKIN_BOOKING_CREATED",
      actorEmail: managerEmail,
      actorRole: req.user?.role || "manager",
      actorId: req.user?._id,
      details: {
        farmerName,
        equipment: unit.name,
        machineryUnitId: unit.unitId,
        hectares,
        ratePerHectare: rate,
        durationLabel,
        totalCashCollected: totalPaid,
        deposit: 0,
        contractId: app.displayId,
      },
      req,
    });

    res.status(201).json({
      ok: true,
      application: app,
      txId,
      totalCollected: totalPaid,
      message: isPaidNow
        ? `Walk-in rental booking registered. Receipt #${txId} generated.`
        : `Walk-in rental booking registered. Payment status is Pending.`,
    });
  } catch (error) {
    if (error instanceof UnitLockBusyError) return fail(res, 409, error.message);
    console.error("Error creating POS booking:", error);
    res.status(500).json({ error: "Failed to create POS walk-in booking." });
  }
};

router.post("/pos-booking", authManager, handlePosBooking);
router.post("/manager/pos-booking", authManager, handlePosBooking);

/**
 * POST /api/manager/pos-settlement
 * Return settlement: late fee, repair deduction, fuel shortage, refund calculation.
 */
router.post("/manager/pos-settlement", authManager, async (req, res) => {
  try {
    const rentalId = clean(req.body.rentalId);
    const deductionNotes = clean(req.body.deductionNotes);
    const managerEmail = req.user?.email || "manager";

    // QA BUG-12: every amount must be a non-negative number (no negative fees / fake refunds).
    const amount = (key, { integer = false } = {}) => {
      const raw = req.body[key];
      if (raw === undefined || raw === null || raw === "") return { value: 0 };
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0 || (integer && !Number.isInteger(n))) {
        return { error: `${key} must be ${integer ? "a whole number" : "a number"} of 0 or more.` };
      }
      return { value: n };
    };
    const fields = {
      initialDeposit: amount("initialDeposit"),
      lateDays: amount("lateDays", { integer: true }),
      repairCost: amount("repairCost"),
      fuelCharge: amount("fuelCharge"),
    };
    const badField = Object.values(fields).find((f) => f.error);
    if (badField) return fail(res, 400, badField.error);
    const initialDeposit = fields.initialDeposit.value;
    const lateDays = fields.lateDays.value;
    const repairCost = fields.repairCost.value;
    const fuelCharge = fields.fuelCharge.value;

    // QA BUG-13: settlement must point to a real booking that is currently checked out.
    if (!mongoose.isValidObjectId(rentalId)) return fail(res, 400, "A valid booking id (rentalId) is required.");
    const booking = await Application.findById(rentalId).select("status machineryUnitId equipment assignedDriver memberName").lean();
    if (!booking) return fail(res, 404, "Booking not found.");
    if (booking.status !== "Checked-Out") {
      return fail(res, 400, `Only checked-out bookings can be settled on return (current status: ${booking.status}).`);
    }
    const unit = await MachineryUnit.findOne(
      booking.machineryUnitId ? { unitId: booking.machineryUnitId } : { name: booking.equipment }
    ).lean();

    // Rule R3 / QA BUG-20, BUG-21: late fee only for self-operated rentals, at the unit's own
    // lateFeePerDay (no hard-coded default, client-sent rate ignored). Co-op-operated: no late fee.
    const isSelfOperated =
      clean(booking.assignedDriver) === "Self-Operated" && !unit?.operatorIncluded && !unit?.operatorRequired;
    const lateFeePerDay = isSelfOperated ? Math.max(0, Number(unit?.lateFeePerDay) || 0) : 0;
    const lateFeeNote =
      lateDays > 0 && !isSelfOperated ? "No late fee: this machinery is operated by a co-op operator." : "";

    // Rule R3 / QA BUG-22: no fuel charge when fuel is included in the rate.
    if (fuelCharge > 0 && unit?.fuelIncluded) {
      return fail(res, 400, `Fuel is included in the rate for "${unit.name || booking.equipment}", so no fuel charge can be added.`);
    }

    const totalLateFee = lateDays * lateFeePerDay;
    const totalDeductions = totalLateFee + repairCost + fuelCharge;
    const netRefundOrDue = initialDeposit - totalDeductions;
    const isRefund = netRefundOrDue >= 0;

    // Atomic status guard so the same booking cannot be settled twice.
    const settled = await Application.findOneAndUpdate(
      { _id: rentalId, status: "Checked-Out" },
      {
        status: "Returned",
        returnedAt: new Date(),
        "financials.lateFee": totalLateFee,
        "financials.repairDeduction": repairCost,
        "financials.fuelCharge": fuelCharge,
        "financials.refundAmount": isRefund ? netRefundOrDue : 0,
      },
      { new: true }
    );
    if (!settled) return fail(res, 409, "This booking was already settled.");

    // Record ledger transactions for deductions
    if (totalLateFee > 0) {
      await Transaction.create({
        txId: `TX-${Date.now().toString().slice(-6)}-L`,
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        farmer: rentalId,
        equipment: "Return Overdue",
        type: "Late Fee",
        amount: totalLateFee,
        paymentMethod: "Cash",
        notes: `${lateDays} days overdue @ ₱${lateFeePerDay}/day`,
      });
    }

    if (repairCost > 0) {
      await Transaction.create({
        txId: `TX-${Date.now().toString().slice(-6)}-R`,
        time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        farmer: rentalId,
        equipment: "Damage Repair",
        type: "Damage Charge",
        amount: repairCost,
        paymentMethod: "Cash",
        notes: deductionNotes || "Repair parts deduction",
      });
    }


    await logAudit({
      action: "DEPOSIT_SETTLEMENT_FINALIZED",
      actorEmail: managerEmail,
      actorRole: req.user?.role || "manager",
      actorId: req.user?._id,
      details: {
        rentalId,
        initialDeposit,
        totalDeductions,
        netRefundOrDue,
        isRefund,
        deductionNotes,
      },
      req,
    });

    res.json({
      ok: true,
      settlement: {
        rentalId,
        initialDeposit,
        lateDays,
        lateFeePerDay,
        totalLateFee,
        repairCost,
        fuelCharge,
        totalDeductions,
        netOutcome: netRefundOrDue,
        isRefund,
        ...(lateFeeNote ? { note: lateFeeNote } : {}),
      },
      message:
        (netRefundOrDue === 0
          ? "Settlement finalized. Nothing to refund or collect."
          : isRefund
          ? `Settlement finalized. Refund ₱${netRefundOrDue.toFixed(2)} to farmer.`
          : `Settlement finalized. Collect ₱${Math.abs(netRefundOrDue).toFixed(2)} balance from farmer.`) +
        (lateFeeNote ? ` ${lateFeeNote}` : ""),
    });
  } catch (error) {
    console.error("Error finalizing POS settlement:", error);
    res.status(500).json({ error: "Failed to finalize settlement." });
  }
});

/**
 * GET /api/manager/transactions
 * Returns daily transaction logs with total cash collected.
 */
router.get("/manager/transactions", async (req, res) => {
  try {
    const txs = await Transaction.find({}).sort({ createdAt: -1 }).limit(100);

    const totalCash = txs
      .filter((t) => t.paymentMethod === "Cash")
      .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

    const totalRevenue = txs.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);

    res.json({ transactions: txs, totalCash, totalRevenue });
  } catch (error) {
    console.error("Error fetching transactions:", error);
    res.status(500).json({ error: "Failed to fetch transactions." });
  }
});

module.exports = router;
