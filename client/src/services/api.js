function readAuthStorage(keys) {
  for (const key of keys) {
    const val = sessionStorage.getItem(key);
    if (val) return val;
  }
  for (const key of keys) {
    const val = localStorage.getItem(key);
    if (val) return val;
  }
  return "";
}

export function getSignedInEmail() {
  return readAuthStorage(["kimpc-member-email", "minders-member-email"]).trim().toLowerCase();
}

export function getSignedInRole() {
  return readAuthStorage(["kimpc-account-role", "minders-account-role"]) || "member";
}

export function getSignedInName() {
  return readAuthStorage(["kimpc-account-name", "minders-account-name"]);
}

function decodeJwtPayload(token) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

export function isTokenExpired(token) {
  if (!token) return false;
  const payload = decodeJwtPayload(token);
  if (!payload || typeof payload.exp !== "number") return false;
  return payload.exp * 1000 <= Date.now();
}

function getRawAuthTokens() {
  return [
    sessionStorage.getItem("kimpc-jwt-token"),
    sessionStorage.getItem("minders-jwt-token"),
    localStorage.getItem("kimpc-jwt-token"),
    localStorage.getItem("minders-jwt-token"),
    localStorage.getItem("token"),
  ].filter(Boolean);
}

export function getAuthToken() {
  const candidates = getRawAuthTokens();
  for (const candidate of candidates) {
    if (!isTokenExpired(candidate)) return candidate;
  }
  return "";
}

/**
 * Replaces the stored session token wherever one currently exists.
 * Used after a password change: the server revokes old tokens and returns a fresh one.
 */
export function replaceAuthToken(newToken) {
  if (!newToken) return;
  for (const store of [sessionStorage, localStorage]) {
    for (const key of ["kimpc-jwt-token", "minders-jwt-token", "token"]) {
      try {
        if (store.getItem(key)) store.setItem(key, newToken);
      } catch {
        /* storage unavailable */
      }
    }
  }
}

export function isAuthenticated() {
  const hasFlag =
    sessionStorage.getItem("kimpc-member-auth") === "true" ||
    sessionStorage.getItem("minders-member-auth") === "true" ||
    localStorage.getItem("kimpc-member-auth") === "true" ||
    localStorage.getItem("minders-member-auth") === "true";
  if (!hasFlag) return false;
  if (getRawAuthTokens().length > 0 && !getAuthToken()) return false;
  return true;
}

function notifyIfAuthRejected(path, status, tokenUsed, data) {
  // H7: also end the session when the stored token expired (request went out without one).
  // M18: a 403 for a suspended/archived account ends the session too.
  const accountDisabled = status === 403 && /suspended|archived/i.test(String(data?.error || ""));
  const sessionRejected = status === 401 && (tokenUsed || getRawAuthTokens().length > 0);
  if (!sessionRejected && !accountDisabled) return;
  const normalized = String(path || "").toLowerCase();
  if (
    normalized.startsWith("/sessions") ||
    normalized.startsWith("/registrations") ||
    normalized.startsWith("/verify") ||
    normalized.startsWith("/password-resets") ||
    normalized.startsWith("/auth/change-temp-password")
  ) {
    return;
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("kimpc:auth-expired", { detail: data || {} }));
  }
}

// --- Optimistic concurrency (409 VERSION_CONFLICT) ---
const reloadLatestHandlers = new Set();

/** Pages register how to replace their local copy with the server's latest; returns an unsubscribe fn. */
export function onReloadLatest(handler) {
  reloadLatestHandlers.add(handler);
  return () => reloadLatestHandlers.delete(handler);
}

/** Called by the conflict banner's "Reload latest" button. */
export function reloadLatest(conflict) {
  if (reloadLatestHandlers.size === 0) {
    window.location.reload();
    return;
  }
  reloadLatestHandlers.forEach((handler) => handler(conflict));
}

function notifyIfVersionConflict(path, status, data) {
  if (status !== 409 || data?.error !== "VERSION_CONFLICT") return false;
  handleMutationInvalidation(path);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("kimpc:version-conflict", { detail: { path, ...data } }));
  }
  return true;
}

export function getDashboardForRole(role) {
  if (role === "admin") return "/admin";
  if (role === "manager") return "/manager";
  return "/member";
}

// ================= SMART CACHE LAYER (0ms Navigation + Offline/Weak Signal Resilience) =================

// In-memory cache Map: preserves parsed objects directly for fastest lookup (0.01ms)
const memoryCache = new Map();
const SESSION_CACHE_PREFIX = "kimpc_cache_v1_";
const DEFAULT_TTL_MS = 60 * 1000; // 60 seconds fresh window
const pendingRequests = new Map(); // In-flight request deduplication map

