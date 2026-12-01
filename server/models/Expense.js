const mongoose = require("mongoose");

const schema = new mongoose.Schema({
  id: { type: String, required: true, unique: true },
  title: { type: String, required: true },
  category: { type: String, required: true },
  categoryColor: String,
  amount: { type: Number, required: true },
  date: { type: String, required: true },
  unitId: String,
  driverId: String,
  driver: String,
  image: String,
  voidedAt: Date,
  voidReason: String,
  voidedBy: String,
}, { timestamps: true, id: false });

schema.index({ date: -1, createdAt: -1 });
module.exports = mongoose.model("Expense", schema);
