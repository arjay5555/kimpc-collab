const express = require("express");
const router = express.Router();
const ocrService = require("../services/ocrService");
const authenticate = require("../middleware/authenticate");

/**
 * POST /api/ocr/gcash — M6: requires authentication.
 */
router.post("/gcash", authenticate, async (req, res) => {
  try {
    const { imageDataUrl, imageUrl, expectedAmount, excludeApplicationId } = req.body || {};
    const callerRole = String(req.user?.role || "").toLowerCase();

    const result = await ocrService.scanGcashReceipt({
      imageDataUrl,
      imageUrl,
      expectedAmount,
      excludeApplicationId,
    });

    if (!result.ok) {
      const status = result.disabled ? 403 : result.unavailable ? 503 : 422;
      return res.status(status).json(result);
    }

    // M6: Don't expose duplicate-reference info to members (oracle risk).
    if (callerRole === "member") {
      const { isDuplicateReference: _d, ...safeResult } = result;
      return res.json(safeResult);
    }

    return res.json(result);
  } catch (err) {
    return res.status(500).json({ ok: false, error: "Failed to scan GCash receipt." });
  }
});

module.exports = router;