function getCacheKey(path, method = "GET") {
  const normMethod = (method || "GET").toUpperCase();
  const token = getAuthToken();
  const email = getSignedInEmail();
  return `${normMethod}:${path}:${email || "guest"}:${token ? "auth" : "anon"}`;
}

function getCachedEntry(cacheKey) {
  // 1. Check in-memory Map first (instant)
  if (memoryCache.has(cacheKey)) {
    return memoryCache.get(cacheKey);
  }
  // 2. Check sessionStorage fallback (persists across page reloads/navigation in same session)
  try {
    const raw = sessionStorage.getItem(SESSION_CACHE_PREFIX + cacheKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      memoryCache.set(cacheKey, parsed);
      return parsed;
    }
  } catch (e) {
    // Ignore private browsing or quota limits
  }
  return null;
}

function setCachedEntry(cacheKey, data, status = 200, ttl = DEFAULT_TTL_MS) {
  const entry = {
    data,
    status,
    timestamp: Date.now(),
    ttl,
  };
  memoryCache.set(cacheKey, entry);
  try {
    sessionStorage.setItem(SESSION_CACHE_PREFIX + cacheKey, JSON.stringify(entry));
  } catch (e) {
    // Ignore private browsing or quota limits
  }
}

/**
 * Synchronously retrieves cached data for a given GET path.
 * Ideal for initializing React useState without showing a loading spinner.
 */
export function getCachedApiData(path) {
  const cacheKey = getCacheKey(path, "GET");
  const entry = getCachedEntry(cacheKey);
  return entry ? entry.data : null;
}

/**
 * Manually prime or update cached data.
 */
export function setCachedApiData(path, data, ttl = DEFAULT_TTL_MS) {
  const cacheKey = getCacheKey(path, "GET");
  setCachedEntry(cacheKey, data, 200, ttl);
}

/**
 * Invalidate cached entries matching a path pattern or substring.
 * If no pattern is provided, invalidates all cached GET entries.
 */
export function invalidateApiCache(pattern) {
  const keysToDel = [];
  for (const k of memoryCache.keys()) {
    if (!pattern || k.includes(pattern)) {
      keysToDel.push(k);
    }
  }
  keysToDel.forEach((k) => memoryCache.delete(k));

  try {
    const sessionKeys = Object.keys(sessionStorage);
    for (const sk of sessionKeys) {
      if (sk.startsWith(SESSION_CACHE_PREFIX)) {
        const sub = sk.substring(SESSION_CACHE_PREFIX.length);
        if (!pattern || sub.includes(pattern)) {
          sessionStorage.removeItem(sk);
        }
      }
    }
  } catch (e) {
    // Ignore
  }
}

/**
 * Completely wipe all API cache entries (e.g. on user logout).
 */
export function clearApiCache() {
  memoryCache.clear();
  try {
    const sessionKeys = Object.keys(sessionStorage);
    for (const sk of sessionKeys) {
      if (sk.startsWith(SESSION_CACHE_PREFIX)) {
        sessionStorage.removeItem(sk);
      }
    }
  } catch (e) {
    // Ignore
  }
}

/**
 * Handles automatic cache invalidation when a mutating request succeeds.
 */
function handleMutationInvalidation(path) {
  const p = path.toLowerCase();
  if (p.includes("/applications")) {
    invalidateApiCache("/applications");
    invalidateApiCache("/manager/stats");
    invalidateApiCache("/manager/income-summary");
    invalidateApiCache("/notifications");
  } else if (p.includes("/machinery-units")) {
    invalidateApiCache("/machinery-units");
    invalidateApiCache("/manager/stats");
  } else if (p.includes("/drivers")) {
    invalidateApiCache("/drivers");
    invalidateApiCache("/machinery-units");
  } else if (p.includes("/expenses") || p.includes("/financials")) {
    invalidateApiCache("/expenses");
    invalidateApiCache("/financials");
    invalidateApiCache("/manager/expenses");
    invalidateApiCache("/manager/income-summary");
    invalidateApiCache("/manager/stats");
  } else if (p.includes("/accounts") || p.includes("/permissions") || p.includes("/admin")) {
    invalidateApiCache("/accounts");
    invalidateApiCache("/admin");
    invalidateApiCache("/auth/me");
  } else if (p.includes("/notifications")) {
    invalidateApiCache("/notifications");
  } else if (p.includes("/messages")) {
    invalidateApiCache("/messages");
  } else if (p.includes("/member/")) {
    invalidateApiCache("/member/");
    invalidateApiCache("/accounts/");
  } else {
    // General mutation: invalidate generic cache entries to keep state clean
    invalidateApiCache();
  }
}

/**
 * Revalidates a cached endpoint quietly in the background without blocking the UI.
 */
