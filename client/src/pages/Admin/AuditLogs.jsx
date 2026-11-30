import { downloadReportCsv } from "../../utils/adminReportExport";
import React, { useState, useEffect, useMemo, useRef } from "react";
import AdminTablePagination from "../../components/AdminTablePagination";
import { useAdminTablePage } from "../../utils/adminTablePagination";
import { api } from "../../services/api";
import AdminSidebar from "../../components/AdminSidebar";
import AdminTopbar from "../../components/AdminTopbar";
import ManagerSidebar from "../../components/ManagerSidebar";
import ManagerTopbar from "../../components/ManagerTopbar";
import { useAuth } from "../../context/AuthContext";
import { auditActionLabel } from "../../utils/auditActionLabel";
import "../../styles/admin-kimpc.css";
import "./audit-trail.css";

function AuditEntryDetails({ entry, onClose }) {
  const dialog = useRef(null);
  useEffect(() => {
    dialog.current.showModal();
  }, []);

  const action = auditActionLabel(entry.action);
  const date = new Date(entry.createdAt || entry.timestamp || "");
  const hasDate = !Number.isNaN(date.getTime());
  const fields = [
    ["Date", hasDate ? date.toLocaleDateString("en-US", { dateStyle: "long" }) : entry.date],
    ["Time", hasDate ? date.toLocaleTimeString("en-US", { timeStyle: "medium" }) : null],
    ["Name", entry.performedBy?.name || entry.actorName || "System"],
    ["Email", entry.performedBy?.email || entry.actorEmail],
    ["Role", entry.performedBy?.role || entry.actorRole],
    ["System area", entry.module],
    ["Record involved", entry.affectedRecord],
    ["IP address", entry.ip],
    ["Original event code", entry.action],
  ];
  const rawFields = entry.rawDetails && typeof entry.rawDetails === "object" ? Object.entries(entry.rawDetails) : [];

  return (
    <dialog ref={dialog} className="wz-audit-dialog" aria-labelledby="audit-entry-title" onClose={onClose}>
      <header className="wz-audit-dialog-header">
        <div>
          <p>Audit entry</p>
          <h2 id="audit-entry-title">{action}</h2>
        </div>
        <button type="button" className="wz-audit-close" aria-label="Close audit entry" onClick={() => dialog.current.close()}>×</button>
      </header>
      <div className="wz-audit-dialog-body">
        <section className="wz-audit-event-summary" aria-label="What happened">
          <strong>{entry.result || entry.status || "Unknown result"}</strong>
          <p>{entry.details && entry.details !== "—" ? entry.details : "No additional description was recorded."}</p>
        </section>
        <dl className="wz-audit-detail-grid">
          {fields.map(([label, value]) => (
            <div key={label}><dt>{label}</dt><dd>{value || "Not recorded"}</dd></div>
          ))}
        </dl>
        {rawFields.length > 0 && (
          <details className="wz-audit-extra">
            <summary>Additional recorded information</summary>
            <dl className="wz-audit-detail-grid">
              {rawFields.map(([key, value]) => (
                <div key={key}>
                  <dt>{key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ")}</dt>
                  <dd>{value !== null && typeof value === "object" ? <pre>{JSON.stringify(value, null, 2)}</pre> : String(value ?? "Not recorded")}</dd>
                </div>
              ))}
            </dl>
          </details>
        )}
      </div>
      <footer className="wz-audit-dialog-footer">
        <button type="button" className="wz-audit-close" onClick={() => dialog.current.close()}>Close</button>
      </footer>
    </dialog>
  );
}

function readAuditRows(data) {
  const rows = Array.isArray(data) ? data : data?.logs;
  if (!Array.isArray(rows)) return null;
  const asText = (value) => typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
  return rows.filter((row) => row && typeof row === "object").map((row) => ({
    ...row,
    ...Object.fromEntries(["action", "module", "result", "status", "affectedRecord", "actorName",
      "actorEmail", "actorRole", "details", "ip", "date"].map((key) => [key, asText(row[key])])),
    performedBy: {
      name: asText(row.performedBy?.name),
      email: asText(row.performedBy?.email),
      role: asText(row.performedBy?.role),
    },
  }));
}

export default function AuditLogs() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const Sidebar = isAdmin ? AdminSidebar : ManagerSidebar;
  const Topbar = isAdmin ? AdminTopbar : ManagerTopbar;
  const auditPath = isAdmin ? "/admin/audit-logs" : "/manager/audit-logs";
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [filterModule, setFilterModule] = useState("all");
  const [filterResult, setFilterResult] = useState("all");
  const [archive, setArchive] = useState("current");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedAuditLog, setSelectedAuditLog] = useState(null);
  const [feedback, setFeedback] = useState({ message: "", isError: false });

  const requestId = useRef(0);
  const fetchLogs = async () => {
    const id = ++requestId.current;
    setLoadError(false);
    setIsRefreshing(true);
    try {
      const res = await api(`${auditPath}?limit=500&archive=${archive}`, { skipCache: true });
      const next = res.ok && !res.isOffline ? readAuditRows(res.data) : null;
      if (requestId.current !== id) return;
      setLogs(next ?? []);
      setLoadError(next === null);
    } catch {
      if (requestId.current === id) {
        setLogs([]);
        setLoadError(true);
      }
    } finally {
      if (requestId.current === id) {
        setLoading(false);
        setIsRefreshing(false);
      }
    }
  };

  useEffect(() => {
    setLoading(true);
    fetchLogs();
    return () => { requestId.current += 1; };
  }, [archive, auditPath, user?.email]);

  const getResultBadgeStyle = (res = "") => {
    const r = (res || "").toLowerCase();
    if (r === "success") return { bg: "#dcfce7", text: "#15803d", border: "#86efac" };
    if (r === "failed") return { bg: "#fee2e2", text: "#b91c1c", border: "#fca5a5" };
    if (r === "denied") return { bg: "#fef3c7", text: "#b45309", border: "#fde68a" };
    return { bg: "#f1f5f9", text: "#475569", border: "#cbd5e1" };
  };

  const filtered = useMemo(() => {
    return logs.filter((log) => {
      // Module filter
      if (filterModule !== "all") {
        const mod = (log.module || "").toLowerCase();
        if (mod !== filterModule.toLowerCase() && !mod.includes(filterModule.toLowerCase())) return false;
      }

      // Result / Status filter
      if (filterResult !== "all") {
        const res = (log.result || log.status || "").toLowerCase();
        if (res !== filterResult.toLowerCase()) return false;
      }

      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const userMatch = (
          (log.actorName || "") +
          " " +
          (log.actorEmail || "") +
          " " +
          (log.performedBy?.name || "") +
          " " +
          (log.performedBy?.email || "")
        )
          .toLowerCase()
          .includes(q);
        const actionMatch = (log.action || "").toLowerCase().includes(q) ||
          auditActionLabel(log.action).toLowerCase().includes(q);
        const moduleMatch = (log.module || "").toLowerCase().includes(q);
        const recordMatch = (log.affectedRecord || "").toLowerCase().includes(q);
        const detailsMatch = String(log.details || "").toLowerCase().includes(q);
        if (!userMatch && !actionMatch && !moduleMatch && !recordMatch && !detailsMatch) return false;
      }

      return true;
    });
  }, [logs, filterModule, filterResult, searchQuery]);

  // Metric counts
  const accountEvents = logs.filter((l) => (l.module || "").includes("Account")).length;
  const bookingEvents = logs.filter((l) => (l.module || "").includes("Booking")).length;
  const securityEvents = logs.filter((l) => (l.module || "").includes("Security") || (l.module || "").includes("Auth")).length;

  // Export to CSV
  const handleExportCSV = () => {
    if (filtered.length === 0) {
      alert("No logs to export matching current filters.");
      return;
    }

    const headers = ["Date & Time", "Performed By", "Email", "Role", "Module", "Action", "Affected Record", "Result", "Details", "IP"];
    const rows = filtered.map((l) => [
      l.date || (l.createdAt ? new Date(l.createdAt).toLocaleString() : ""),
      l.performedBy?.name || l.actorName || l.actorEmail || "System",
      l.performedBy?.email || l.actorEmail || "",
      l.performedBy?.role || l.actorRole || "admin",
      l.module || "System",
      l.action || "",
      (l.affectedRecord || ""),
      l.result || l.status || "Success",
      (l.details || ""),
      l.ip || "",
    ]);

    downloadReportCsv({ title: "KIMPC Audit Logs", scope: [], headers, rows });
  };

  // Purge / Clear all audit logs
  const handlePurgeLogs = async () => {
    if (!window.confirm("Archive all current audit logs? The records will be preserved.")) {
      return;
    }
    const res = await api("/admin/audit-logs", { method: "DELETE" });
    if (res.ok) {
      setFeedback({ message: "All audit logs successfully archived.", isError: false });
      fetchLogs();
      setTimeout(() => setFeedback({ message: "", isError: false }), 4000);
    } else {
      setFeedback({ message: res.data?.error || "Failed to archive audit logs.", isError: true });
    }
  };

  const auditPage = useAdminTablePage(filtered, JSON.stringify([filterModule, filterResult, searchQuery, archive]));

  return (
    <div className="wz-dashboard-container">
      {/* ================= Left Navigation Sidebar ================= */}
      <Sidebar />

      {/* ================= Center Content Area ================= */}
      <main className="wz-content-wrapper">
        {/* Top Header Bar */}
        <Topbar
          title={isAdmin ? "System Audit Logs" : "My Audit Logs"}
          subtitle={isAdmin ? "Review activity across all accounts." : "Review activity recorded under your account."}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchPlaceholder="Search by actor, action, module, or details..."
        />

        {feedback.message && (
          <div
            style={{
              padding: "12px 18px",
              marginBottom: "18px",
              borderRadius: "10px",
              background: feedback.isError ? "#fef2f2" : "#f0fdf4",
              border: `1px solid ${feedback.isError ? "#fca5a5" : "#86efac"}`,
              color: feedback.isError ? "#991b1b" : "#166534",
              fontSize: "0.86rem",
              fontWeight: 600,
            }}
          >
            {feedback.message}
          </div>
        )}

        {/* 4 Mini Audit KPI Cards */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "14px", marginBottom: "20px" }}>
          <div style={{ padding: "16px 18px", background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "12px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <div style={{ fontSize: "0.72rem", color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>Total Records</div>
              <div style={{ fontSize: "1.45rem", fontWeight: 800, color: "#0f172a", marginTop: "2px" }}>{logs.length}</div>
            </div>
            <div style={{ width: "36px", height: "36px", borderRadius: "8px", background: "#f1f5f9", display: "flex", alignItems: "center", justifyContent: "center", color: "#475569" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                <polyline points="9 12 11 14 15 10" />
              </svg>
            </div>
          </div>

          <div style={{ padding: "16px 18px", background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "12px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <div style={{ fontSize: "0.72rem", color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>Accounts &amp; Roles</div>
              <div style={{ fontSize: "1.45rem", fontWeight: 800, color: "#0284c7", marginTop: "2px" }}>{accountEvents}</div>
            </div>
            <div style={{ width: "36px", height: "36px", borderRadius: "8px", background: "#e0f2fe", display: "flex", alignItems: "center", justifyContent: "center", color: "#0284c7" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                <path d="M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
            </div>
          </div>

          <div style={{ padding: "16px 18px", background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "12px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <div style={{ fontSize: "0.72rem", color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>Bookings Operations</div>
              <div style={{ fontSize: "1.45rem", fontWeight: 800, color: "#166534", marginTop: "2px" }}>{bookingEvents}</div>
            </div>
            <div style={{ width: "36px", height: "36px", borderRadius: "8px", background: "#dcfce7", display: "flex", alignItems: "center", justifyContent: "center", color: "#166534" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                <line x1="16" y1="2" x2="16" y2="6" />
                <line x1="8" y1="2" x2="8" y2="6" />
                <line x1="3" y1="10" x2="21" y2="10" />
              </svg>
            </div>
          </div>

          <div style={{ padding: "16px 18px", background: "#ffffff", border: "1px solid #e2e8f0", borderRadius: "12px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <div style={{ fontSize: "0.72rem", color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>Security &amp; Auth</div>
              <div style={{ fontSize: "1.45rem", fontWeight: 800, color: "#b45309", marginTop: "2px" }}>{securityEvents}</div>
            </div>
            <div style={{ width: "36px", height: "36px", borderRadius: "8px", background: "#fef3c7", display: "flex", alignItems: "center", justifyContent: "center", color: "#b45309" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            </div>
          </div>
        </div>

        {/* Main Table Card */}
        <div className="wz-table-card">
          <div className="wz-table-toolbar" style={{ flexWrap: "wrap", gap: "12px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
              <h3 className="wz-table-title" style={{ margin: 0 }}>{isAdmin ? "System Audit Trail" : "My Audit Trail"}</h3>
              <span style={{ fontSize: "0.76rem", color: "#64748b", fontWeight: 600 }}>({filtered.length} entries)</span>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
              {/* Module Filter Select */}
              <select
                value={filterModule}
                onChange={(e) => setFilterModule(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: "8px",
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontSize: "0.78rem",
                  fontWeight: 600,
                  color: "#334155",
                  outline: "none",
                }}
              >
                <option value="all">All Modules</option>
                <option value="Accounts & Roles">Accounts &amp; Roles</option>
                <option value="Bookings">Bookings</option>
                <option value="Authentication">Authentication</option>
                <option value="Security Settings">Security Settings</option>
                <option value="Financial Policies">Financial Policies</option>
                <option value="Financial Reports">Financial Reports</option>
                <option value="Database Backups">Database Backups</option>
                <option value="Machinery Fleet">Machinery Fleet</option>
                <option value="Member Messages">Member Messages</option>
                <option value="System">System</option>
              </select>

              {/* Result Filter Select */}
              <select
                value={filterResult}
                onChange={(e) => setFilterResult(e.target.value)}
                style={{
                  padding: "6px 10px",
                  borderRadius: "8px",
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  fontSize: "0.78rem",
                  fontWeight: 600,
                  color: "#334155",
                  outline: "none",
                }}
              >
                <option value="all">All Results</option>
                <option value="Success">Success</option>
                <option value="Failed">Failed</option>
                <option value="Denied">Denied</option>
              </select>

              {/* Refresh Button (Icon-Only with Spin Animation) */}
              <button
                type="button"
                onClick={fetchLogs}
                disabled={isRefreshing}
                className={`wz-icon-btn ${isRefreshing ? "spinning" : ""}`}
                style={{
                  background: "var(--wz-card-bg, #ffffff)",
                  border: "1px solid var(--wz-border, #cbd5e1)",
                  color: isRefreshing ? "#166534" : "var(--wz-text, #334155)",
                  cursor: isRefreshing ? "wait" : "pointer",
                }}
                title="Refresh audit logs"
                aria-label="Refresh audit logs"
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <polyline points="23 4 23 10 17 10" />
                  <polyline points="1 20 1 14 7 14" />
                  <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
                </svg>
              </button>

              {/* Export CSV Button (Icon-Only) */}
              <button
                type="button"
                onClick={handleExportCSV}
                className="wz-icon-btn"
                style={{
                  background: "#166534",
                  border: "1px solid #14532d",
                  color: "#ffffff",
                }}
                title="Export filtered audit logs to CSV"
                aria-label="Export audit logs to CSV"
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.3"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                  <polyline points="7 10 12 15 17 10" />
                  <line x1="12" y1="15" x2="12" y2="3" />
                </svg>
              </button>

              {<select aria-label="Audit log view" value={archive} onChange={(event) => setArchive(event.target.value)}>
                <option value="current">Current logs</option>
                <option value="archived">Archived logs</option>
              </select>}
              {isAdmin && archive === "current" && <button
                type="button"
                onClick={handlePurgeLogs}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "5px",
                  padding: "6px 12px",
                  background: "#ffffff",
                  border: "1px solid #fca5a5",
                  borderRadius: "8px",
                  color: "#dc2626",
                  fontSize: "0.78rem",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
                title="Archive audit logs"
              >
                <span>Archive</span>
              </button>}
            </div>
          </div>

          <div className="wz-table-responsive" style={{ overflowX: "auto", width: "100%" }}>
            <table className="wz-table wz-audit-summary" style={{ width: "100%", tableLayout: "fixed", borderCollapse: "collapse" }}>
              <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Time</th>
                    <th scope="col">Performed by</th>
                    <th scope="col">Action</th>
                    <th scope="col">Result</th>
                  </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={5} style={{ padding: "32px", textAlign: "center", color: "#64748b", fontSize: "0.78rem" }}>
                      Loading verified audit trail...
                    </td>
                  </tr>
                ) : loadError ? (
                  <tr><td colSpan={5}>
                    <p role="alert">Audit logs couldn’t load.</p>
                    <button type="button" className="wz-org-secondary" disabled={isRefreshing} onClick={fetchLogs}>Try again</button>
                  </td></tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ padding: "32px", textAlign: "center", color: "#64748b", fontSize: "0.78rem" }}>
                      No audit records found matching your filters.
                    </td>
                  </tr>
                ) : (
                  auditPage.rows.map((item, idx) => {
                    const resBadge = getResultBadgeStyle(item.result || item.status);
                    const d = item.createdAt ? new Date(item.createdAt) : null;
                    const isValid = d && !isNaN(d.getTime());
                    const datePart = isValid
                      ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
                      : "Recently";
                    const timePart = isValid
                      ? d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" })
                      : "";

                      const action = auditActionLabel(item.action);
                      const result = item.result || item.status || "Unknown";
                      return (
                        <tr key={item._id || item.id || idx} className="wz-audit-entry-row" onClick={(event) => {
                          event.currentTarget.querySelector("button").focus();
                          setSelectedAuditLog(item);
                        }}>
                          <td>{isValid ? datePart : "—"}</td>
                          <td>{timePart || "—"}</td>
                          <td>{item.performedBy?.name || item.actorName || item.performedBy?.email || item.actorEmail || "System"}</td>
                          <td>
                            <button type="button" className="wz-audit-entry"
                              aria-label={`View details for ${action}`}
                              title="View details">
                              {action}
                            </button>
                          </td>
                          <td><span className="wz-audit-result" style={{ background: resBadge.bg, color: resBadge.text }}>{result}</span></td>
                        </tr>
                      );
                  })
                )}
              </tbody>
            </table>
          </div>
          <AdminTablePagination label="Audit logs" {...auditPage} />
        </div>

        {/* Audit Log Record Detail Modal */}
        {selectedAuditLog && (
          <AuditEntryDetails entry={selectedAuditLog} onClose={() => setSelectedAuditLog(null)} />
        )}
      </main>
    </div>
  );
}
