const router = require("express").Router();
const authManager = require("../middleware/authManager");
const Notification = require("../models/Notification");

function requireOwnManagerAccount(req, res, next) {
  if (req.user.role !== "manager" || req.auth?.coverPermissions) {
    return res.status(403).json({ error: "Manager reminders require a Manager account." });
  }
  return next();
}

router.use("/manager/reminders", authManager, requireOwnManagerAccount);

router.get("/manager/reminders", async (req, res) => {
  const query = {
    memberEmail: req.user.email,
    type: "reminder",
    reminderDueAt: { $exists: true },
  };
  const alertsOnly = req.query.alerts === "true";
  if (alertsOnly) query.reminderAlertAt = { $lte: new Date() };
  const reminders = await Notification.find(query)
    .select("message reminderDueAt reminderAlertAt")
    .sort(alertsOnly ? { reminderAlertAt: -1 } : { createdAt: -1 })
    .lean();
  res.json(reminders);
});

router.post("/manager/reminders", async (req, res) => {
  const { title, dueAt, advanceMinutes } = req.body ?? {};
  const message = typeof title === "string" ? title.trim() : "";
  const dueDate = typeof dueAt === "string" ? new Date(dueAt) : new Date(NaN);
  if (!message || message.length > 140 || !(dueDate.getTime() > Date.now()) ||
      ![0, 30, 60, 120, 1440, 2880].includes(advanceMinutes)) {
    return res.status(400).json({ error: "Enter a reminder, a future due date, and a valid alert time." });
  }
  const reminder = await Notification.create({
    memberEmail: req.user.email,
    title: "Manager reminder",
    message,
    type: "reminder",
    reminderDueAt: dueDate,
    reminderAlertAt: new Date(dueDate.getTime() - advanceMinutes * 60_000),
  });
  return res.status(201).json({
    _id: reminder.id, message, reminderDueAt: reminder.reminderDueAt, reminderAlertAt: reminder.reminderAlertAt,
  });
});

module.exports = router;
