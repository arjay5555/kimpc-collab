const cloudinary = require("cloudinary").v2;
const fs = require("fs");
const path = require("path");
const SystemSetting = require("../models/SystemSetting");
const { getEffectiveCloudinaryKeys } = require("./apiKeyManager");

// Configure Cloudinary with effective credentials
function initCloudinary(creds) {
  if (creds && creds.cloudName && creds.apiKey && creds.apiSecret) {
    cloudinary.config({
      cloud_name: creds.cloudName,
      api_key: creds.apiKey,
      api_secret: creds.apiSecret,
      secure: true,
    });
    return true;
  }
  return false;
}

/**
 * Checks if Cloudinary credentials are fully configured
 */
function isConfigured() {
  const name = process.env.CUSTOM_CLOUDINARY_CLOUD_NAME || process.env.DEFAULT_CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME;
  const key = process.env.CUSTOM_CLOUDINARY_API_KEY || process.env.DEFAULT_CLOUDINARY_API_KEY || process.env.CLOUDINARY_API_KEY;
  const sec = process.env.CUSTOM_CLOUDINARY_API_SECRET || process.env.DEFAULT_CLOUDINARY_API_SECRET || process.env.CLOUDINARY_API_SECRET;
  return Boolean(name && key && sec);
}

/**
 * Uploads an image (base64 string, data URI, or file path) to Cloudinary.
 * Falls back to local disk storage if Cloudinary is not configured or fails.
 *
 * @param {string|Buffer} imageInput - Base64 data URI ("data:image/..."), raw base64, or file path
 * @param {Object} options - Upload options (folder, filename, tags, etc.)
 * @returns {Promise<{ ok: boolean, url: string, publicId?: string, provider: string, error?: string }>}
 */
