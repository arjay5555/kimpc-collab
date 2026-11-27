import React, { useState, useEffect, useMemo } from "react";
import { api, getCachedApiData } from "../../services/api";
import { computePaymentSummary, listCashMovements, toValidDate } from "../../utils/paymentSummary";
import ManagerSidebar from "../../components/ManagerSidebar";
import ManagerTopbar from "../../components/ManagerTopbar";
import "../../styles/admin-kimpc.css";

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAY_MS = 86400000;

function unwrapList(res) {
  if (Array.isArray(res?.data?.data)) return res.data.data;
  if (Array.isArray(res?.data)) return res.data;
  return [];
}

function bookingCreatedAt(app) {
  return toValidDate(app?.createdAt || app?.submittedAt || app?.startDate);
}

function formatPeso(value) {
  const n = Math.round((Number(value) || 0) * 100) / 100;
  return `₱${n.toLocaleString()}`;
}

function formatPesoShort(val) {
  if (val >= 1000000) return `₱${Math.round((val / 1000000) * 10) / 10}M`;
  if (val >= 1000) return `₱${Math.round((val / 1000) * 10) / 10}K`;
  return `₱${Math.round(val)}`;
}

function niceMax(value, minimum = 1) {
  if (!Number.isFinite(value) || value <= 0) return minimum;
  const magnitude = Math.pow(10, Math.floor(Math.log10(value)));
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (value <= step * magnitude) return Math.max(minimum, step * magnitude);
  }
  return Math.max(minimum, 10 * magnitude);
}

function bookingStatusBucket(app) {
  const status = String(app?.status || "").toLowerCase();
  if (app?.isVoidedBooking || status === "cancelled" || status === "rejected") return "cancelled";
  if (status === "pending") return "pending";
  if (["approved", "checked-out", "returned", "completed"].includes(status)) return "active";
  return "other";
}

function trendBadge(current, previous) {
  if (!previous) return null;
  const pct = Math.round(((current - previous) / previous) * 1000) / 10;
  if (pct === 0) return { text: "0%", cls: "wz-trend-neutral" };
  return pct > 0
    ? { text: `↑ +${pct}%`, cls: "wz-trend-positive" }
    : { text: `↓ ${pct}%`, cls: "wz-trend-negative" };
}

