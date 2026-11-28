const express = require("express");
const mongoose = require("mongoose");
const { withTransaction } = require("../utils/transaction");
const router = express.Router();

const Application = require("../models/Application");
const Transaction = require("../models/Transaction");
const MachineryMaintenance = require("../models/MachineryMaintenance");

const authManager = require("../middleware/authManager");
const paymentConfig = require("../services/paymentSettings");
const { computePaymentSummary } = require("../utils/paymentSummary");
const { logAudit } = require("../services/auditLogger");
const { clean, cleanEmail, fail, isSameMachineryMatch } = require("./routeHelpers");
const { conflictOrNotFound, rethrowConcurrency } = require("../utils/concurrency");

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
    const rentalType = clean(req.body.rentalType) || "day";
    const rate = Number(req.body.rate) || Number(req.body.dailyRate) || 120;
    let computedDays = Number(req.body.rentalDays);
    if (!Number.isFinite(computedDays) || computedDays <= 0) {
      const startMs = new Date(`${startDate}T00:00:00`).getTime();
      const endMs = new Date(`${endDate}T00:00:00`).getTime();
      const diff = Number.isFinite(startMs) && Number.isFinite(endMs)
        ? Math.round((endMs - startMs) / 86400000) + 1
        : 1;
      computedDays = diff > 0 ? diff : 1;
    }
    const rentalDays = Math.max(computedDays, 1);
    const rentalHours = Math.max(Number(req.body.rentalHours) || 1, 1);
    const paymentMethod = clean(req.body.paymentMethod) || "Cash";
    const managerEmail = cleanEmail(req.body.managerEmail || req.user?.email || "manager@coop.local");
    const isPaidNow = req.body.isPaid === true && Boolean(req.user);

    if (!farmerName || !equipment || !startDate || !endDate) {
      return fail(res, 400, "Farmer name, machinery, and valid dates are required.");
    }
    const settings = await paymentConfig.getPaymentSettings();
    if (paymentMethod.toLowerCase() === "cash" && !settings.cashEnabled) return fail(res, 400, "Cash payments are disabled.");
    if (isPaidNow && !settings.managerRecording && req.user.role !== "admin") return fail(res, 403, "Manual manager payments are disabled.");

    // Date validation: cannot rent if date is in the past ("done")
    const today = new Date().toISOString().slice(0, 10);
    if (startDate < today) {
      return fail(res, 400, "Cannot book for a past date. The date has already passed.");
    }
    if (endDate < startDate) {
      return fail(res, 400, "Rental end date cannot be earlier than start date.");
    }

    // Overlap verification with Out of Service records
    const allMaintenances = await MachineryMaintenance.find({
      status: { $in: ["Out of Service", "In Repair", "Scheduled Maintenance"] },
      startDate: { $lte: endDate },
      endDate: { $gte: startDate },
    });
    const maintenanceConflict = allMaintenances.find((m) =>
      isSameMachineryMatch(m.equipmentUnitId, m.equipmentName, machineryUnitId, equipment)
    );

    if (maintenanceConflict) {
      return fail(
        res,
        409,
        `Equipment "${equipment}" is Out of Service (${maintenanceConflict.startDate} to ${maintenanceConflict.endDate}). Cannot book for these dates.`
      );
    }

    // Overlap verification with existing bookings for this unit (Quantity: 1 per unit)
    const overlappingBookings = await Application.find({
      status: { $in: ["Approved", "Checked-Out"] },
      startDate: { $lte: endDate },
      endDate: { $gte: startDate },
    });

    const bookingConflict = overlappingBookings.find((b) =>
      isSameMachineryMatch(b.machineryUnitId, b.equipment, machineryUnitId, equipment)
    );

    if (bookingConflict) {
      return fail(
        res,
        409,
        `Equipment "${equipment}" (Quantity: 1) is already booked by ${bookingConflict.memberName} from ${bookingConflict.startDate} to ${bookingConflict.endDate}. Please select other dates.`
      );
    }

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
    const txId = isPaidNow ? `TX-${Date.now().toString().slice(-6)}` : "";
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
    await withTransaction(async (session) => {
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
      }], { session });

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
        }], { session });
      }
    });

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
        ? `Walk-in rental booking registered. Receipt #${txId} generated.`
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
    const booking = mongoose.isValidObjectId(rentalId) ? await Application.findById(rentalId) : null;
    if (mongoose.isValidObjectId(rentalId) && !booking) return fail(res, 404, "Rental not found.");
    if (booking?.paymentTerms?.depositSettled) return fail(res, 409, "The deposit has already been settled.");
    const configuredDeposit = booking?.paymentTerms?.securityDeposit || 0;
    const initialDeposit = configuredDeposit || Number(req.body.initialDeposit) || 0;
    if (configuredDeposit && computePaymentSummary(booking).balanceDue > 0) {
      return fail(res, 400, "Collect the outstanding rental balance before settling the security deposit.");
    }
    const lateDays = Number(req.body.lateDays) || 0;
    const lateFeePerDay = Number(req.body.lateFeePerDay) || 40;
    const repairCost = Number(req.body.repairCost) || 0;
    const fuelCharge = Number(req.body.fuelCharge) || 0;
    const deductionNotes = clean(req.body.deductionNotes);
    const managerEmail = req.user?.email || "manager";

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

    // Ledger deductions and the booking status flip must land together.
    await withTransaction(async (session) => {
      // Record ledger transactions for deductions
      if (totalLateFee > 0) {
        await Transaction.create([{
          txId: `TX-${Date.now().toString().slice(-6)}-L`,
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          farmer: rentalId,
          equipment: "Return Overdue",
          type: "Late Fee",
          amount: totalLateFee,
          paymentMethod: "Cash",
          notes: `${lateDays} days overdue @ ₱${lateFeePerDay}/day`,
        }], { session });
      }

      if (repairCost > 0) {
        await Transaction.create([{
          txId: `TX-${Date.now().toString().slice(-6)}-R`,
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          farmer: rentalId,
          equipment: "Damage Repair",
          type: "Damage Charge",
          amount: repairCost,
          paymentMethod: "Cash",
          notes: deductionNotes || "Repair parts deduction",
        }], { session });
      }

      // Update application record if valid ObjectId (do not override payment settlement status on return)
      if (mongoose.isValidObjectId(rentalId)) {
        const versionFilter = req.body.version != null && req.body.version !== "" ? { version: Number(req.body.version) } : { version: booking.version };
        const depositSettlement = configuredDeposit ? {
          "paymentTerms.depositSettled": true,
          "paymentTerms.depositRefund": {
            amount: refundAmount, date: new Date(), reason: clean(req.body.refundReason || deductionNotes),
            recordedBy: managerEmail, approvedBy: req.user.role === "admin" ? managerEmail : "",
          },
        } : {};
        const updated = await Application.findOneAndUpdate(
          { _id: rentalId, ...versionFilter },
          {
            $set: {
              status: "Returned",
              "financials.lateFee": totalLateFee,
              "financials.repairDeduction": repairCost,
              "financials.fuelCharge": fuelCharge,
              "financials.refundAmount": configuredDeposit ? 0 : refundAmount,
              ...depositSettlement,
            },
            $inc: { version: 1 },
          },
          { session }
        );
        if (!updated && versionFilter.version !== undefined) throw await conflictOrNotFound(Application, rentalId);
      }
    });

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