async function uploadImage(imageInput, options = {}) {
  if (!imageInput) {
    throw new Error("No image data provided for upload.");
  }

  // Check system setting toggle
  let cloudinaryEnabled = true;
  try {
    const settingDoc = await SystemSetting.findOne({ key: "cloudinaryEnabled" });
    if (settingDoc && settingDoc.value === false) {
      cloudinaryEnabled = false;
    }
  } catch (err) {
    // default true
  }

  const creds = await getEffectiveCloudinaryKeys();
  const folder = options.folder || "kimpc";
  const canUseCloudinary = cloudinaryEnabled && initCloudinary(creds);

  if (canUseCloudinary) {
    try {
      // Cloudinary supports direct base64 data URIs ("data:image/jpeg;base64,...") and URLs
      let uploadTarget = imageInput;

      // If buffer, convert to base64 data URI
      if (Buffer.isBuffer(imageInput)) {
        uploadTarget = `data:image/jpeg;base64,${imageInput.toString("base64")}`;
      } else if (typeof imageInput === "string" && !imageInput.startsWith("data:") && !imageInput.startsWith("http")) {
        // Raw base64 string
        uploadTarget = `data:image/jpeg;base64,${imageInput}`;
      }

      const uploadResult = await cloudinary.uploader.upload(uploadTarget, {
        folder,
        resource_type: "image",
        transformation: options.transformation || [
          { quality: "auto:good", fetch_format: "auto" }
        ],
        tags: options.tags || ["kimpc"],
      });

      return {
        ok: true,
        url: uploadResult.secure_url,
        publicId: uploadResult.public_id,
        provider: "cloudinary",
        format: uploadResult.format,
        width: uploadResult.width,
        height: uploadResult.height,
      };
    } catch (err) {
      console.warn("⚠️ Cloudinary upload encountered an error, falling back to local storage:", err.message);
    }
  } else if (!cloudinaryEnabled) {
    console.log("ℹ️ Cloudinary media storage is disabled in System Settings. Storing uploaded file locally in /uploads directory.");
  } else {
    console.warn("⚠️ CLOUDINARY_CLOUD_NAME is not set. Storing uploaded file locally in /uploads directory.");
  }

  // Graceful local fallback if Cloudinary is unconfigured or fails
  try {
    const uploadsDir = path.join(__dirname, "..", "uploads");
    if (!fs.existsSync(uploadsDir)) {
      fs.mkdirSync(uploadsDir, { recursive: true });
    }

    // H3: Validate MIME type and magic bytes; never store attacker-chosen extensions.
    const ALLOWED_MIME = { jpeg: "jpg", jpg: "jpg", png: "png", webp: "webp", gif: "gif" };
    const MAGIC = {
      jpg:  [0xFF, 0xD8, 0xFF],
      png:  [0x89, 0x50, 0x4E, 0x47],
      webp: [0x52, 0x49, 0x46, 0x46],  // RIFF
      gif:  [0x47, 0x49, 0x46],
    };
    const MAX_BYTES = 5 * 1024 * 1024; // 5 MB

    let buffer;
    let ext = "jpg";

    if (Buffer.isBuffer(imageInput)) {
      buffer = imageInput;
    } else if (typeof imageInput === "string") {
      const match = imageInput.match(/^data:image\/([a-zA-Z0-9+]+);base64,(.+)$/);
      if (match) {
        const mimeSubtype = match[1].toLowerCase();
        if (!ALLOWED_MIME[mimeSubtype]) {
          throw Object.assign(new Error(`Image type "${mimeSubtype}" is not allowed. Use JPEG, PNG, WebP or GIF.`), { status: 400 });
        }
        ext = ALLOWED_MIME[mimeSubtype];
        buffer = Buffer.from(match[2], "base64");
      } else {
        buffer = Buffer.from(imageInput, "base64");
      }
    }

    if (!buffer || buffer.length === 0) throw Object.assign(new Error("Empty image data."), { status: 400 });
    if (buffer.length > MAX_BYTES) throw Object.assign(new Error("Image exceeds the 5 MB size limit."), { status: 400 });

    // Verify magic bytes against the declared extension
    const magic = MAGIC[ext] || MAGIC.jpg;
    const matchesMagic = magic.every((b, i) => buffer[i] === b);
    // WebP additionally requires bytes 8-11 to be "WEBP"
    const isWebp = ext === "webp" && buffer.slice(8, 12).toString("ascii") === "WEBP";
    if (!matchesMagic || (ext === "webp" && !isWebp)) {
      throw Object.assign(new Error("Image file content does not match its declared type."), { status: 400 });
    }

    // Sanitize folder name to a known allowlist
    const ALLOWED_FOLDERS = ["kimpc", "avatars", "gcash", "machinery", "uploads", "receipts", "photos"];
    const safeFolder = ALLOWED_FOLDERS.includes(String(folder).toLowerCase()) ? String(folder).toLowerCase() : "uploads";
    const safeFilename = `${safeFolder}-${Date.now()}-${Math.floor(Math.random() * 10000)}.${ext}`;
    const targetPath = path.join(uploadsDir, safeFilename);
    fs.writeFileSync(targetPath, buffer);

    return {
      ok: true,
      url: `/uploads/${safeFilename}`,
      provider: "local",
    };
  } catch (localErr) {
    console.error("Local upload fallback failed:", localErr);
    if (localErr.status) throw localErr; // propagate 400s
    throw new Error("Failed to save image to both Cloudinary and local storage.");
  }
}

/**
 * Deletes an image from Cloudinary by its publicId
 */
async function deleteImage(publicId) {
  if (!publicId || !isConfigured()) return false;
  try {
    initCloudinary();
    const result = await cloudinary.uploader.destroy(publicId);
    return result.result === "ok";
  } catch (err) {
    console.warn("Failed to delete image from Cloudinary:", err.message);
    return false;
  }
}

module.exports = {
  uploadImage,
  deleteImage,
  isConfigured,
  cloudinary,
};

