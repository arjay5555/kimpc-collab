const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const cloudinary = require("cloudinary").v2;

// Load environment from server/.env
require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const cloudName = process.env.CUSTOM_CLOUDINARY_CLOUD_NAME || process.env.DEFAULT_CLOUDINARY_CLOUD_NAME || process.env.CLOUDINARY_CLOUD_NAME;
const apiKey = process.env.CUSTOM_CLOUDINARY_API_KEY || process.env.DEFAULT_CLOUDINARY_API_KEY || process.env.CLOUDINARY_API_KEY;
const apiSecret = process.env.CUSTOM_CLOUDINARY_API_SECRET || process.env.DEFAULT_CLOUDINARY_API_SECRET || process.env.CLOUDINARY_API_SECRET;

if (!cloudName || !apiKey || !apiSecret) {
  console.error("❌ Cloudinary credentials missing in server/.env");
  process.exit(1);
}

cloudinary.config({
  cloud_name: cloudName,
  api_key: apiKey,
  api_secret: apiSecret,
  secure: true,
});

const MachineryUnit = require("../models/MachineryUnit");
const Application = require("../models/Application");

async function migrate() {
  console.log("🔌 Connecting to MongoDB Atlas...");
  await mongoose.connect(process.env.MONGODB_URI);
  console.log("✅ MongoDB Connected.");

  const uploadsDir = path.join(__dirname, "..", "uploads");
  const cacheMap = new Map(); // local path -> cloudinary url

  async function uploadToCloudinary(localPathOrUrl) {
    if (!localPathOrUrl || typeof localPathOrUrl !== "string") return localPathOrUrl;
    if (localPathOrUrl.startsWith("http://") || localPathOrUrl.startsWith("https://")) {
      return localPathOrUrl; // already external / cloud URL
    }

    if (cacheMap.has(localPathOrUrl)) {
      return cacheMap.get(localPathOrUrl);
    }

    const cleanFilename = path.basename(localPathOrUrl);
    const fullLocalPath = path.join(uploadsDir, cleanFilename);

    if (!fs.existsSync(fullLocalPath)) {
      console.warn(`⚠️ Local file not found on disk: ${fullLocalPath}`);
      return localPathOrUrl;
    }

    console.log(`☁️ Uploading to Cloudinary: ${cleanFilename}...`);
    try {
      const res = await cloudinary.uploader.upload(fullLocalPath, {
        folder: "kimpc/machinery",
        resource_type: "image",
      });
      console.log(`✅ Uploaded ${cleanFilename} -> ${res.secure_url}`);
      cacheMap.set(localPathOrUrl, res.secure_url);
      return res.secure_url;
    } catch (err) {
      console.error(`❌ Failed to upload ${cleanFilename}:`, err.message);
      return localPathOrUrl;
    }
  }

  // 1. Migrate Machinery Units
  const units = await MachineryUnit.find({});
  console.log(`\n🚜 Checking ${units.length} machinery units...`);

  for (const unit of units) {
    let updated = false;

    // Check main imageUrl
    if (unit.imageUrl && !unit.imageUrl.startsWith("http")) {
      const newUrl = await uploadToCloudinary(unit.imageUrl);
      if (newUrl !== unit.imageUrl) {
        unit.imageUrl = newUrl;
        updated = true;
      }
    }

    // Check photos array
    if (Array.isArray(unit.photos) && unit.photos.length > 0) {
      const newPhotos = [];
      for (const p of unit.photos) {
        const cUrl = await uploadToCloudinary(p);
        newPhotos.push(cUrl);
        if (cUrl !== p) updated = true;
      }
      unit.photos = newPhotos;
      if (!unit.imageUrl && newPhotos[0]) {
        unit.imageUrl = newPhotos[0];
        updated = true;
      }
    }

    if (updated) {
      await unit.save();
      console.log(`💾 Saved updated Cloudinary URLs for unit: ${unit.unitId} (${unit.name})`);
    } else {
      console.log(`ℹ️ Unit ${unit.unitId} already up-to-date or no changes.`);
    }
  }

  // 2. Migrate Applications / Bookings
  const apps = await Application.find({ imageUrl: { $regex: "/uploads/" } });
  console.log(`\n📋 Checking ${apps.length} applications with /uploads/ image...`);

  for (const app of apps) {
    if (app.imageUrl && !app.imageUrl.startsWith("http")) {
      const newUrl = await uploadToCloudinary(app.imageUrl);
      if (newUrl !== app.imageUrl) {
        app.imageUrl = newUrl;
        await app.save();
        console.log(`💾 Saved updated Cloudinary URL for application: ${app.applicationId || app._id}`);
      }
    }
  }

  console.log("\n🎉 Migration completed successfully!");
  await mongoose.disconnect();
  process.exit(0);
}

migrate().catch((err) => {
  console.error("Migration fatal error:", err);
  process.exit(1);
});
