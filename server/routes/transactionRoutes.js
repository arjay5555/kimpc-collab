const express = require("express");
const mongoose = require("mongoose");
const router = express.Router();

const Application = require("../models/Application");
const Transaction = require("../models/Transaction");
const MachineryUnit = require("../models/MachineryUnit");
const { reserveMachinery } = require("../services/reservationGuard");

const authManager = require("../middleware/authManager");
const paymentConfig = require("../services/paymentSettings");
const { computePaymentSummary } = require("../utils/paymentSummary");
const { logAudit } = require("../services/auditLogger");
const { clean, fail } = require("./routeHelpers");
const { conflictOrNotFound, rethrowConcurrency } = require("../utils/concurrency");
const { inclusiveDays, manilaTodayKey, validateBookingDates } = require("../utils/bookingDateRules");

/**
 * POST /api/pos-booking and /api/manager/pos-booking
 * Walk-in terminal booking for farmers without online accounts.
 */
const handlePosBooking = async (req, res) => {
  try {
    const farmerName = clean(req.body.farmerName);
    const farmerPhone = clean(req.body.farmerPhone);
    const coopId = clean(req.body.coopId) || "WALK-IN";
    const startDate = clean(req.body.startDate);
    const endDate = clean(req.body.endDate);
    const rentalType = clean(req.body.rentalType) || "day";
    const paymentMethod = clean(req.body.paymentMethod) || "Cash";
    const managerEmail = req.user.email;
    const isPaidNow = req.body.isPaid === true;
    const validDate = (date) => /^\d{4}-\d{2}-\d{2}$/.test(date) &&
      Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
    if (!farmerName || !validDate(startDate) || !validDate(endDate) || !["day", "hour"].includes(rentalType)) {
      return fail(res, 400, "Enter a renter, valid dates, and a rental type.");
    }
    if (isPaidNow && req.auth.coverPermissions && req.auth.coverPermissions.payments !== "edit") {
      return fail(res, 403, "Payment recording permission is required.");
    }
    const requestedUnit = clean(req.body.machineryUnitId);
    const units = await MachineryUnit.find({
      ...(requestedUnit ? { unitId: requestedUnit } : { name: clean(req.body.equipment) }),
      isArchived: { $ne: true },
    }).limit(2);
    if (units.length !== 1) return fail(res, 400, "Select a specific machinery unit.");
    const unit = units[0];
    if (["Out of Service", "Under Maintenance", "Maintenance", "Repair", "Retired", "Dispose"]
      .some((status) => [unit.status, unit.operatingCondition].includes(status))) {
      return fail(res, 409, "This machinery unit cannot be rented.");
    }
    const { name: equipment, unitId: machineryUnitId } = unit;
    const rate = Number(rentalType === "hour" ? unit.ratePerHour : unit.ratePerDay);
    if (!Number.isFinite(rate) || rate <= 0) return fail(res, 400, "The machinery unit has no configured rate for this rental type.");
    const rentalDays = inclusiveDays(startDate, endDate);
    const rentalHours = rentalType === "hour" ? Number(req.body.rentalHours) : 0;
    if (rentalType === "hour" && (!Number.isInteger(rentalHours) || rentalHours < 1 || rentalHours > 24 || startDate !== endDate)) {
      return fail(res, 400, "Hourly rentals must be 1–24 hours on the same date.");
    }
    if (!Transaction.schema.path("paymentMethod").enumValues.includes(paymentMethod)) return fail(res, 400, "Invalid payment method.");
    const settings = await paymentConfig.getPaymentSettings();
    if (paymentMethod.toLowerCase() === "cash" && !settings.cashEnabled) return fail(res, 400, "Cash payments are disabled.");
    if (isPaidNow && !settings.managerRecording && req.user.role !== "admin") return fail(res, 403, "Manual manager payments are disabled.");

    // Date validation: cannot rent if date is in the past ("done")
    const dateError = validateBookingDates(startDate, endDate);
    if (dateError) return fail(res, 400, dateError);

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

    const rentalFee = rentalType === "hour" ? (rate * rentalHours) : (rate * rentalDays);
    const paymentTerms = paymentConfig.bookingPaymentTerms(settings, startDate);
    const invoice = { totalAmount: rentalFee, paymentTerms };
    const totalPaid = isPaidNow ? computePaymentSummary(invoice).rentalCharge : 0;
    const bookingId = new mongoose.Types.ObjectId();
    const receiptNo = isPaidNow && settings.autoReceipt ? paymentConfig.receiptNumber(settings, bookingId, 1) : "";
    const txId = isPaidNow ? `TX-${bookingId}` : "";
    const posReceiver = clean(req.user?.fullName || req.user?.email || managerEmail) || "Manager";
    const initialHistory = isPaidNow
      ? [
          {
            receiptNo,
            receiptDetails: receiptNo ? paymentConfig.receiptDetails(settings, invoice) : undefined,
            amount: totalPaid,
            paymentMethod,
            paymentType: "Walk-In POS Full Payment",
            referenceNumber: clean(req.body.referenceNumber),
            notes: clean(req.body.notes),
            dateTime: new Date().toISOString(),
            receivedBy: posReceiver,
            recordedAt: new Date(),
          },
        ]
      : [];

    const durationLabel = rentalType === "hour"
      ? `${rentalHours} hr${rentalHours === 1 ? "" : "s"} @ ₱${rate}/hr`
      : `${rentalDays} day${rentalDays === 1 ? "" : "s"} @ ₱${rate}/day`;

    // Create walk-in application (unpaid/Pending unless explicitly marked paid by manager)
    // Walk-in booking and its cash ledger entry must be recorded together.
    let app;
    const reservation = await reserveMachinery({ machineryUnitId, equipment, startDate, endDate }, async () => {
      [app] = await Application.create([{
        _id: bookingId,
        memberEmail: `walkin.${Date.now()}@coop.local`,
        memberName: `${farmerName} (${coopId})`,
        equipment,
        machineryUnitId,
        startDate,
        endDate,
        totalAmount: rentalFee,
        paymentTerms,
        ratePerHectare: rentalType === "day" ? rate : 0,
        paymentStatus: isPaidNow ? "Paid" : "Pending",
        paymentAmount: totalPaid,
        paymentMethod,
        receiptNo,
        receivedBy: isPaidNow ? posReceiver : "",
        paymentDateTime: isPaidNow ? new Date().toISOString() : "",
        paymentHistory: initialHistory,
        status: "Approved",
        isWalkIn: true,
        farmerPhone,
        financials: {
          dailyRate: rate,
          deposit: 0,
          totalPaid,
          paymentMethod,
          isSettled: isPaidNow,
        },
      }]);

      // Only log cash ledger revenue immediately when payment is collected upfront
      if (isPaidNow) {
        await Transaction.create([{
          txId,
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          farmer: farmerName,
          equipment,
          type: "Rental Fee",
          amount: totalPaid,
          paymentMethod,
          notes: clean(req.body.notes) || `Walk-in rental (${durationLabel})`,
        }]);
      }
    });

    if (reservation.blocked) return fail(res, 409, "This machinery unit is unavailable for the selected dates.");

    await logAudit({
      action: "POS_WALKIN_BOOKING_CREATED",
      actorEmail: managerEmail,
      actorRole: req.user?.role || "manager",
      actorId: req.user?._id,
      details: {
        farmerName,
        equipment,
        machineryUnitId,
        rentalType,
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
        ? receiptNo ? `Walk-in rental payment recorded. Receipt #${receiptNo} generated.` : "Walk-in rental payment recorded."
        : `Walk-in rental booking registered. Payment status is Pending.`,
    });
  } catch (error) {
    console.error("Error creating POS booking:", error);
    res.status(500).json({ error: "Failed to create POS walk-in booking." });
  }
};

// POST /api/pos-booking - Create a point-of-sale walk-in rental booking.
router.post("/pos-booking", authManager, handlePosBooking);
// POST /api/manager/pos-booking - Manager-prefixed alias for walk-in rental booking.
router.post("/manager/pos-booking", authManager, handlePosBooking);

/**
 * POST /api/manager/pos-settlement
 * Return settlement: late fee, repair deduction, fuel shortage, refund calculation.
 */
router.post("/manager/pos-settlement", authManager, async (req, res) => {
  try {
    const rentalId = clean(req.body.rentalId);
    if (!mongoose.isValidObjectId(rentalId)) return fail(res, 400, "Select a valid rental.");
    const booking = await Application.findById(rentalId);
    if (!booking) return fail(res, 404, "Rental not found.");
    if (booking.status !== "Checked-Out" || booking.paymentTerms?.depositSettled) {
      return fail(res, 409, "Only an unsettled checked-out rental can be settled.");
    }
    const configuredDeposit = booking.paymentTerms?.securityDeposit || 0;
    const initialDeposit = configuredDeposit || Number(booking.financials?.deposit || 0);
    if (initialDeposit && computePaymentSummary(booking).balanceDue > 0) {
      return fail(res, 400, "Collect the outstanding rental balance before settling the security deposit.");
    }
    const unit = await MachineryUnit.findOne({ unitId: booking.machineryUnitId });
    const lateDays = Math.max(0, inclusiveDays(booking.endDate, manilaTodayKey()) - 1);
    // Rule R3 / QA BUG-20: late fee only for self-operated rentals; co-op-operated units carry none.
    const isSelfOperated =
      clean(booking.assignedDriver || "Self-Operated") === "Self-Operated" && !unit?.operatorIncluded && !unit?.operatorRequired;
    const lateFeePerDay = isSelfOperated ? Math.max(0, Number(unit?.lateFeePerDay || 0)) : 0;
    const repairCost = Number(req.body.repairCost ?? 0);
    const fuelCharge = Number(req.body.fuelCharge ?? 0);
    const deductionNotes = clean(req.body.deductionNotes);
    const managerEmail = req.user.email;
    if (![repairCost, fuelCharge].every((value) => Number.isFinite(value) && value >= 0 && value <= 10000000) ||
        ((repairCost || fuelCharge) && !deductionNotes)) {
      return fail(res, 400, "Enter valid deductions and a reason for repair or fuel charges.");
    }
    // Rule R3 / QA BUG-22: no fuel charge when fuel is included in the rate.
    if (fuelCharge > 0 && unit?.fuelIncluded) {
      return fail(res, 400, `Fuel is included in the rate for "${unit.name || booking.equipment}", so no fuel charge can be added.`);
    }

    const totalLateFee = lateDays * lateFeePerDay;
    const totalDeductions = totalLateFee + repairCost + fuelCharge;
    const netRefundOrDue = initialDeposit - totalDeductions;
    const isRefund = netRefundOrDue >= 0;
    const refundAmount = isRefund ? netRefundOrDue : 0;
    if (refundAmount > 0) {
      const settings = await paymentConfig.getPaymentSettings();
      if (!settings.refundsEnabled || (settings.adminRefundApproval && req.user.role !== "admin")) {
        return fail(res, 403, "This deposit refund requires an authorized administrator and enabled refunds.");
      }
      if (configuredDeposit && !clean(req.body.refundReason || deductionNotes)) {
        return fail(res, 400, "Enter a reason for the security deposit refund.");
      }
    }

    const version = req.body.version ?? booking.version;
    const depositSettlement = configuredDeposit ? {
      "paymentTerms.depositSettled": true,
      "paymentTerms.depositRefund": {
        amount: refundAmount, date: new Date(), reason: clean(req.body.refundReason || deductionNotes),
        recordedBy: managerEmail, approvedBy: req.user.role === "admin" ? managerEmail : "",
      },
    } : {};
    const updated = await Application.findOneAndUpdate(
      { _id: rentalId, status: "Checked-Out", version },
      { $set: {
        status: "Returned", returnedAt: new Date(),
        "financials.lateFee": totalLateFee, "financials.repairDeduction": repairCost, "financials.fuelCharge": fuelCharge,
        "financials.refundAmount": configuredDeposit ? 0 : refundAmount,
        ...depositSettlement,
      }, $inc: { version: 1 } },
      { runValidators: true },
    );
    if (!updated) throw await conflictOrNotFound(Application, rentalId);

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
        totalLateFee,
        repairCost,
        fuelCharge,
        totalDeductions,
        netOutcome: netRefundOrDue,
        isRefund,
      },
      message: isRefund
        ? `Settlement finalized. Refund ₱${netRefundOrDue.toFixed(2)} to farmer.`
        : `Settlement finalized. Collect ₱${Math.abs(netRefundOrDue).toFixed(2)} balance from farmer.`,
    });
  } catch (error) {
    rethrowConcurrency(error);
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
