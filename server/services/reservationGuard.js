const Application = require("../models/Application");
const MachineryMaintenance = require("../models/MachineryMaintenance");
const MachineryUnit = require("../models/MachineryUnit");
const SystemSetting = require("../models/SystemSetting");
const { withTransaction } = require("../utils/transaction");
const { isSameMachineryMatch } = require("../routes/routeHelpers");

const guardId = "000000000000000000000001";

async function reserveMachinery(booking, write) {
  const guard = { _id: guardId };
  try {
    await SystemSetting.updateOne(guard, { $setOnInsert: { key: "reservation_write_guard", value: 0 } }, { upsert: true, timestamps: false });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  return withTransaction(async () => {
    // All reservation writers update the same document before reading availability.
    await SystemSetting.updateOne(guard, { $inc: { value: 1 } });
    if (booking.machineryUnitId) {
      const unit = await MachineryUnit.findOne({ unitId: booking.machineryUnitId }).select("status operatingCondition isArchived").lean();
      const blocked = ["Out of Service", "Under Maintenance", "Maintenance", "Repair", "Retired", "Dispose"];
      if (unit?.isArchived || blocked.includes(unit?.status) || blocked.includes(unit?.operatingCondition)) return { blocked: true };
    }
    const range = { startDate: { $lte: booking.endDate }, endDate: { $gte: booking.startDate } };
    const reserved = await Application.find({
      ...range, status: { $in: ["Approved", "Checked-Out", "Cancellation Requested"] },
      ...(booking._id ? { _id: { $ne: booking._id } } : {}),
    }).select("machineryUnitId equipment").lean();
    const maintenance = await MachineryMaintenance.find({
      ...range, status: { $in: ["Out of Service", "In Repair", "Scheduled Maintenance"] },
    }).select("equipmentUnitId equipmentName").lean();
    if (reserved.some((row) => isSameMachineryMatch(row.machineryUnitId, row.equipment, booking.machineryUnitId, booking.equipment)) ||
        maintenance.some((row) => isSameMachineryMatch(row.equipmentUnitId, row.equipmentName, booking.machineryUnitId, booking.equipment))) {
      return { blocked: true };
    }
    return { value: await write() };
  });
}

module.exports = { reserveMachinery };