function revalidateInBackground(path, cacheKey, ttl) {
  if (pendingRequests.has(cacheKey)) return;

  const bgPromise = (async () => {
    try {
      const headers = {};
      const token = getAuthToken();
      if (token) headers["Authorization"] = `Bearer ${token}`;
      const adminEmail = getSignedInEmail();
      if (adminEmail) headers["x-admin-email"] = adminEmail;

      const response = await fetch(`/api${path}`, {
        method: "GET",
        headers: Object.keys(headers).length ? headers : undefined,
      });

      if (response.ok) {
        const data = await response.json().catch(() => ({}));
        setCachedEntry(cacheKey, data, response.status, ttl);
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("kimpc:data-updated", { detail: { path, data } })
          );
        }
      } else {
        const errData = await response.json().catch(() => ({}));
        notifyIfAuthRejected(path, response.status, token, errData);
      }
    } catch (e) {
      // Keep existing cached data on background failure
    } finally {
      pendingRequests.delete(cacheKey);
    }
  })();

  pendingRequests.set(cacheKey, bgPromise);
}

/**
 * Main API request dispatcher with built-in SWR smart caching, deduplication, and weak signal resilience.
 */
export async function api(path, { method = "GET", body, skipCache = false, storeCache = true, ttl = DEFAULT_TTL_MS } = {}) {
  const normMethod = (method || "GET").toUpperCase();
  const cacheKey = getCacheKey(path, normMethod);

  // 1. For GET requests, check cache first (instant response for fast navigation)
  if (normMethod === "GET" && !skipCache && storeCache) {
    const cached = getCachedEntry(cacheKey);
    if (cached) {
      const age = Date.now() - cached.timestamp;
      const isFresh = age < (cached.ttl || ttl);

      if (isFresh) {
        // Return fresh cached data immediately (0ms wait)
        return { ok: true, status: cached.status || 200, data: cached.data, fromCache: true };
      }

      // If stale, return cached data immediately to keep UI fast & responsive,
      // and revalidate in background so fresh data syncs silently
      revalidateInBackground(path, cacheKey, ttl);
      return { ok: true, status: cached.status || 200, data: cached.data, fromCache: true, isStale: true };
    }
  }

  // 2. In-flight request deduplication for concurrent GETs (avoids duplicate requests on slow connections)
  if (normMethod === "GET" && pendingRequests.has(cacheKey)) {
    return pendingRequests.get(cacheKey);
  }

  const fetchPromise = (async () => {
    try {
      const headers = {};
      if (body) headers["Content-Type"] = "application/json";

      const token = getAuthToken();
      if (token) headers["Authorization"] = `Bearer ${token}`;

      const adminEmail = getSignedInEmail();
      if (adminEmail) headers["x-admin-email"] = adminEmail;

      const response = await fetch(`/api${path}`, {
        method: normMethod,
        headers: Object.keys(headers).length ? headers : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });

      let data = await response.json().catch(() => null);
      if (data === null || typeof data !== "object") {
        // Non-JSON body (e.g. dev proxy error page while the API server is down/restarting,
        // or an HTML gateway error). Surface a meaningful message instead of an empty object.
        data = response.ok
          ? {}
          : {
              error:
                response.status >= 500
                  ? `The server is unavailable or encountered an error (HTTP ${response.status}). Please try again in a moment.`
                  : `Request failed (HTTP ${response.status}).`,
            };
      }
      notifyIfAuthRejected(path, response.status, token, data);
      const isConflict = notifyIfVersionConflict(path, response.status, data);
      const result = isConflict
        ? // Existing screens show data.error, so give them the readable message and keep the code + latest doc.
          { ok: false, status: 409, conflict: data, data: { ...data, code: data.error, error: data.message } }
        : { ok: response.ok, status: response.status, data };

      if (normMethod === "GET" && response.ok && storeCache) {
        setCachedEntry(cacheKey, data, response.status, ttl);
      } else if (normMethod !== "GET" && response.ok) {
        handleMutationInvalidation(path);
      }

      return result;
    } catch (err) {
      // 3. Weak signal / Offline resilience:
      // If network fails (e.g. disconnected or weak mobile signal in Bukidnon),
      // fall back to whatever cached data exists so user never sees a broken screen.
      if (normMethod === "GET" && storeCache) {
        const fallbackCached = getCachedEntry(cacheKey);
        if (fallbackCached) {
          return {
            ok: true,
            status: fallbackCached.status || 200,
            data: fallbackCached.data,
            fromCache: true,
            isOffline: true,
          };
        }
      }

      return {
        ok: false,
        status: 0,
        data: { error: "Cannot reach the server. Please check your connection and try again." },
      };
    } finally {
      pendingRequests.delete(cacheKey);
    }
  })();

  if (normMethod === "GET") {
    pendingRequests.set(cacheKey, fetchPromise);
  }

  return fetchPromise;
}