export default function ManagerDashboard() {
  const [liveUnits, setLiveUnits] = useState(() => unwrapList({ data: getCachedApiData("/machinery-units") }));
  const [liveApps, setLiveApps] = useState(() => unwrapList({ data: getCachedApiData("/applications") }));
  const [loadingStats, setLoadingStats] = useState(() => !getCachedApiData("/applications"));
  const [loadError, setLoadError] = useState("");

  // Chart period selectors
  const [earningsMonths, setEarningsMonths] = useState("8");
  const [rentStatusPeriod, setRentStatusPeriod] = useState("week");
  const [bookingsYearMode, setBookingsYearMode] = useState("year");

  // Machinery availability checker state (defaults to today's date)
  const [selectedMachineryType, setSelectedMachineryType] = useState("");
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [selectedTime, setSelectedTime] = useState("10:00 AM");
  const [availResult, setAvailResult] = useState(null);

  // Reminders list (persisted in localStorage, no hardcoded future dates)
  const [reminders, setReminders] = useState(() => {
    try {
      const stored = localStorage.getItem("kimpc_manager_reminders");
      if (stored) return JSON.parse(stored);
    } catch (e) {}
    return [];
  });
  const [newReminderText, setNewReminderText] = useState("");
  const [showAddReminder, setShowAddReminder] = useState(false);

  const [activeCategory, setActiveCategory] = useState("");

  useEffect(() => {
    let isMounted = true;

    Promise.all([api("/machinery-units"), api("/applications")])
      .then(([unitsRes, appsRes]) => {
        if (!isMounted) return;
        if (unitsRes?.ok) setLiveUnits(unwrapList(unitsRes));
        if (appsRes?.ok) setLiveApps(unwrapList(appsRes));
        if (!unitsRes?.ok || !appsRes?.ok) setLoadError("Some dashboard data could not be loaded.");
        setLoadingStats(false);
      })
      .catch((err) => {
        console.warn("Could not load dashboard metrics:", err);
        if (isMounted) {
          setLoadError("Dashboard data could not be loaded.");
          setLoadingStats(false);
        }
      });

    return () => {
      isMounted = false;
    };
  }, []);

  // ---------- KPI metrics (same canonical definitions as Financials > Payments) ----------
  const stats = useMemo(() => {
    const now = Date.now();
    const weekStart = now - 7 * DAY_MS;
    const prevWeekStart = now - 14 * DAY_MS;

    const totalRevenue = liveApps.reduce((sum, app) => sum + computePaymentSummary(app).netCollected, 0);

    let revenueThisWeek = 0;
    let revenuePrevWeek = 0;
    listCashMovements(liveApps).forEach((m) => {
      const d = toValidDate(m.date);
      if (!d) return;
      const t = d.getTime();
      if (t >= weekStart && t <= now) revenueThisWeek += m.amount;
      else if (t >= prevWeekStart && t < weekStart) revenuePrevWeek += m.amount;
    });

    let bookingsThisWeek = 0;
    let bookingsPrevWeek = 0;
    let pendingCount = 0;
    liveApps.forEach((app) => {
      if (String(app.status || "").toLowerCase() === "pending") pendingCount += 1;
      const d = bookingCreatedAt(app);
      if (!d) return;
      const t = d.getTime();
      if (t >= weekStart && t <= now) bookingsThisWeek += 1;
      else if (t >= prevWeekStart && t < weekStart) bookingsPrevWeek += 1;
    });

    // Units currently out on rental = checked-out bookings
    const checkedOut = liveApps.filter((a) => String(a.status || "").toLowerCase() === "checked-out");
    const rentedUnitKeys = new Set(
      checkedOut.map((a) => String(a.machineryUnitId || "").trim()).filter(Boolean)
    );
    const availableUnits = liveUnits.filter((u) => {
      if (String(u.status || "").toLowerCase() !== "available") return false;
      return !rentedUnitKeys.has(String(u.unitId || "")) && !rentedUnitKeys.has(String(u._id || ""));
    });

    return {
      totalRevenue,
      revenueThisWeek,
      revenueTrend: trendBadge(revenueThisWeek, revenuePrevWeek),
      totalBookings: liveApps.length,
      bookingsThisWeek,
      bookingsTrend: trendBadge(bookingsThisWeek, bookingsPrevWeek),
      pendingCount,
      rentedMachinery: checkedOut.length,
      availableMachinery: availableUnits.length,
      fleetSize: liveUnits.length,
    };
  }, [liveApps, liveUnits]);

  // ---------- Earnings Summary (net collected per month) ----------
  const earnings = useMemo(() => {
    const count = Number(earningsMonths) || 8;
    const now = new Date();
    const buckets = [];
    if (earningsMonths === "12") {
      for (let m = 0; m <= now.getMonth(); m += 1) {
        buckets.push({ year: now.getFullYear(), month: m, total: 0 });
      }
    } else {
      for (let i = count - 1; i >= 0; i -= 1) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        buckets.push({ year: d.getFullYear(), month: d.getMonth(), total: 0 });
      }
    }
    listCashMovements(liveApps).forEach((mv) => {
      const d = toValidDate(mv.date);
      if (!d) return;
      const b = buckets.find((x) => x.year === d.getFullYear() && x.month === d.getMonth());
      if (b) b.total += mv.amount;
    });
    buckets.forEach((b) => {
      b.total = Math.max(0, Math.round(b.total * 100) / 100);
    });
    const max = niceMax(Math.max(...buckets.map((b) => b.total), 0), 1000);
    return { buckets, max };
  }, [liveApps, earningsMonths]);

  // ---------- Rent Status donut ----------
  const rentStatus = useMemo(() => {
    const now = new Date();
    const start =
      rentStatusPeriod === "week"
        ? new Date(now.getTime() - 7 * DAY_MS)
        : rentStatusPeriod === "month"
        ? new Date(now.getFullYear(), now.getMonth(), 1)
        : null;
    const counts = { active: 0, pending: 0, cancelled: 0 };
    liveApps.forEach((app) => {
      if (start) {
        const d = bookingCreatedAt(app);
        if (!d || d < start) return;
      }
      const bucket = bookingStatusBucket(app);
      if (counts[bucket] !== undefined) counts[bucket] += 1;
    });
    const total = counts.active + counts.pending + counts.cancelled;
    const pct = (n) => (total > 0 ? Math.round((n / total) * 100) : 0);
    return { counts, total, pct: { active: pct(counts.active), pending: pct(counts.pending), cancelled: pct(counts.cancelled) } };
  }, [liveApps, rentStatusPeriod]);

  const donutCircumference = 2 * Math.PI * 55;
  const donutSegments = useMemo(() => {
    const order = [
      { key: "active", color: "#182538" },
      { key: "pending", color: "#94a3b8" },
      { key: "cancelled", color: "#ff3b5c" },
    ];
    let offset = 0;
    return order.map((seg) => {
      const fraction = rentStatus.total > 0 ? rentStatus.counts[seg.key] / rentStatus.total : 0;
      const length = fraction * donutCircumference;
      const out = { ...seg, dashArray: `${length} ${donutCircumference - length}`, dashOffset: -offset, length };
      offset += length;
      return out;
    });
  }, [rentStatus, donutCircumference]);

  // ---------- Bookings Overview (bookings created per month) ----------
  const bookingsYear = new Date().getFullYear() - (bookingsYearMode === "prev" ? 1 : 0);
  const bookingsOverview = useMemo(() => {
    const months = MONTH_LABELS.map((label) => ({ label, count: 0 }));
    liveApps.forEach((app) => {
      const d = bookingCreatedAt(app);
      if (d && d.getFullYear() === bookingsYear) months[d.getMonth()].count += 1;
    });
    const max = niceMax(Math.max(...months.map((m) => m.count), 0), 4);
    const peakIdx = months.reduce((best, m, i) => (m.count > months[best].count ? i : best), 0);
    return { months, max, peakIdx: months[peakIdx].count > 0 ? peakIdx : -1 };
  }, [liveApps, bookingsYear]);

  // ---------- Machinery Types (real fleet composition) ----------
  const machineryTypes = useMemo(() => {
    const groups = new Map();
    liveUnits.forEach((u) => {
      const category = String(u.category || "Other").trim() || "Other";
      if (!groups.has(category)) groups.set(category, { category, count: 0, image: "" });
      const g = groups.get(category);
      g.count += 1;
      if (!g.image) g.image = u.imageUrl || (Array.isArray(u.photos) && u.photos[0]) || "";
    });
    const total = liveUnits.length;
    return [...groups.values()]
      .sort((a, b) => b.count - a.count)
      .map((g) => ({ ...g, pct: total > 0 ? Math.round((g.count / total) * 100) : 0 }));
  }, [liveUnits]);

  const machineryTypeOptions = machineryTypes.map((t) => t.category);

  const handleCheckAvailability = () => {
    const wanted = (selectedMachineryType || "").toLowerCase();
    const matching = liveUnits.filter((u) => {
      const typeMatch =
        !wanted ||
        (u.category || "").toLowerCase() === wanted ||
        (u.name || "").toLowerCase().includes(wanted);
      const isAvail = (u.status || "").toLowerCase() === "available";
      return typeMatch && isAvail;
    });

    setAvailResult({
      type: selectedMachineryType || "All machinery",
      date: selectedDate,
      time: selectedTime,
      availableUnits: matching.length,
      names:
        matching.length > 0
          ? matching.slice(0, 5).map((u) => `${u.unitId || "Unit"} (${u.name || "Equipment"})`)
          : ["No units currently available for this category."],
    });
  };

  const handleAddReminder = (e) => {
    e.preventDefault();
    if (!newReminderText.trim()) return;
    const dateStr = new Date().toISOString().split("T")[0];
    const updated = [...reminders, { id: Date.now(), title: newReminderText.trim(), date: dateStr }];
    setReminders(updated);
    try {
      localStorage.setItem("kimpc_manager_reminders", JSON.stringify(updated));
    } catch (err) {}
    setNewReminderText("");
    setShowAddReminder(false);
  };

  const placeholder = loadingStats ? "…" : null;

  // Earnings chart geometry
  const eW = 540;
  const eTop = 20;
  const eBottom = 175;
  const eLeft = 50;
  const eRight = 515;
  const ePoints = earnings.buckets.map((b, i) => {
    const n = earnings.buckets.length;
    const x = n > 1 ? eLeft + (i * (eRight - eLeft)) / (n - 1) : (eLeft + eRight) / 2;
    const y = eBottom - (b.total / earnings.max) * (eBottom - eTop);
    return { ...b, x, y };
  });
  const eLine = ePoints.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
  const eArea =
    ePoints.length > 0 ? `${eLine} L ${ePoints[ePoints.length - 1].x} ${eBottom} L ${ePoints[0].x} ${eBottom} Z` : "";
  const ePeak = ePoints.reduce((best, p) => (!best || p.total > best.total ? p : best), null);
  const hasEarnings = ePoints.some((p) => p.total > 0);

  return (
    <div className="wz-dashboard-container">
      {/* ================= Left Navigation Sidebar ================= */}
      <ManagerSidebar />

      {/* ================= Center Content Area ================= */}
      <main className="wz-content-wrapper">
        <ManagerTopbar title="Dashboard" />

        {loadError && (
          <div
            role="alert"
            style={{
              marginBottom: "14px",
              padding: "10px 14px",
              borderRadius: "10px",
              background: "#fef2f2",
              border: "1px solid #fecaca",
              color: "#b91c1c",
              fontSize: "0.82rem",
              fontWeight: 600,
            }}
          >
            {loadError}
          </div>
        )}

        {/* 4 KPI Top Cards (live data) */}
        <div className="wz-kpi-grid">
          {/* Card 1: Total Revenue = net collected payments (matches Financials > Payments) */}
          <div className="wz-kpi-card">
            <div className="wz-kpi-left">
              <div className="wz-kpi-icon-wrap" style={{ color: "#0f172a" }}>
                ₱
              </div>
              <div>
                <div className="wz-kpi-label">Total Revenue</div>
                <div className="wz-kpi-value">{placeholder ?? formatPeso(stats.totalRevenue)}</div>
              </div>
            </div>
            <div className="wz-kpi-badge-wrap">
              {stats.revenueTrend && (
                <span className={`wz-trend-badge ${stats.revenueTrend.cls}`}>{stats.revenueTrend.text}</span>
              )}
              <span className="wz-trend-subtitle">
                {stats.revenueTrend ? "vs previous 7 days" : `${formatPeso(stats.revenueThisWeek)} last 7 days`}
              </span>
            </div>
          </div>

          {/* Card 2: Bookings */}
          <div className="wz-kpi-card">
            <div className="wz-kpi-left">
              <div className="wz-kpi-icon-wrap">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                  <line x1="16" y1="2" x2="16" y2="6" />
                  <line x1="8" y1="2" x2="8" y2="6" />
                  <line x1="3" y1="10" x2="21" y2="10" />
                </svg>
              </div>
              <div>
                <div className="wz-kpi-label">Total Bookings</div>
                <div className="wz-kpi-value">{placeholder ?? stats.totalBookings}</div>
              </div>
            </div>
            <div className="wz-kpi-badge-wrap">
              {stats.bookingsTrend && (
                <span className={`wz-trend-badge ${stats.bookingsTrend.cls}`}>{stats.bookingsTrend.text}</span>
              )}
              <span className="wz-trend-subtitle">
                {stats.bookingsThisWeek} new this week · {stats.pendingCount} pending
              </span>
            </div>
          </div>

          {/* Card 3: Rented Machinery */}
          <div className="wz-kpi-card">
            <div className="wz-kpi-left">
              <div className="wz-kpi-icon-wrap">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="9" />
                  <circle cx="12" cy="12" r="3" />
                  <path d="M12 3v6" />
                  <path d="M12 15v6" />
                  <path d="M3 12h6" />
                  <path d="M15 12h6" />
                </svg>
              </div>
              <div>
                <div className="wz-kpi-label">Rented Machinery</div>
                <div className="wz-kpi-value">
                  {placeholder ?? `${stats.rentedMachinery} Unit${stats.rentedMachinery === 1 ? "" : "s"}`}
                </div>
              </div>
            </div>
            <div className="wz-kpi-badge-wrap">
              <span className="wz-trend-subtitle">Currently checked out</span>
            </div>
          </div>

          {/* Card 4: Available Machinery */}
          <div className="wz-kpi-card">
            <div className="wz-kpi-left">
              <div className="wz-kpi-icon-wrap">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M3 17h18" />
                  <circle cx="7" cy="17" r="3" />
                  <circle cx="17" cy="17" r="3" />
                  <path d="M9 14h6" />
                  <path d="M4 14V8h8l4 6" />
                </svg>
              </div>
              <div>
                <div className="wz-kpi-label">Available Machinery</div>
                <div className="wz-kpi-value">
                  {placeholder ?? `${stats.availableMachinery} Unit${stats.availableMachinery === 1 ? "" : "s"}`}
                </div>
              </div>
            </div>
            <div className="wz-kpi-badge-wrap">
              <span className="wz-trend-subtitle">of {stats.fleetSize} in fleet</span>
            </div>
          </div>
        </div>

        {/* Middle Row: Earnings Summary + Rent Status */}
        <div className="wz-dashboard-grid-2">
          {/* Earnings Summary Card */}
          <div className="wz-card">
            <div className="wz-card-header">
              <h2 className="wz-card-title">Earnings Summary</h2>
              <select
                className="wz-dropdown-select"
                value={earningsMonths}
                onChange={(e) => setEarningsMonths(e.target.value)}
                aria-label="Earnings period"
              >
                <option value="8">Last 8 Months</option>
                <option value="6">Last 6 Months</option>
                <option value="12">This Year</option>
              </select>
            </div>

            <div style={{ width: "100%", height: "210px", position: "relative" }}>
              <svg width="100%" height="100%" viewBox={`0 0 ${eW} 200`} preserveAspectRatio="none">
                <defs>
                  <linearGradient id="managerEarningsGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#ff3b5c" stopOpacity="0.22" />
                    <stop offset="100%" stopColor="#ff3b5c" stopOpacity="0.0" />
                  </linearGradient>
                </defs>

                {[1, 0.75, 0.5, 0.25, 0].map((f) => {
                  const y = eBottom - f * (eBottom - eTop);
                  const val = earnings.max * f;
                  return (
                    <g key={f}>
                      <line x1="45" y1={y} x2="520" y2={y} stroke={f === 0 ? "#e2e8f0" : "#f1f5f9"} strokeWidth="1" />
                      <text x="40" y={y + 4} textAnchor="end" fill="#94a3b8" fontSize="11" fontWeight="500">
                        {f === 0 ? "₱0" : formatPesoShort(val)}
                      </text>
                    </g>
                  );
                })}

                {hasEarnings && (
                  <>
                    <path d={eArea} fill="url(#managerEarningsGradient)" />
                    <path d={eLine} fill="none" stroke="#ff3b5c" strokeWidth="2.8" strokeLinejoin="round" />
                  </>
                )}

                {ePoints.map((p) => (
                  <circle key={`${p.year}-${p.month}`} cx={p.x} cy={p.y} r="3" fill="#ff3b5c">
                    <title>{`${MONTH_LABELS[p.month]} ${p.year}: ${formatPeso(p.total)}`}</title>
                  </circle>
                ))}

                {hasEarnings && ePeak && (
                  <g transform={`translate(${Math.min(Math.max(ePeak.x - 40, 45), eRight - 80)}, ${Math.max(ePeak.y - 46, 0)})`}>
                    <rect width="80" height="38" rx="8" fill="#ffffff" stroke="#e2e8f0" strokeWidth="1" />
                    <text x="40" y="15" textAnchor="middle" fill="#64748b" fontSize="9" fontWeight="600">
                      {MONTH_LABELS[ePeak.month]} {ePeak.year}
                    </text>
                    <text x="40" y="30" textAnchor="middle" fill="#0f172a" fontSize="12" fontWeight="800">
                      {formatPeso(ePeak.total)}
                    </text>
                  </g>
                )}

                {!hasEarnings && !loadingStats && (
                  <text x={eW / 2} y="100" textAnchor="middle" fill="#94a3b8" fontSize="13" fontWeight="600">
                    No payments collected in this period
                  </text>
                )}

                {ePoints.map((p) => (
                  <text key={`lbl-${p.year}-${p.month}`} x={p.x} y="194" fill="#94a3b8" fontSize="11" textAnchor="middle">
                    {MONTH_LABELS[p.month]}
                  </text>
                ))}
              </svg>
            </div>
          </div>

          {/* Rent Status Card (Active, Pending, Cancelled) */}
          <div className="wz-card">
            <div className="wz-card-header">
              <h2 className="wz-card-title">Rent Status</h2>
              <select
                className="wz-dropdown-select"
                value={rentStatusPeriod}
                onChange={(e) => setRentStatusPeriod(e.target.value)}
                aria-label="Rent status period"
              >
                <option value="week">This Week</option>
                <option value="month">This Month</option>
                <option value="all">All Time</option>
              </select>
            </div>

            <div className="wz-donut-container">
              <svg width="150" height="150" viewBox="0 0 160 160">
                <circle cx="80" cy="80" r="55" fill="transparent" stroke="#e2e8f0" strokeWidth="22" />
                {donutSegments
                  .filter((seg) => seg.length > 0)
                  .map((seg) => (
                    <circle
                      key={seg.key}
                      cx="80"
                      cy="80"
                      r="55"
                      fill="transparent"
                      stroke={seg.color}
                      strokeWidth="22"
                      strokeDasharray={seg.dashArray}
                      strokeDashoffset={seg.dashOffset}
                      transform="rotate(-90 80 80)"
                    />
                  ))}
                <text x="80" y="78" textAnchor="middle" fill="#0f172a" fontSize="22" fontWeight="800">
                  {rentStatus.total}
                </text>
                <text x="80" y="96" textAnchor="middle" fill="#94a3b8" fontSize="10" fontWeight="600">
                  bookings
                </text>
              </svg>
            </div>

            <div className="wz-legend-list">
              {[
                { key: "active", label: "Active", color: "#182538" },
                { key: "pending", label: "Pending", color: "#94a3b8" },
                { key: "cancelled", label: "Cancelled", color: "#ff3b5c" },
              ].map((row) => (
                <div className="wz-legend-item" key={row.key}>
                  <div className="wz-legend-label">
                    <div className="wz-legend-dot" style={{ backgroundColor: row.color }} />
                    <span>{row.label}</span>
                  </div>
                  <div className="wz-legend-stat">
                    <span>
                      {rentStatus.pct[row.key]}% ({rentStatus.counts[row.key]})
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Bottom Row: Bookings Overview (Bar Chart) + Reminders List */}
        <div className="wz-dashboard-grid-2">
          <div className="wz-card">
            <div className="wz-card-header">
              <h2 className="wz-card-title">Bookings Overview</h2>
              <select
                className="wz-dropdown-select"
                value={bookingsYearMode}
                onChange={(e) => setBookingsYearMode(e.target.value)}
                aria-label="Bookings overview year"
              >
                <option value="year">This Year</option>
                <option value="prev">Last Year</option>
              </select>
            </div>

            <div className="wz-barchart-wrap">
              <svg width="100%" height="100%" viewBox="0 0 540 180" preserveAspectRatio="none">
                {[1, 0.75, 0.5, 0.25, 0].map((f) => {
                  const y = 155 - f * 135;
                  return (
                    <g key={f}>
                      <line x1="38" y1={y} x2="520" y2={y} stroke={f === 0 ? "#e2e8f0" : "#f1f5f9"} strokeWidth="1" />
                      <text x="32" y={y + 4} textAnchor="end" fill="#94a3b8" fontSize="10">
                        {Math.round(bookingsOverview.max * f)}
                      </text>
                    </g>
                  );
                })}

                {bookingsOverview.months.map((m, i) => {
                  const x = 52 + i * 38;
                  const h = (m.count / bookingsOverview.max) * 135;
                  const isPeak = i === bookingsOverview.peakIdx;
                  return (
                    <g key={m.label}>
                      {m.count > 0 && (
                        <rect x={x} y={155 - h} width="16" height={h} rx="4" ry="4" fill={isPeak ? "#ff3b5c" : "#182538"}>
                          <title>{`${m.label} ${bookingsYear}: ${m.count} booking${m.count === 1 ? "" : "s"}`}</title>
                        </rect>
                      )}
                      {isPeak && (
                        <text x={x + 8} y={150 - h} textAnchor="middle" fill="#0f172a" fontSize="10" fontWeight="800">
                          {m.count}
                        </text>
                      )}
                      <text
                        x={x + 8}
                        y="172"
                        fill={isPeak ? "#ff3b5c" : "#94a3b8"}
                        fontSize="10"
                        fontWeight={isPeak ? "700" : "400"}
                        textAnchor="middle"
                      >
                        {m.label}
                      </text>
                    </g>
                  );
                })}

                {bookingsOverview.peakIdx === -1 && !loadingStats && (
                  <text x="280" y="90" textAnchor="middle" fill="#94a3b8" fontSize="13" fontWeight="600">
                    No bookings recorded in {bookingsYear}
                  </text>
                )}
              </svg>
            </div>
          </div>

          {/* Reminders Card */}
          <div className="wz-card">
            <div className="wz-card-header">
              <h2 className="wz-card-title">Reminders</h2>
              <button
                className="wz-icon-btn"
                style={{ width: "30px", height: "30px", fontSize: "1.1rem" }}
                onClick={() => setShowAddReminder(!showAddReminder)}
                title="Add Reminder"
              >
                +
              </button>
            </div>

            {showAddReminder && (
              <form onSubmit={handleAddReminder} style={{ marginBottom: "14px" }}>
                <input
                  type="text"
                  placeholder="Type new reminder..."
                  value={newReminderText}
                  onChange={(e) => setNewReminderText(e.target.value)}
                  style={{
                    width: "100%",
                    padding: "8px 10px",
                    border: "1px solid #cbd5e1",
                    borderRadius: "8px",
                    fontSize: "0.82rem",
                    outline: "none",
                  }}
                  autoFocus
                />
              </form>
            )}

            <div className="wz-reminders-list">
              {stats.pendingCount > 0 && (
                <div className="wz-reminder-item">
                  <div className="wz-reminder-icon">!</div>
                  <div className="wz-reminder-content">
                    <p className="wz-reminder-title">
                      {stats.pendingCount} booking application{stats.pendingCount === 1 ? "" : "s"} awaiting review.
                    </p>
                    <span className="wz-reminder-date">Booking Approvals</span>
                  </div>
                </div>
              )}
              {reminders.map((item) => (
                <div key={item.id} className="wz-reminder-item">
                  <div className="wz-reminder-icon">!</div>
                  <div className="wz-reminder-content">
                    <p className="wz-reminder-title">{item.title}</p>
                    <span className="wz-reminder-date">{item.date}</span>
                  </div>
                </div>
              ))}
              {stats.pendingCount === 0 && reminders.length === 0 && (
                <p style={{ color: "#94a3b8", fontSize: "0.82rem", margin: 0 }}>No reminders. Use + to add one.</p>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* ================= Right Sidebar Panel ================= */}
      <aside className="wz-right-panel">
        <div className="wz-right-header">
          <h3 className="wz-right-title">Machinery Availability</h3>
        </div>

        <div className="wz-avail-card">
          <div className="wz-input-row">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 17h18" />
              <circle cx="7" cy="17" r="3" />
              <circle cx="17" cy="17" r="3" />
              <path d="M9 14h6" />
              <path d="M4 14V8h8l4 6" />
            </svg>
            <select value={selectedMachineryType} onChange={(e) => setSelectedMachineryType(e.target.value)}>
              <option value="">All machinery types</option>
              {machineryTypeOptions.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="wz-input-row">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
              <line x1="16" y1="2" x2="16" y2="6" />
              <line x1="8" y1="2" x2="8" y2="6" />
              <line x1="3" y1="10" x2="21" y2="10" />
            </svg>
            <input type="date" value={selectedDate} onChange={(e) => setSelectedDate(e.target.value)} />
          </div>

          <div className="wz-input-row">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <polyline points="12 6 12 12 16 14" />
            </svg>
            <input
              type="text"
              value={selectedTime}
              onChange={(e) => setSelectedTime(e.target.value)}
              placeholder="10:00 AM"
            />
          </div>

          <button className="wz-btn-check" onClick={handleCheckAvailability}>
            Check
          </button>

          {availResult && (
            <div
              style={{
                marginTop: "12px",
                padding: "10px",
                borderRadius: "8px",
                background: "#ecfdf5",
                border: "1px solid #a7f3d0",
                fontSize: "0.78rem",
                color: "#065f46",
              }}
            >
              <strong>{availResult.availableUnits} units available</strong> for {availResult.type} on {availResult.date}:
              <ul style={{ margin: "4px 0 0", paddingLeft: "16px" }}>
                {availResult.names.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <div className="wz-right-header">
          <h3 className="wz-right-title">Machinery Types</h3>
        </div>

        <div>
          {machineryTypes.length === 0 ? (
            <p style={{ color: "#94a3b8", fontSize: "0.82rem" }}>
              {loadingStats ? "Loading fleet…" : "No machinery units registered yet."}
            </p>
          ) : (
            machineryTypes.map((t, idx) => (
              <div
                key={t.category}
                className={`wz-machinery-type-item ${activeCategory === t.category ? "selected" : ""}`}
                onClick={() => setActiveCategory(t.category)}
              >
                {t.image ? (
                  <img src={t.image} alt={t.category} className="wz-machinery-thumb" />
                ) : (
                  <div
                    className="wz-machinery-thumb"
                    aria-hidden="true"
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      background: "#f1f5f9",
                      color: "#64748b",
                      fontWeight: 800,
                    }}
                  >
                    {t.category.charAt(0).toUpperCase()}
                  </div>
                )}
                <div className="wz-machinery-info">
                  <div className="wz-machinery-name-row">
                    <span className="wz-machinery-name">
                      {t.category} ({t.count})
                    </span>
                    <span className="wz-machinery-pct">{t.pct}%</span>
                  </div>
                  <div className="wz-progress-bar-bg">
                    <div
                      className={`wz-progress-bar-fill ${idx === 0 ? "wz-bar-red" : "wz-bar-navy"}`}
                      style={{ width: `${t.pct}%` }}
                    />
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
}
