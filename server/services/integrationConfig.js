/**
 * Active integration configuration store.
 *
 * One SystemSetting document per provider (key "integration.<provider>") holds:
 *   mode            "default" | "custom"
 *   version         incremented on every activation / switch; used for compare-and-swap
 *   custom          { field: "enc:v1:..." } encrypted custom values (null in default mode)
 *   previous        { values: "enc:v1:<json>", until } last active config, kept briefly so
 *                   sign-ins that started before a switch can still complete
 *   activatedAt / activatedBy, lastSuccessAt, lastSuccessSummary, lastTest
 *
 * Runtime services call getActiveConfig()/getActiveConfigSync(); only a successful provider
 * test (see integrationRoutes.js) or an explicit "Use Default" changes what they receive.
 */
const SystemSetting = require("../models/SystemSetting");
const secretBox = require("./secretBox");
const registry = require("./integrationRegistry");

const KEY_PREFIX = "integration.";
const CACHE_TTL_MS = 5000;
const PREVIOUS_GRACE_MS = 15 * 60 * 1000;

// Legacy process.env names that older code paths read; kept in sync with the active config.
const ENV_SYNC = {
  google: { clientId: "GOOGLE_CLIENT_ID", clientSecret: "GOOGLE_CLIENT_SECRET" },
  facebook: { appId: "FACEBOOK_APP_ID", appSecret: "FACEBOOK_APP_SECRET" },
  recaptcha: { siteKey: "RECAPTCHA_SITE_KEY", secretKey: "RECAPTCHA_SECRET_KEY" },
  weather: { apiKey: "WEATHER_API_KEY" },
  ors: { apiKey: "ORS_API_KEY" },
  ocrSpace: { apiKey: "OCR_SPACE_API_KEY" },
  oneSignal: { appId: "ONESIGNAL_APP_ID", restApiKey: "ONESIGNAL_REST_API_KEY" },
  cloudinary: { cloudName: "CLOUDINARY_CLOUD_NAME", apiKey: "CLOUDINARY_API_KEY", apiSecret: "CLOUDINARY_API_SECRET" },
  email: { user: "SMTP_USER", pass: "SMTP_PASS", from: "SMTP_FROM" },
  calendar: { clientId: "GOOGLE_CALENDAR_CLIENT_ID", clientSecret: "GOOGLE_CALENDAR_CLIENT_SECRET", redirectUri: "GOOGLE_CALENDAR_REDIRECT_URI" },
};

const cache = new Map(); // provider -> { state, loadedAt }
const locks = new Map(); // provider -> Promise chain

class VersionConflictError extends Error {
  constructor(message = "The integration settings were changed by someone else. Reload and test again.") {
    super(message);
    this.code = "VERSION_CONFLICT";
  }
}

function settingKey(id) {
  return `${KEY_PREFIX}${id}`;
}

function assertProvider(id) {
  if (!registry.getProvider(id)) throw new Error(`Unknown integration provider: ${id}`);
}

/** Serializes state changes for one provider inside this process (DB CAS covers multiple processes). */
function withProviderLock(id, fn) {
  const prev = locks.get(id) || Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  locks.set(id, run.finally(() => {
    if (locks.get(id) === run) locks.delete(id);
  }));
  return run;
}

function plainState(doc) {
  return doc ? JSON.parse(JSON.stringify(doc.value)) : null;
}

async function readLegacyValues(id) {
  const p = registry.getProvider(id);
  const found = {};
  for (const f of p.fields) {
    if (!f.legacyKey && !f.legacyEnv) continue;
    let v = "";
    if (f.legacyKey) {
      const doc = await SystemSetting.findOne({ key: f.legacyKey }).lean();
      if (typeof doc?.value === "string") v = doc.value.trim();
    }
    if (!v && f.legacyEnv) v = String(registry.BOOT_ENV[f.legacyEnv] || "").trim();
    if (v) found[f.name] = v;
  }
  return found;
}

async function removeLegacyStorage(id) {
  const p = registry.getProvider(id);
  const keys = p.fields.map((f) => f.legacyKey).filter(Boolean);
  if (keys.length) await SystemSetting.deleteMany({ key: { $in: keys } });
  const envKeys = p.fields.map((f) => f.legacyEnv).filter(Boolean);
  const blank = {};
  for (const k of envKeys) {
    if (String(registry.BOOT_ENV[k] || "").trim()) blank[k] = "";
    delete process.env[k];
  }
  if (Object.keys(blank).length) {
    // Lazy require: apiKeyManager depends on this module.
    require("./apiKeyManager").updateEnvFile(blank);
  }
}

/**
 * Loads the provider state, creating it on first use. Existing custom credentials from the
 * old storage (plaintext SystemSetting keys or CUSTOM_* .env entries) are migrated into the
 * encrypted record so the working configuration stays active.
 */
