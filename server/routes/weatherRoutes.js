const express = require("express");
const router = express.Router();
const authManager = require("../middleware/authManager");
const weatherService = require("../services/weatherService");
const { getSystemSetting } = require("../models/SystemSetting");

/**
 * GET /api/weather/forecast
 * Manager-only endpoint fetching 3-day Kalilangan, Bukidnon weather forecast
 */
router.get("/forecast", authManager, async (req, res) => {
  try {
    const weatherEnabled = await getSystemSetting("weatherEnabled", true);
    if (!weatherEnabled) {
      return res.status(403).json({
        ok: false,
        disabled: true,
        error: "Kalilangan Weather Forecast API is currently disabled by administrator.",
      });
    }
    const forceRefresh = req.query.refresh === "true" || req.query.refresh === "1";
    const data = await weatherService.getKalilanganForecast(forceRefresh);
    if (!data.ok) {
      return res.status(503).json(data);
    }
    return res.json(data);
  } catch (err) {
    return res.status(500).json({ ok: false, error: "Failed to load weather forecast." });
  }
});

/**
 * GET /api/weather/public
 * Unauthenticated, read-only current conditions + 3-day forecast for the login page.
 * Always served from the shared server cache (no forced refresh), so it cannot be
 * used to hammer the upstream provider. Contains no secrets.
 */
router.get("/public", async (req, res) => {
  try {
    const weatherEnabled = await getSystemSetting("weatherEnabled", true);
    if (!weatherEnabled) {
      return res.status(403).json({ ok: false, disabled: true });
    }
    const data = await weatherService.getKalilanganForecast(false);
    if (!data.ok) {
      return res.status(503).json({ ok: false, error: "Weather is temporarily unavailable." });
    }
    return res.json({
      ok: true,
      location: { name: data.location?.name, region: data.location?.region },
      current: data.current,
      forecast: data.forecast,
      updatedAt: data.updatedAt,
    });
  } catch {
    return res.status(500).json({ ok: false, error: "Failed to load weather." });
  }
});

module.exports = router;

