const express = require("express");
const router = express.Router();
const authenticate = require("../middleware/authenticate");

// All geo endpoints are used from signed-in pages only and spend third-party API quota.
router.use(authenticate);
const geoService = require("../services/geoService");
const { getSystemSetting } = require("../models/SystemSetting");
const { requireAdmin, setSystemSetting } = require("./routeHelpers");

// Public: used by registration and settings forms before login.
router.get("/depot", async (req, res) => {
  try {
    const depot = await geoService.getEffectiveDepot();
    const orsEnabled = Boolean(await getSystemSetting("orsEnabled", true));
    res.json({
      ok: true,
      depot,
      orsEnabled,
      defaultProvinceCode: geoService.BUKIDNON_PROVINCE_CODE,
      defaultMunicipalityCode: geoService.KALILANGAN_MUNICIPALITY_CODE,
    });
  } catch {
    res.status(500).json({ ok: false, error: "Failed to load depot configuration." });
  }
});

/**
 * PUT /api/geo/depot
 * Updates the KIMPC Office / Motor Pool Depot location.
 * Body: { lat, lng }
 */
router.put("/depot", requireAdmin, async (req, res) => {
  try {
    const { lat, lng } = req.body || {};
    const parseCoordinate = (value) => typeof value === "number" || (typeof value === "string" && value.trim()) ? Number(value) : NaN;
    const cleanLat = parseCoordinate(lat);
    const cleanLng = parseCoordinate(lng);
    if (!Number.isFinite(cleanLat) || !Number.isFinite(cleanLng) || Math.abs(cleanLat) > 90 || Math.abs(cleanLng) > 180) {
      return res.status(400).json({ ok: false, error: "Valid latitude and longitude coordinates are required." });
    }

    const depotData = {
      lat: Number(cleanLat.toFixed(6)),
      lng: Number(cleanLng.toFixed(6)),
    };

    await setSystemSetting(
      "kimpc_depot_location",
      depotData,
      "Coordinates of KIMPC central office and machinery dispatch depot",
      req.admin?.email || "admin"
    );

    const { updateEnvFile } = require("../services/apiKeyManager");
    updateEnvFile({
      CUSTOM_DEPOT_LAT: String(depotData.lat),
      CUSTOM_DEPOT_LNG: String(depotData.lng),
    });

    res.json({
      ok: true,
      depot: await geoService.getEffectiveDepot(),
      message: "KIMPC Office / Motor Pool Depot location updated successfully.",
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || "Failed to update depot location." });
  }
});

/**
 * POST /api/geo/depot/reset
 * Resets the KIMPC Office / Motor Pool Depot location to system default.
 */
router.post("/depot/reset", requireAdmin, async (req, res) => {
  try {
    await setSystemSetting(
      "kimpc_depot_location",
      null,
      "Reset KIMPC depot location to system default",
      req.admin?.email || "admin"
    );

    const { updateEnvFile } = require("../services/apiKeyManager");
    updateEnvFile({
      CUSTOM_DEPOT_NAME: "",
      CUSTOM_DEPOT_ADDRESS: "",
      CUSTOM_DEPOT_LAT: "",
      CUSTOM_DEPOT_LNG: "",
    });

    res.json({
      ok: true,
      depot: await geoService.getEffectiveDepot(),
      message: "KIMPC Office / Motor Pool Depot reset to system default.",
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message || "Failed to reset depot location." });
  }
});

/**
 * GET /api/geo/psgc/municipalities?provinceCode=101300000
 */
router.get("/psgc/municipalities", async (req, res) => {
  try { res.json({ ok: true, municipalities: await geoService.getMunicipalities(req.query.provinceCode) }); }
  catch (err) { res.status(502).json({ ok: false, error: err.message || "Failed to load municipalities." }); }
});

router.get("/psgc/barangays", async (req, res) => {
  try { res.json({ ok: true, barangays: await geoService.getBarangays(req.query.municipalityCode) }); }
  catch (err) { res.status(502).json({ ok: false, error: err.message || "Failed to load barangays." }); }
});

// M6: Authenticated only — these call paid third-party APIs.
router.get("/geocode", authenticate, async (req, res) => {
  try {
    const q = String(req.query.q || req.query.query || "").trim();
    if (q.length < 2) return res.status(400).json({ ok: false, error: "Please enter at least 2 characters to search." });
    res.json({ ok: true, results: await geoService.geocodeAddress(q) });
  } catch (err) { res.status(502).json({ ok: false, error: err.message || "Failed to search address." }); }
});

router.get("/reverse", authenticate, async (req, res) => {
  try { res.json({ ok: true, result: await geoService.reverseGeocode(req.query.lat, req.query.lng) }); }
  catch (err) { res.status(400).json({ ok: false, error: err.message || "Invalid coordinates." }); }
});

router.post("/route", authenticate, async (req, res) => {
  try { res.json(await geoService.calculateDeliveryRoute(req.body?.lat, req.body?.lng)); }
  catch (err) { res.status(400).json({ ok: false, error: err.message || "Failed to calculate delivery route." }); }
});

module.exports = router;
