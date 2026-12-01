import React, { useState, useEffect } from "react";
import AdminTablePagination from "../../components/AdminTablePagination";
import { useAdminTablePage } from "../../utils/adminTablePagination";
import { Link } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { api, getCachedApiData } from "../../services/api";
import AdminDashboardAnalytics from "./AdminDashboardAnalytics";
import AdminSidebar from "../../components/AdminSidebar";
import AdminTopbar from "../../components/AdminTopbar";
import PremiumIcon from "../../components/PremiumIcon";
import "../../styles/admin-kimpc.css";
import "./admin-dashboard.css";

const integrations = [
  { key: "googleLoginEnabled", label: "Google Sign-In", icon: "badge" },
  { key: "recaptchaEnabled", label: "Google reCAPTCHA", icon: "ready" },
  { key: "weatherEnabled", label: "Weather API", icon: "live" },
  { key: "oneSignalEnabled", label: "OneSignal Alerts", icon: "bell" },
  { key: "cloudinaryEnabled", label: "Cloudinary CDN", icon: "layers" },
];

export default function AdminDashboard() {
  const { user } = useAuth();
  const [stats, setStats] = useState(() => {
    const fleet = getCachedApiData("/machinery-units");
    const app = getCachedApiData("/applications");
    const accounts = getCachedApiData("/accounts");
    return {
      units: Array.isArray(fleet?.data) ? fleet.data : null,
      bookings: Array.isArray(app) ? app : null,
      accounts: Array.isArray(accounts) ? accounts : null,
    };
  });
  const [expenses, setExpenses] = useState(null);
  const [settings, setSettings] = useState(() => {
    const cachedCfg = getCachedApiData("/config");
    if (cachedCfg) {
      return {
        googleLoginEnabled: cachedCfg.googleLoginEnabled !== false,
        recaptchaEnabled: cachedCfg.recaptchaEnabled !== false,
        weatherEnabled: cachedCfg.weatherEnabled !== false,
        oneSignalEnabled: cachedCfg.oneSignalEnabled !== false,
        cloudinaryEnabled: cachedCfg.cloudinaryEnabled !== false,
      };
    }
    return {
      googleLoginEnabled: true,
      recaptchaEnabled: true,
      weatherEnabled: true,
      oneSignalEnabled: true,
      cloudinaryEnabled: true,
    };
  });
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState({ message: "", isError: false });
  const [recentLogs, setRecentLogs] = useState(() => {
    const cachedLogs = getCachedApiData("/admin/audit-logs?limit=50");
    return cachedLogs?.logs || (Array.isArray(cachedLogs) ? cachedLogs : []);
  });
  const [logFilterModule, setLogFilterModule] = useState("all");
  const [logSearchQuery, setLogSearchQuery] = useState("");
  const [selectedAuditLog, setSelectedAuditLog] = useState(null);
  const [isRefreshingAudit, setIsRefreshingAudit] = useState(false);

  const handleRefreshAuditDashboard = async () => {
    setIsRefreshingAudit(true);
    const { ok, data } = await api("/admin/audit-logs?limit=50");
    if (ok && data) {
      setRecentLogs(data.logs || (Array.isArray(data) ? data : []));
    }
    setTimeout(() => setIsRefreshingAudit(false), 650);
  };

  const getModuleBadgeStyle = (mod = "") => {
    const m = (mod || "").toLowerCase();
    if (m.includes("account")) return { bg: "#e0f2fe", text: "#0369a1", border: "#bae6fd" };
    if (m.includes("booking")) return { bg: "#dcfce7", text: "#15803d", border: "#bbf7d0" };
    if (m.includes("auth")) return { bg: "#f0fdf4", text: "#166534", border: "#bbf7d0" };
    if (m.includes("security") || m.includes("setting")) return { bg: "#fef3c7", text: "#b45309", border: "#fde68a" };
    if (m.includes("financial") || m.includes("payment")) return { bg: "#f3e8ff", text: "#7e22ce", border: "#e9d5ff" };
    if (m.includes("backup")) return { bg: "#ffe4e6", text: "#be123c", border: "#fecdd3" };
    if (m.includes("machin") || m.includes("fleet")) return { bg: "#cffafe", text: "#0e7490", border: "#a5f3fc" };
    if (m.includes("message")) return { bg: "#ede9fe", text: "#6d28d9", border: "#ddd6fe" };
    return { bg: "#f1f5f9", text: "#475569", border: "#e2e8f0" };
  };

  const getResultBadgeStyle = (res = "") => {
    const r = (res || "").toLowerCase();
    if (r === "success") return { bg: "#dcfce7", text: "#15803d", border: "#86efac" };
    if (r === "failed") return { bg: "#fee2e2", text: "#b91c1c", border: "#fca5a5" };
    if (r === "denied") return { bg: "#fef3c7", text: "#b45309", border: "#fde68a" };
    return { bg: "#f1f5f9", text: "#475569", border: "#cbd5e1" };
  };

  useEffect(() => {
    // Load config
    api("/config").then(({ ok, data }) => {
      if (ok && data) {
        setSettings({
          googleLoginEnabled: data.googleLoginEnabled !== false,
          recaptchaEnabled: data.recaptchaEnabled !== false,
          weatherEnabled: data.weatherEnabled !== false,
          oneSignalEnabled: data.oneSignalEnabled !== false,
          cloudinaryEnabled: data.cloudinaryEnabled !== false,
        });
      }
    });

    Promise.all([api("/machinery-units"), api("/applications"), api("/accounts"),
      api("/manager/expenses", { storeCache: false }),
    ]).then(([fleet, bookings, accounts, expenseRes]) => {
      setExpenses(expenseRes.ok && Array.isArray(expenseRes.data) ? expenseRes.data : null);
      setStats((previous) => ({
        units: fleet.ok && Array.isArray(fleet.data?.data) ? fleet.data.data : previous.units,
        bookings: bookings.ok && Array.isArray(bookings.data) ? bookings.data : previous.bookings,
        accounts: accounts.ok && Array.isArray(accounts.data) ? accounts.data : previous.accounts,
      }));
      setLoading(false);
    });

    // Load recent audit logs preview
    api("/admin/audit-logs?limit=50").then(({ ok, data }) => {
      if (ok && data) {
        const list = data.logs || (Array.isArray(data) ? data : []);
        setRecentLogs(list);
      }
    });
  }, []);

  const handleToggleGoogle = async () => {
    const nextState = !settings.googleLoginEnabled;
    setSettings((prev) => ({ ...prev, googleLoginEnabled: nextState }));
    const res = await api("/admin/settings/google-login", {
      method: "POST",
      body: { enabled: nextState },
    });
    if (!res.ok) {
      setFeedback({ message: "Failed to update Google login setting.", isError: true });
      setSettings((prev) => ({ ...prev, googleLoginEnabled: !nextState }));
    } else {
      setFeedback({ message: `Google login is now ${nextState ? "enabled" : "disabled"}.`, isError: false });
      setTimeout(() => setFeedback({ message: "", isError: false }), 4000);
    }
  };



  const handleToggleRecaptcha = async () => {
    const nextState = !settings.recaptchaEnabled;
    setSettings((prev) => ({ ...prev, recaptchaEnabled: nextState }));
    const res = await api("/admin/settings/recaptcha", {
      method: "POST",
      body: { enabled: nextState },
    });
    if (!res.ok) {
      setFeedback({ message: "Failed to update reCAPTCHA setting.", isError: true });
      setSettings((prev) => ({ ...prev, recaptchaEnabled: !nextState }));
    } else {
      setFeedback({
        message: `Google reCAPTCHA v2 is now ${nextState ? "enabled" : "disabled"}.`,
        isError: false,
      });
      setTimeout(() => setFeedback({ message: "", isError: false }), 4000);
    }
  };

  const handleToggleWeather = async () => {
    const nextState = settings.weatherEnabled === false ? true : false;
    setSettings((prev) => ({ ...prev, weatherEnabled: nextState }));
    const res = await api("/admin/settings/weather", {
      method: "POST",
      body: { enabled: nextState },
    });
    if (!res.ok) {
      setFeedback({ message: "Failed to update weather forecast setting.", isError: true });
      setSettings((prev) => ({ ...prev, weatherEnabled: !nextState }));
    } else {
      setFeedback({
        message: `Kalilangan weather forecast is now ${nextState ? "enabled" : "disabled"}.`,
        isError: false,
      });
      setTimeout(() => setFeedback({ message: "", isError: false }), 4000);
    }
  };

  const handleToggleOneSignal = async () => {
    const nextState = settings.oneSignalEnabled === false ? true : false;
    setSettings((prev) => ({ ...prev, oneSignalEnabled: nextState }));
    const res = await api("/admin/settings/onesignal", {
      method: "POST",
      body: { enabled: nextState },
    });
    if (!res.ok) {
      setFeedback({ message: "Failed to update OneSignal setting.", isError: true });
      setSettings((prev) => ({ ...prev, oneSignalEnabled: !nextState }));
    } else {
      setFeedback({
        message: `OneSignal Web Push notifications are now ${nextState ? "enabled" : "disabled"}.`,
        isError: false,
      });
      setTimeout(() => setFeedback({ message: "", isError: false }), 4000);
    }
  };

  const handleToggleCloudinary = async () => {
    const nextState = settings.cloudinaryEnabled === false ? true : false;
    setSettings((prev) => ({ ...prev, cloudinaryEnabled: nextState }));
    const res = await api("/admin/settings/cloudinary", {
      method: "POST",
      body: { enabled: nextState },
    });
    if (!res.ok) {
      setFeedback({ message: "Failed to update Cloudinary setting.", isError: true });
      setSettings((prev) => ({ ...prev, cloudinaryEnabled: !nextState }));
    } else {
      setFeedback({
        message: `Cloudinary media storage is now ${nextState ? "enabled" : "disabled (using local storage fallback)"}.`,
        isError: false,
      });
      setTimeout(() => setFeedback({ message: "", isError: false }), 4000);
    }
  };

  const refreshAll = () => {
    setLoading(true);
    Promise.all([
      api("/machinery-units", { skipCache: true }),
      api("/applications", { skipCache: true }),
      api("/accounts", { skipCache: true }),
      api("/admin/audit-logs?limit=50", { skipCache: true }),
      api("/manager/expenses", { storeCache: false }),
    ]).then(([fleetRes, appRes, accountRes, logRes, expenseRes]) => {
      setExpenses(expenseRes.ok && !expenseRes.isOffline && Array.isArray(expenseRes.data) ? expenseRes.data : null);
      if (fleetRes.ok && Array.isArray(fleetRes.data?.data)) {
        setStats((p) => ({ ...p, units: fleetRes.data.data }));
      }
      if (appRes.ok && Array.isArray(appRes.data)) {
        setStats((p) => ({ ...p, bookings: appRes.data }));
      }
      if (accountRes.ok && Array.isArray(accountRes.data)) {
        setStats((p) => ({ ...p, accounts: accountRes.data }));
      }
      if (logRes.ok && logRes.data) {
        const list = logRes.data.logs || (Array.isArray(logRes.data) ? logRes.data : []);
        setRecentLogs(list);
      }
      setLoading(false);
      const refreshed = fleetRes.ok && appRes.ok && accountRes.ok && logRes.ok;
      setFeedback({
        message: refreshed ? "Dashboard refreshed." : "Some dashboard data could not be refreshed.",
        isError: !refreshed,
      });
      setTimeout(() => setFeedback({ message: "", isError: false }), 3000);
    });
  };

  const filtered = recentLogs.filter((log) => {
    if (logFilterModule !== "all") {
      const mod = (log.module || "").toLowerCase();
      if (!mod.includes(logFilterModule.toLowerCase().split(" ")[0])) return false;
    }
    if (logSearchQuery.trim()) {
      const q = logSearchQuery.toLowerCase();
      const matchActor = (log.actorEmail || log.actorName || log.performedBy?.name || "").toLowerCase().includes(q);
      const matchAction = (log.action || "").toLowerCase().includes(q);
      const matchModule = (log.module || "").toLowerCase().includes(q);
      const matchRecord = (log.affectedRecord || "").toLowerCase().includes(q);
      const matchDetails = (log.details || "").toLowerCase().includes(q);
      if (!matchActor && !matchAction && !matchModule && !matchRecord && !matchDetails) return false;
    }
    return true;
  });

  const auditPage = useAdminTablePage(filtered, JSON.stringify([logFilterModule, logSearchQuery]));

  return (
    <div className="wz-dashboard-container">
      {/* ================= Left Navigation Sidebar ================= */}
      <AdminSidebar />

      {/* ================= Center Content Area ================= */}
      <main className="wz-content-wrapper admin-overview">
        {/* Top Header Bar with Settings, Notifications & Profile */}
        <AdminTopbar
          title="Admin dashboard"
          subtitle="KIMPC Machinery Portal"
          settings={settings}
          onToggleGoogle={handleToggleGoogle}
          onToggleRecaptcha={handleToggleRecaptcha}
          onToggleWeather={handleToggleWeather}
          onToggleOneSignal={handleToggleOneSignal}
          onToggleCloudinary={handleToggleCloudinary}
        />

        {/* Global Feedback Alert */}
        {feedback.message && (
          <div
            style={{
              padding: "12px 18px",
              marginBottom: "20px",
              borderRadius: "10px",
              background: feedback.isError ? "#fef2f2" : "#f0fdf4",
              border: `1px solid ${feedback.isError ? "#fca5a5" : "#86efac"}`,
              color: feedback.isError ? "#991b1b" : "#166534",
              fontSize: "0.86rem",
              fontWeight: 500,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <span>{feedback.message}</span>
            <button
              onClick={() => setFeedback({ message: "", isError: false })}
              type="button"
              aria-label="Dismiss dashboard message"
              style={{ background: "none", border: "none", color: "inherit", cursor: "pointer", fontWeight: 700 }}
            >
              ✕
            </button>
          </div>
        )}

        <AdminDashboardAnalytics
          name={user?.fullName}
          units={stats.units}
          bookings={stats.bookings}
          accounts={stats.accounts}
          expenses={expenses}
          loading={loading}
          onRefresh={refreshAll}
        />

        <div className="admin-overview-grid">
          <section className="admin-overview-panel" aria-labelledby="integrations-title">
            <div className="admin-overview-heading">
              <div>
                <h2 id="integrations-title">Security &amp; integrations</h2>
                <p>Sign-in, protection, and connected services.</p>
              </div>
              <Link className="admin-overview-link" to="/admin/integrations">
                Manage integrations <PremiumIcon name="arrow" size={16} />
              </Link>
            </div>
            <ul className="admin-overview-integrations">
              {integrations.map(({ key, label, icon }) => (
                <li key={key}>
                  <span className="admin-overview-item">
                    <span className="admin-overview-icon"><PremiumIcon name={icon} size={17} /></span>
                    {label}
                  </span>
                  <span className="admin-overview-status" data-enabled={settings[key] === true}>
                    {settings[key] ? "Enabled" : "Disabled"}
                  </span>
                </li>
              ))}
            </ul>
          </section>

        </div>

        <section className="admin-overview-audit" aria-labelledby="dashboard-audit-title">
          <div className="admin-overview-heading">
            <div>
              <h2 id="dashboard-audit-title">System audit logs</h2>
              <p>Recent activity across the cooperative portal.</p>
            </div>
            <Link className="admin-overview-link" to="/audit-logs">
              View full audit logs <PremiumIcon name="arrow" size={16} />
            </Link>
          </div>
          <div className="admin-overview-filters">
            <input
              type="search"
              aria-label="Search audit logs"
              placeholder="Search audit logs"
              value={logSearchQuery}
              onChange={(e) => setLogSearchQuery(e.target.value)}
            />
            <select
              aria-label="Filter audit logs by module"
              value={logFilterModule}
              onChange={(e) => setLogFilterModule(e.target.value)}
            >
              <option value="all">All modules</option>
              <option value="Accounts & Roles">Accounts &amp; Roles</option>
              <option value="Bookings">Bookings</option>
              <option value="Authentication">Authentication</option>
              <option value="Security Settings">Security Settings</option>
              <option value="Financial Policies">Financial Policies</option>
              <option value="Database Backups">Database Backups</option>
              <option value="Machinery Fleet">Machinery Fleet</option>
              <option value="Member Messages">Member Messages</option>
            </select>
            <button type="button" onClick={handleRefreshAuditDashboard} disabled={isRefreshingAudit}>
              {isRefreshingAudit ? "Refreshing…" : "Refresh logs"}
            </button>
          </div>

          <div className="wz-table-responsive admin-overview-table" role="region" aria-label="Recent audit events" tabIndex={0}>
            <table className="wz-table" style={{ width: "100%", tableLayout: "fixed", borderCollapse: "collapse" }}>
              <thead>
                <tr style={{ background: "var(--admin-inset)", borderBottom: "1px solid var(--admin-rule)" }}>
                  <th style={{ width: "13%", fontSize: "0.68rem", fontWeight: 700, padding: "8px 8px", color: "var(--admin-muted)", textTransform: "uppercase", letterSpacing: "0.02em" }}>Date &amp; Time</th>
                  <th style={{ width: "21%", fontSize: "0.68rem", fontWeight: 700, padding: "8px 8px", color: "var(--admin-muted)", textTransform: "uppercase", letterSpacing: "0.02em" }}>Performed By</th>
                  <th style={{ width: "15%", fontSize: "0.68rem", fontWeight: 700, padding: "8px 8px", color: "var(--admin-muted)", textTransform: "uppercase", letterSpacing: "0.02em" }}>Module</th>
                  <th style={{ width: "18%", fontSize: "0.68rem", fontWeight: 700, padding: "8px 8px", color: "var(--admin-muted)", textTransform: "uppercase", letterSpacing: "0.02em" }}>Action</th>
                  <th style={{ width: "19%", fontSize: "0.68rem", fontWeight: 700, padding: "8px 8px", color: "var(--admin-muted)", textTransform: "uppercase", letterSpacing: "0.02em" }}>Affected Record</th>
                  <th style={{ width: "8%", fontSize: "0.68rem", fontWeight: 700, padding: "8px 4px", textAlign: "center", color: "var(--admin-muted)", textTransform: "uppercase", letterSpacing: "0.02em" }}>Result</th>
                  <th style={{ width: "6%", fontSize: "0.68rem", fontWeight: 700, padding: "8px 4px", textAlign: "center", color: "var(--admin-muted)", textTransform: "uppercase", letterSpacing: "0.02em" }}>Details</th>
                </tr>
              </thead>
              <tbody>
                {(() => {
                  if (filtered.length === 0) {
                    return (
                      <tr>
                        <td colSpan="7" style={{ textAlign: "center", padding: "28px", color: "var(--admin-muted)", fontSize: "0.78rem" }}>
                          No audit log records found matching your filters.
                        </td>
                      </tr>
                    );
                  }

                  return auditPage.rows.map((log, index) => {
                    const modBadge = getModuleBadgeStyle(log.module);
                    const resBadge = getResultBadgeStyle(log.result || log.status);
                    const actorName = log.performedBy?.name || log.actorName || (log.actorEmail ? log.actorEmail.split("@")[0] : "System");
                    const actorEmail = log.performedBy?.email || log.actorEmail || "system";
                    const actorRole = log.performedBy?.role || log.actorRole || "admin";

                    const d = log.createdAt ? new Date(log.createdAt) : null;
                    const isValid = d && !isNaN(d.getTime());
                    const datePart = isValid
                      ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
                      : "Recently";
                    const timePart = isValid
                      ? d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })
                      : "";

                    return (
                      <tr
                        key={log._id || log.id || index}
                        style={{ borderBottom: "1px solid var(--admin-rule)", transition: "background 0.15s ease" }}
                      >
                        {/* 1. Date & Time (2 lines) */}
                        <td style={{ padding: "8px 8px", lineHeight: 1.2 }}>
                          <div style={{ color: "var(--admin-text)", fontWeight: 700, fontSize: "0.72rem", whiteSpace: "nowrap" }}>
                            {datePart}
                          </div>
                          {timePart && (
                            <div style={{ color: "var(--admin-muted)", fontSize: "0.66rem", fontWeight: 500, marginTop: "1px", whiteSpace: "nowrap" }}>
                              {timePart}
                            </div>
                          )}
                        </td>

                        {/* 2. Performed By */}
                        <td style={{ padding: "8px 8px" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                            <div
                              style={{
                                width: "22px",
                                height: "22px",
                                borderRadius: "50%",
                                background: actorRole === "admin" ? "#166534" : actorRole === "manager" ? "#0284c7" : "#0f172a",
                                color: "#ffffff",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                fontSize: "0.68rem",
                                fontWeight: 800,
                                flexShrink: 0,
                              }}
                            >
                              {(actorName || "S")[0].toUpperCase()}
                            </div>
                            <div style={{ lineHeight: 1.15, minWidth: 0, overflow: "hidden" }}>
                              <div style={{ fontWeight: 700, fontSize: "0.74rem", color: "var(--admin-text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={actorName}>
                                {actorName}
                              </div>
                              <div style={{ fontSize: "0.66rem", color: "var(--admin-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={actorEmail}>
                                <span style={{ textTransform: "capitalize", fontWeight: 600, color: actorRole === "admin" ? "#166534" : "#0284c7" }}>
                                  {actorRole}
                                </span>{" "}
                                • {actorEmail}
                              </div>
                            </div>
                          </div>
                        </td>

                        {/* 3. Module */}
                        <td style={{ padding: "8px 8px" }}>
                          <span
                            style={{
                              display: "inline-block",
                              padding: "2px 6px",
                              borderRadius: "4px",
                              fontSize: "0.66rem",
                              fontWeight: 700,
                              background: modBadge.bg,
                              color: modBadge.text,
                              border: `1px solid ${modBadge.border}`,
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                              maxWidth: "100%",
                            }}
                            title={log.module || "System"}
                          >
                            {log.module || "System"}
                          </span>
                        </td>

                        {/* 4. Action */}
                        <td style={{ padding: "8px 8px" }}>
                          <span
                            style={{
                              display: "inline-block",
                              padding: "2px 5px",
                              borderRadius: "4px",
                              fontFamily: "monospace",
                              fontSize: "0.66rem",
                              fontWeight: 700,
                              background: "#f1f5f9",
                              color: "#1e293b",
                              border: "1px solid var(--admin-rule)",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                              maxWidth: "100%",
                            }}
                            title={log.action}
                          >
                            {log.action}
                          </span>
                        </td>

                        {/* 5. Affected Record */}
                        <td style={{ padding: "8px 8px" }}>
                          <div
                            style={{
                              fontWeight: 600,
                              fontSize: "0.74rem",
                              color: "var(--admin-text)",
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                            title={log.affectedRecord || "—"}
                          >
                            {log.affectedRecord || "—"}
                          </div>
                        </td>

                        {/* 6. Result */}
                        <td style={{ textAlign: "center", padding: "8px 4px" }}>
                          <span
                            style={{
                              padding: "2px 6px",
                              borderRadius: "4px",
                              fontSize: "0.66rem",
                              fontWeight: 700,
                              background: resBadge.bg,
                              color: resBadge.text,
                              border: `1px solid ${resBadge.border}`,
                              display: "inline-block",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {log.result || log.status || "Success"}
                          </span>
                        </td>

                        {/* 7. Details (Clickable Icon) */}
                        <td style={{ textAlign: "center", padding: "6px 4px" }}>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setSelectedAuditLog(log);
                            }}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              justifyContent: "center",
                              width: "24px",
                              height: "24px",
                              borderRadius: "5px",
                              border: "1px solid #cbd5e1",
                              background: "var(--admin-panel)",
                              color: "#0284c7",
                              cursor: "pointer",
                              padding: 0,
                              transition: "all 0.15s ease",
                            }}
                            title="Click to view full event audit details"
                            aria-label="View Details"
                          >
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                              <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                              <circle cx="12" cy="12" r="3" />
                            </svg>
                          </button>
                        </td>
                      </tr>
                    );
                  });
                })()}
              </tbody>
            </table>
          </div>
          <AdminTablePagination label="Recent audit logs" {...auditPage} />
        </section>

        {/* Audit Log Record Detail Modal */}
        {selectedAuditLog && (
          <div
            className="wz-modal-overlay"
            style={{
              position: "fixed",
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              background: "rgba(15, 23, 42, 0.6)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              zIndex: 9999,
              padding: "16px",
            }}
            onClick={() => setSelectedAuditLog(null)}
          >
            <div
              style={{
                background: "var(--admin-panel)",
                borderRadius: "14px",
                maxWidth: "600px",
                width: "100%",
                padding: "24px",
                boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1)",
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
                <div>
                  <span
                    style={{
                      padding: "3px 9px",
                      borderRadius: "6px",
                      fontSize: "0.74rem",
                      fontWeight: 700,
                      background: getModuleBadgeStyle(selectedAuditLog.module).bg,
                      color: getModuleBadgeStyle(selectedAuditLog.module).text,
                      border: `1px solid ${getModuleBadgeStyle(selectedAuditLog.module).border}`,
                    }}
                  >
                    {selectedAuditLog.module || "System"}
                  </span>
                  <h3 style={{ margin: "8px 0 0", fontSize: "1.2rem", fontWeight: 800, color: "var(--admin-text)" }}>
                    Audit Event Details
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedAuditLog(null)}
                  style={{ background: "none", border: "none", fontSize: "1.4rem", cursor: "pointer", color: "#94a3b8" }}
                >
                  &times;
                </button>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginBottom: "16px" }}>
                <div style={{ padding: "10px", background: "var(--admin-inset)", borderRadius: "8px" }}>
                  <div style={{ fontSize: "0.72rem", color: "var(--admin-muted)", fontWeight: 600 }}>DATE &amp; TIME</div>
                  <div style={{ fontSize: "0.86rem", fontWeight: 700, color: "var(--admin-text)", marginTop: "2px" }}>
                    {selectedAuditLog.date || new Date(selectedAuditLog.createdAt).toLocaleString()}
                  </div>
                </div>

                <div style={{ padding: "10px", background: "var(--admin-inset)", borderRadius: "8px" }}>
                  <div style={{ fontSize: "0.72rem", color: "var(--admin-muted)", fontWeight: 600 }}>RESULT / STATUS</div>
                  <div style={{ fontSize: "0.86rem", fontWeight: 700, color: selectedAuditLog.result === "Success" ? "#166534" : "#dc2626", marginTop: "2px" }}>
                    {selectedAuditLog.result || selectedAuditLog.status || "Success"}
                  </div>
                </div>

                <div style={{ padding: "10px", background: "var(--admin-inset)", borderRadius: "8px" }}>
                  <div style={{ fontSize: "0.72rem", color: "var(--admin-muted)", fontWeight: 600 }}>PERFORMED BY</div>
                  <div style={{ fontSize: "0.86rem", fontWeight: 700, color: "var(--admin-text)", marginTop: "2px" }}>
                    {selectedAuditLog.performedBy?.name || selectedAuditLog.actorName || selectedAuditLog.actorEmail || "System"}
                  </div>
                  <div style={{ fontSize: "0.74rem", color: "var(--admin-muted)" }}>
                    Role: {selectedAuditLog.performedBy?.role || selectedAuditLog.actorRole || "admin"}
                  </div>
                </div>

                <div style={{ padding: "10px", background: "var(--admin-inset)", borderRadius: "8px" }}>
                  <div style={{ fontSize: "0.72rem", color: "var(--admin-muted)", fontWeight: 600 }}>AFFECTED RECORD</div>
                  <div style={{ fontSize: "0.86rem", fontWeight: 700, color: "var(--admin-text)", marginTop: "2px" }}>
                    {selectedAuditLog.affectedRecord || "—"}
                  </div>
                </div>
              </div>

              <div style={{ marginBottom: "16px" }}>
                <div style={{ fontSize: "0.75rem", color: "var(--admin-muted)", fontWeight: 700, marginBottom: "6px" }}>
                  ACTION &amp; HUMAN DETAILS
                </div>
                <div style={{ padding: "12px", background: "#f1f5f9", borderRadius: "8px", fontSize: "0.86rem", color: "#1e293b", lineHeight: 1.4 }}>
                  <strong>Action:</strong> <code style={{ fontFamily: "monospace", color: "#0284c7" }}>{selectedAuditLog.action}</code>
                  <div style={{ marginTop: "6px" }}>{selectedAuditLog.details}</div>
                  {selectedAuditLog.ip && (
                    <div style={{ fontSize: "0.74rem", color: "var(--admin-muted)", marginTop: "6px" }}>
                      Origin IP: {selectedAuditLog.ip}
                    </div>
                  )}
                </div>
              </div>

              {selectedAuditLog.rawDetails && typeof selectedAuditLog.rawDetails === "object" && (
                <div style={{ marginBottom: "16px" }}>
                  <div style={{ fontSize: "0.75rem", color: "var(--admin-muted)", fontWeight: 700, marginBottom: "6px" }}>
                    RAW PAYLOAD (JSON)
                  </div>
                  <pre
                    style={{
                      padding: "10px",
                      background: "#0f172a",
                      color: "#38bdf8",
                      borderRadius: "8px",
                      fontSize: "0.75rem",
                      overflowX: "auto",
                      maxHeight: "150px",
                    }}
                  >
                    {JSON.stringify(selectedAuditLog.rawDetails, null, 2)}
                  </pre>
                </div>
              )}

              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  type="button"
                  onClick={() => setSelectedAuditLog(null)}
                  style={{
                    padding: "8px 16px",
                    borderRadius: "8px",
                    border: "1px solid #cbd5e1",
                    background: "var(--admin-panel)",
                    color: "#334155",
                    fontWeight: 600,
                    fontSize: "0.82rem",
                    cursor: "pointer",
                  }}
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