async function ensureState(id) {
  assertProvider(id);
  const key = settingKey(id);
  let doc = await SystemSetting.findOne({ key });
  if (doc) return plainState(doc);

  const legacy = await readLegacyValues(id);
  const hasLegacy = Object.keys(legacy).length > 0;
  const state = {
    mode: hasLegacy ? "custom" : "default",
    version: 1,
    custom: null,
    previous: null,
    activatedAt: hasLegacy ? new Date().toISOString() : null,
    activatedBy: hasLegacy ? "migration" : null,
    lastSuccessAt: null,
    lastSuccessSummary: null,
    lastTest: null,
    migratedFromLegacy: hasLegacy,
  };
  if (hasLegacy) {
    const defaults = registry.defaultValues(id);
    state.custom = {};
    for (const f of registry.getProvider(id).fields) {
      state.custom[f.name] = secretBox.encrypt(legacy[f.name] ?? defaults[f.name] ?? "");
    }
  }

  // Upsert with $setOnInsert so two concurrent first loads cannot both create a record.
  doc = await SystemSetting.findOneAndUpdate(
    { key },
    { $setOnInsert: { key, value: state, description: `Active ${registry.getProvider(id).label} configuration`, updatedBy: "system" } },
    { upsert: true, returnDocument: "after" }
  );
  if (hasLegacy) {
    await removeLegacyStorage(id);
    console.log(`[integrations] Migrated existing custom ${id} credentials into encrypted storage.`);
  }
  return plainState(doc);
}

async function getState(id, { fresh = false } = {}) {
  const hit = cache.get(id);
  if (!fresh && hit && Date.now() - hit.loadedAt < CACHE_TTL_MS) return hit.state;
  const state = await ensureState(id);
  setCache(id, state);
  return state;
}

function setCache(id, state) {
  cache.set(id, { state, loadedAt: Date.now() });
  syncProcessEnv(id, state);
}

function decryptCustom(id, state) {
  if (state?.mode !== "custom" || !state.custom) return null;
  const out = {};
  for (const f of registry.getProvider(id).fields) {
    const v = secretBox.decrypt(state.custom[f.name]);
    if (v === null) return null; // unreadable (key rotated / tampered) -> treat as unavailable
    out[f.name] = v;
  }
  return out;
}

function resolveActive(id, state) {
  const custom = decryptCustom(id, state);
  if (custom) return { mode: "custom", version: state.version, values: custom };
  return {
    mode: "default",
    version: state?.version || 0,
    values: registry.defaultValues(id),
    customUnreadable: state?.mode === "custom",
  };
}

async function getActiveConfig(id) {
  return resolveActive(id, await getState(id));
}

/** Synchronous read for code paths that cannot await (uses the last loaded state). */
function getActiveConfigSync(id) {
  assertProvider(id);
  return resolveActive(id, cache.get(id)?.state || null);
}

