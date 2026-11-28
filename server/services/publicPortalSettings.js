const SystemSetting = require("../models/SystemSetting");

const sections = {
  organization: [
    ["name", "Cooperative name", 120],
    ["cdaRegistration", "CDA registration number", 100],
    ["address", "Office address", 300],
    ["phone", "Contact number", 40, "tel"],
    ["email", "Official email", 254, "email"],
    ["description", "Organization description", 1200, "textarea"],
    ["hours", "Business hours", 200],
  ],
  branding: [
    ["systemName", "System name", 80],
    ["loginLogo", "System logo", 1000, "url"],
    ["favicon", "Favicon URL", 1000, "url"],
  ],
  website: [
    ["heroTitle", "Sign-in heading", 100],
    ["announcement", "Website announcement", 500, "textarea"],
    ["footer", "Footer text", 250],
    ["bylaws", "Cooperative bylaws", 12000, "textarea"],
    ["policy", "Cooperative policies", 12000, "textarea"],
    ["steps", "How it works", 10, "steps"],
    ["benefits", "Cooperative benefits", 10, "benefits"],
  ],
};

const settingKey = (section) => `public_portal_${section}`;

function isImageData(value) {
  if (typeof value !== "string" || value.length > 350000) return false;
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z\d+/]+={0,2})$/.exec(value);
  if (!match) return false;
  const signature = Buffer.from(match[2].slice(0, 12), "base64").toString("hex");
  return match[1] === "png" ? signature.startsWith("89504e470d0a1a0a") : signature.startsWith("ffd8ff");
}

function validateSection(section, input, { allowMissing = false } = {}) {
  if (!Object.hasOwn(sections, section) || !input || typeof input !== "object" || Array.isArray(input)) return null;
  const fields = sections[section];
  if (Object.keys(input).some((key) => !fields.some(([field]) => field === key))) return null;
  const result = {};
  for (const [key, , max, type] of fields) {
    if (!Object.hasOwn(input, key) && allowMissing) continue;
    if (type === "steps" || type === "benefits") {
      const items = input[key];
      if (!Array.isArray(items) || items.length > max) return null;
      const cleanItems = items.map((item) => {
        if (!item || typeof item.title !== "string" || typeof item.text !== "string") return null;
        const title = item.title.trim();
        const text = item.text.trim();
        if (!title || title.length > 100 || !text || text.length > 600) return null;
        if (type === "steps") return { title, text };
        if (item.icon && !isImageData(item.icon) && !["tag", "operator", "live", "bell"].includes(item.icon)) return null;
        return { title, text, icon: item.icon || "" };
      });
      if (cleanItems.includes(null)) return null;
      result[key] = cleanItems;
      continue;
    }
    const value = Object.hasOwn(input, key) && typeof input[key] === "string" ? input[key].trim() : null;
    if (key === "loginLogo" && isImageData(value)) {
      result[key] = value;
      continue;
    }
    if (value === null || value.length > max) return null;
    if (value && type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return null;
    if (value && type === "tel" && !/^\+?[0-9 ()-]{5,39}$/.test(value)) return null;
    if (value && type === "url") {
      try {
        const url = new URL(value);
        if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
      } catch {
        return null;
      }
    }
    result[key] = value;
  }
  return result;
}

async function readPublicPortalSettings() {
  const keys = Object.keys(sections);
  const docs = await SystemSetting.find({ key: { $in: keys.map(settingKey) } }).select("key value").lean();
  return Object.fromEntries(keys.map((section) => [
    section,
    validateSection(section, docs.find(({ key }) => key === settingKey(section))?.value, { allowMissing: true }) || {},
  ]));
}

async function readSystemLogo() {
  const doc = await SystemSetting.findOne({ key: settingKey("branding") }).select("value").lean();
  return validateSection("branding", doc?.value, { allowMissing: true })?.loginLogo || "";
}

async function readUploadedLogo() {
  const logo = await readSystemLogo();
  if (!isImageData(logo)) return null;
  const [header, payload] = logo.split(",");
  return { mime: header.slice(5, -7), buffer: Buffer.from(payload, "base64") };
}

module.exports = { sections, settingKey, validateSection, readPublicPortalSettings, readSystemLogo, readUploadedLogo, isImageData };
