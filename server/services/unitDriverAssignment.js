const MachineryUnit = require("../models/MachineryUnit");
const SystemSetting = require("../models/SystemSetting");
const { withTransaction } = require("../utils/transaction");

async function withDriverAssignment(write) {
  const guard = { _id: "000000000000000000000002" };
  try {
    await SystemSetting.updateOne(guard, { $setOnInsert: { key: "driver_assignment_write_guard", value: 0 } }, { upsert: true, timestamps: false });
  } catch (error) {
    if (error.code !== 11000) throw error;
  }
  return withTransaction(async () => {
    await SystemSetting.updateOne(guard, { $inc: { value: 1 } });
    return write();
  });
}

function findDriverUnits(name, excludeId) {
  if (!name || name === "Unassigned") return [];
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return MachineryUnit.find({ ...(excludeId && { _id: { $ne: excludeId } }), assignedDriver: new RegExp(`^${escaped}$`, "i") }).limit(2);
}

module.exports = { withDriverAssignment, findDriverUnits };