/** Previous active values, if the switch happened within the grace window. */
async function getPreviousConfig(id) {
  const state = await getState(id);
  const prev = state?.previous;
  if (!prev?.values || !prev.until || new Date(prev.until).getTime() < Date.now()) return null;
  const json = secretBox.decrypt(prev.values);
  if (!json) return null;
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

function syncProcessEnv(id, state) {
  const map = ENV_SYNC[id];
  if (!map) return;
  const { values } = resolveActive(id, state);
  for (const [field, envName] of Object.entries(map)) {
    process.env[envName] = values[field] || "";
  }
}

/**
 * Mirrors the active custom values into the CUSTOM_* lines of server/.env (blank in default mode),
 * as requested by the admins. MongoDB (encrypted) stays the source of truth: .env CUSTOM_* values
 * are never read back, so editing .env cannot bypass the provider test.
 * Set INTEGRATION_ENV_MIRROR=off to disable (the test suite does this).
 */
function mirrorToEnv(id, values) {
  if (process.env.INTEGRATION_ENV_MIRROR === "off") return;
  const { updateEnvFile } = require("./apiKeyManager"); // lazy: apiKeyManager depends on this module
  for (const f of registry.getProvider(id).fields) {
    if (!f.legacyEnv) continue;
    const value = values ? String(values[f.name] ?? "") : "";
    // updateEnvFile refuses quotes/backslashes/newlines (e.g. a "Name" <email> sender); skip those keys.
    if (!updateEnvFile({ [f.legacyEnv]: value })) {
      console.warn(`[integrations] Could not write ${f.legacyEnv} to .env (value not representable); MongoDB copy is still active.`);
    }
  }
}

async function casUpdate(id, expectedVersion, mutate) {
  const current = await getState(id, { fresh: true });
  if (Number(expectedVersion) !== Number(current.version)) throw new VersionConflictError();
  const active = resolveActive(id, current);
  const next = mutate(current, active);
  next.version = current.version + 1;
  next.previous = {
    values: secretBox.encrypt(JSON.stringify(active.values)),
    mode: active.mode,
    until: new Date(Date.now() + PREVIOUS_GRACE_MS).toISOString(),
  };
  const doc = await SystemSetting.findOneAndUpdate(
    { key: settingKey(id), "value.version": current.version },
    { $set: { value: next, updatedBy: next.activatedBy || "admin" } },
    { returnDocument: "after" }
  );
  if (!doc) throw new VersionConflictError();
  const state = plainState(doc);
  setCache(id, state);
  return state;
}

/** Makes tested custom values active. Caller must have verified the test result. */
function activateCustom(id, { values, expectedVersion, actor, testSummary }) {
  return withProviderLock(id, () =>
    casUpdate(id, expectedVersion, (current) => {
      const custom = {};
      for (const f of registry.getProvider(id).fields) custom[f.name] = secretBox.encrypt(values[f.name] ?? "");
      const now = new Date().toISOString();
      return {
        ...current,
        mode: "custom",
        custom,
        activatedAt: now,
        activatedBy: actor,
        lastSuccessAt: now,
        lastSuccessSummary: testSummary || null,
        migratedFromLegacy: false,
      };
    }).then((state) => {
      mirrorToEnv(id, values);
      return state;
    })
  );
}

function switchToDefault(id, { expectedVersion, actor }) {
  return withProviderLock(id, () =>
    casUpdate(id, expectedVersion, (current) => ({
      ...current,
      mode: "default",
      custom: null,
      activatedAt: new Date().toISOString(),
      activatedBy: actor,
      lastSuccessAt: null,
      lastSuccessSummary: null,
      migratedFromLegacy: false,
    })).then((state) => {
      mirrorToEnv(id, null);
      return state;
    })
  );
}

/** Records the outcome of the latest test without touching the active configuration. */
async function recordTest(id, lastTest) {
  const doc = await SystemSetting.findOneAndUpdate(
    { key: settingKey(id) },
    { $set: { "value.lastTest": lastTest } },
    { returnDocument: "after" }
  );
  if (doc) setCache(id, plainState(doc));
}

function mask(value) {
  const s = String(value || "");
  if (!s) return "";
  if (s.length <= 8) return "••••••••";
  return `••••••••${s.slice(-4)}`;
}

/** Admin-facing view. Secrets are masked; never returns plaintext secret values. */
async function publicState(id) {
  const p = registry.getProvider(id);
  const state = await getState(id);
  const active = resolveActive(id, state);
  const defaults = registry.defaultValues(id);
  const view = (vals) => {
    const out = {};
    for (const f of p.fields) out[f.name] = f.secret ? mask(vals[f.name]) : String(vals[f.name] || "");
    return out;
  };
  const customValues = decryptCustom(id, state);
  return {
    provider: id,
    label: p.label,
    testKind: p.testKind,
    testSummary: p.testSummary,
    fields: p.fields.map((f) => ({
      name: f.name,
      label: f.label,
      secret: Boolean(f.secret),
      required: Boolean(f.required),
      hasCustomValue: Boolean(customValues?.[f.name]),
    })),
    mode: active.mode,
    customUnreadable: Boolean(active.customUnreadable),
    version: state.version,
    active: view(active.values),
    defaults: view(defaults),
    defaultsConfigured: p.fields.filter((f) => f.required).every((f) => Boolean(defaults[f.name])),
    custom: customValues ? view(customValues) : null,
    activatedAt: state.activatedAt,
    activatedBy: state.activatedBy,
    lastSuccessAt: state.lastSuccessAt,
    lastSuccessSummary: state.lastSuccessSummary,
    lastTest: state.lastTest,
    migratedFromLegacy: Boolean(state.migratedFromLegacy),
  };
}

/** Loads every provider at startup (runs legacy migration, syncs process.env, and mirrors active custom keys to .env). */
async function loadAll() {
  for (const id of registry.PROVIDER_IDS) {
    try {
      const state = await getState(id, { fresh: true });
      if (state?.mode === "custom") {
        const custom = decryptCustom(id, state);
        if (custom) mirrorToEnv(id, custom);
      }
    } catch (err) {
      console.error(`[integrations] Could not load ${id} configuration:`, err.message);
    }
  }
}

module.exports = {
  VersionConflictError,
  ensureState,
  getState,
  getActiveConfig,
  getActiveConfigSync,
  getPreviousConfig,
  activateCustom,
  switchToDefault,
  recordTest,
  publicState,
  loadAll,
  withProviderLock,
  _clearCache: () => cache.clear(),
};
