const express = require("express");
const router = express.Router();
const geoService = require("../services/geoService");
const { getSystemSetting } = require("../models/SystemSetting");
const authenticate = require("../middleware/authenticate");

// Public: used by registration and settings forms before login.
router.get("/depot", async (req, res) => {
  try {
    const orsEnabled = Boolean(await getSystemSetting("orsEnabled", true));
    res.json({ ok: true, depot: geoService.KIMPC_DEPOT, orsEnabled, defaultProvinceCode: geoService.BUKIDNON_PROVINCE_CODE, defaultMunicipalityCode: geoService.KALILANGAN_MUNICIPALITY_CODE });
  } catch { res.status(500).json({ ok: false, error: "Failed to load depot configuration." }); }
});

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
