const express = require("express");
const router = express.Router();
const authenticate = require("../middleware/authenticate");

// All geo endpoints are used from signed-in pages only and spend third-party API quota.
router.use(authenticate);
const geoService = require("../services/geoService");
const { getSystemSetting } = require("../models/SystemSetting");
const { requireAdmin, setSystemSetting } = require("./routeHelpers");

/**
 * GET /api/geo/depot
 * Returns KIMPC Motor Pool coordinates and ORS routing availability.
 */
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
    console.error("[geo] depot update failed:", err.message);
    res.status(500).json({ ok: false, error: "Failed to update depot location." });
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
    console.error("[geo] depot reset failed:", err.message);
    res.status(500).json({ ok: false, error: "Failed to reset depot location." });
  }
});

/**
 * GET /api/geo/psgc/municipalities?provinceCode=101300000
 */
router.get("/psgc/municipalities", async (req, res) => {
  try {
    const municipalities = await geoService.getMunicipalities(req.query.provinceCode);
    res.json({ ok: true, municipalities });
  } catch (err) {
    console.error("[geo] PSGC municipalities failed:", err.message);
    res.status(502).json({ ok: false, error: "Failed to load municipalities." });
  }
});

/**
 * GET /api/geo/psgc/barangays?municipalityCode=101307000
 */
router.get("/psgc/barangays", async (req, res) => {
  try {
    const barangays = await geoService.getBarangays(req.query.municipalityCode);
    res.json({ ok: true, barangays });
  } catch (err) {
    console.error("[geo] PSGC barangays failed:", err.message);
    res.status(502).json({ ok: false, error: "Failed to load barangays." });
  }
});

/**
 * GET /api/geo/geocode?q=Ninoy+Aquino,+Kalilangan,+Bukidnon
 */
router.get("/locations", async (req, res) => {
  try {
    const q = String(req.query.q || "").trim();
    if (q.length < 2) {
      return res.status(400).json({ ok: false, error: "Please enter at least 2 characters to search." });
    }
    const results = await geoService.geocodeAddress(q);
    res.json({ ok: true, results });
  } catch (err) {
    console.error("[geo] address search failed:", err.message);
    res.status(502).json({ ok: false, error: "Failed to search address." });
  }
});

/**
 * GET /api/geo/reverse?lat=7.82&lng=124.73
 */
router.get("/addresses", async (req, res) => {
  try {
    const result = await geoService.reverseGeocode(req.query.lat, req.query.lng);
    res.json({ ok: true, result });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || "Invalid coordinates." });
  }
});

/**
 * POST /api/geo/route
 * Body: { lat, lng }
 */
router.post("/routes", async (req, res) => {
  try {
    const { lat, lng } = req.body || {};
    const route = await geoService.calculateDeliveryRoute(lat, lng);
    res.json(route);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || "Failed to calculate delivery route." });
  }
});

module.exports = router;
