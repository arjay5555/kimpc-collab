import ManagerCashFlowChart from "../../components/ManagerCashFlowChart";
import React, { useState, useEffect, useMemo } from "react";
import { CHART_PERIODS, chartPeriod } from "../../utils/chartPeriods";
import { Link } from "react-router-dom";
import { accessFor, getCoverPermissions } from "../../services/coverAccess";
import { useAuth } from "../../context/AuthContext";
import { api, getCachedApiData } from "../../services/api";
import { listCashMovements, toValidDate } from "../../utils/paymentSummary";
import BookingSchedule from "../../components/BookingSchedule";
import MachineryPodium from "../../components/MachineryPodium";
import ManagerSidebar from "../../components/ManagerSidebar";
import ManagerTopbar from "../../components/ManagerTopbar";
import "../../styles/admin-kimpc.css";

const DAY_MS = 86400000;
const reminderDateTime = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Manila" });
const recentBookingDate = new Intl.DateTimeFormat("en-PH", {
  month: "short", day: "numeric", year: "numeric", timeZone: "Asia/Manila",
});

function LatestBookings({ bookings, loading, available }) {
  const latest = bookings.map((booking) => ({
    booking,
    date: toValidDate(booking.createdAt || booking.submittedAt),
  })).sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0)).slice(0, 5);

  return (
    <section className="wz-card wz-manager-recent" aria-labelledby="manager-recent-title">
      <div className="wz-card-header">
        <h2 id="manager-recent-title" className="wz-card-title">Latest bookings</h2>
        <Link to="/booking-approvals">View all <span aria-hidden="true">→</span></Link>
      </div>
      {latest.length ? (
        <ul>
          {latest.map(({ booking, date }) => (
            <li key={booking._id || booking.id}>
              <div className="wz-manager-recent-info">
                <strong>{booking.equipment || "Machinery booking"}</strong>
                <small>{[booking.memberName, date && recentBookingDate.format(date)].filter(Boolean).join(" · ")}</small>
              </div>
              <span className="wz-manager-recent-status" data-status={bookingStatusBucket(booking)}>
                {booking.status || "Unknown"}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p role="status">{loading ? "Loading bookings…" : available ? "No bookings yet." : "Bookings are unavailable."}</p>
      )}
    </section>
  );
}

function bookingToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(new Date());
}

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
  const { user } = useAuth();
  const canViewBookings = Boolean(accessFor("bookings"));
  const localHour = Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Manila", hour: "2-digit", hourCycle: "h23",
  }).format(new Date()));
  const greeting = localHour < 12 ? "Good morning" : localHour < 18 ? "Good afternoon" : "Good evening";
  const [liveUnits, setLiveUnits] = useState(() => unwrapList({ data: getCachedApiData("/machinery-units") }));
  const [liveApps, setLiveApps] = useState(() => unwrapList({ data: getCachedApiData("/applications") }));
  const [scheduleAvailable, setScheduleAvailable] = useState(() => Boolean(getCachedApiData("/applications")));
  const [loadingStats, setLoadingStats] = useState(() => !getCachedApiData("/applications"));
  const [loadError, setLoadError] = useState("");

  // Chart period selectors
  const [expenses, setExpenses] = useState([]);
  useEffect(() => {
    api("/manager/expenses", { storeCache: false }).then(({ ok, data, isOffline }) => {
      if (ok && !isOffline && Array.isArray(data)) setExpenses(data);
    });
  }, []);
  const [rentStatusPeriod, setRentStatusPeriod] = useState("year");
  const [bookingsYearMode, setBookingsYearMode] = useState("year");

  // Machinery availability checker state (defaults to today's date)
  const [selectedMachineryType, setSelectedMachineryType] = useState("");
  const [selectedDate, setSelectedDate] = useState(bookingToday);
  const earliestAvailabilityDate = bookingToday();
  const pastAvailabilityDate = Boolean(selectedDate && selectedDate < earliestAvailabilityDate);
  const [selectedTime, setSelectedTime] = useState("10:00 AM");
  const [availResult, setAvailResult] = useState(null);

  const reminderSortTime = Date.now();
  const [reminders, setReminders] = useState([]);
  const [newReminderText, setNewReminderText] = useState("");
  const [reminderDue, setReminderDue] = useState("");
  const [reminderAdvance, setReminderAdvance] = useState("120");
  const [reminderSaving, setReminderSaving] = useState(false);
  const [reminderError, setReminderError] = useState("");
  const canScheduleReminders = user?.role === "manager" && !getCoverPermissions();

  useEffect(() => {
    if (!canScheduleReminders) return;
    let active = true;
    api("/manager/reminders", { skipCache: true }).then(({ ok, data }) => {
      if (!active) return;
      if (ok && Array.isArray(data)) setReminders(current =>
        [...current, ...data.filter(item => !current.some(saved => saved._id === item._id))]
      );
      else setReminderError("Could not load reminders.");
    });
    return () => { active = false; };
  }, [canScheduleReminders, user?.email]);

  const [showAddReminder, setShowAddReminder] = useState(false);

  useEffect(() => {
    let isMounted = true;

    Promise.all([api("/machinery-units"), api("/applications")])
      .then(([unitsRes, appsRes]) => {
        if (!isMounted) return;
        if (unitsRes?.ok) setLiveUnits(unwrapList(unitsRes));
        if (appsRes?.ok) {
          setLiveApps(unwrapList(appsRes));
          setScheduleAvailable(true);
        }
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

    const income = listCashMovements(liveApps).reduce((sum, movement) => sum + movement.amount, 0);
    const expenseTotal = expenses.reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0);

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
      netCashFlow: income - expenseTotal,
      totalBookings: liveApps.length,
      bookingsThisWeek,
      bookingsTrend: trendBadge(bookingsThisWeek, bookingsPrevWeek),
      pendingCount,
      rentedMachinery: checkedOut.length,
      availableMachinery: availableUnits.length,
      fleetSize: liveUnits.length,
    };
  }, [liveApps, liveUnits, expenses]);

  // ---------- Rent Status donut ----------
  const rentStatus = useMemo(() => {
    const now = new Date();
    const { indexOf } = chartPeriod(rentStatusPeriod, now);
    const counts = { active: 0, pending: 0, cancelled: 0 };
    liveApps.forEach((app) => {
      if (indexOf(bookingCreatedAt(app)) < 0) return;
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
      { key: "active", color: "var(--mgr-chart-deep)" },
      { key: "pending", color: "var(--mgr-chart-accent)" },
      { key: "cancelled", color: "var(--mgr-chart-neutral)" },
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
  const bookingsOverview = useMemo(() => {
    const { labels, indexOf } = chartPeriod(bookingsYearMode);
    const months = labels.map((label) => ({ label, count: 0 }));
    liveApps.forEach((app) => {
      const index = indexOf(bookingCreatedAt(app));
      if (index >= 0) months[index].count += 1;
    });
    const max = niceMax(Math.max(...months.map((m) => m.count), 0), 4);
    const peakIdx = months.reduce((best, m, i) => (m.count > months[best].count ? i : best), 0);
    return { months, max, peakIdx: months[peakIdx].count > 0 ? peakIdx : -1 };
  }, [liveApps, bookingsYearMode]);

  const machineryTypeOptions = useMemo(() => [...new Set(
    liveUnits.map((unit) => String(unit.category || "Other").trim() || "Other")
  )].sort((a, b) => a.localeCompare(b)), [liveUnits]);

  const handleCheckAvailability = () => {
    if (!selectedDate || selectedDate < bookingToday()) {
      setAvailResult(null);
      return;
    }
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

  const handleAddReminder = async (event) => {
    event.preventDefault();
    if (reminderSaving) return;
    const dueDate = new Date(reminderDue + ":00+08:00");
    if (!newReminderText.trim() || !(dueDate.getTime() > Date.now())) {
      setReminderError("Enter a reminder and a future due date.");
      return;
    }
    setReminderSaving(true);
    setReminderError("");
    try {
      const { ok, data } = await api("/manager/reminders", {
        method: "POST",
        body: { title: newReminderText.trim(), dueAt: dueDate.toISOString(), advanceMinutes: Number(reminderAdvance) },
      });
      if (!ok) {
        setReminderError(data?.error || "Could not save the reminder.");
        return;
      }
      setReminders(current => [data, ...current.filter(item => item._id !== data._id)]);
      setNewReminderText("");
      setReminderDue("");
      setShowAddReminder(false);
      window.dispatchEvent(new Event("kimpc:manager-reminder-saved"));
    } finally {
      setReminderSaving(false);
    }
  };

  const placeholder = loadingStats ? "…" : null;

  return (
    <div className="wz-dashboard-container">
      {/* ================= Left Navigation Sidebar ================= */}
      <ManagerSidebar />

      {/* ================= Center Content Area ================= */}
      <main className="wz-content-wrapper wz-manager-dashboard">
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

        <section className="wz-manager-welcome" aria-labelledby="manager-welcome-title">
          <div className="wz-manager-welcome-main">
            <h2 id="manager-welcome-title">{greeting}, {user?.fullName?.trim() || "Manager"}</h2>
            <p>Review new booking requests and keep track of machinery out on rent.</p>
            <div className="wz-manager-welcome-links">
              {accessFor("bookings") && <Link to="/booking-approvals">View bookings</Link>}
              {accessFor("calendar") && <Link to="/manager/calendar">Open calendar</Link>}
            </div>
          </div>
          <MachineryPodium units={liveUnits} />
        </section>

        <div className="wz-manager-board">
          {/* 4 KPI Top Cards (live data) */}
          <div className="wz-kpi-grid">
            {/* Net cash flow */}
            <div className="wz-kpi-card">
              <div className="wz-kpi-left">
                <div className="wz-kpi-icon-wrap">
                  ₱
                </div>
                <div>
                  <div className="wz-kpi-label">Net Cash Flow</div>
                  <div className="wz-kpi-value">{placeholder ?? (scheduleAvailable ? formatPeso(stats.netCashFlow) : "—")}</div>
                </div>
              </div>
              <div className="wz-kpi-badge-wrap">
                <span className="wz-trend-subtitle">Payments less refunds and expenses · All time</span>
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

          {/* Earnings Summary Card */}
          <ManagerCashFlowChart liveApps={liveApps} expenses={expenses} loadingStats={loadingStats} />

          <section className="wz-card wz-manager-availability">
            <h2 className="wz-card-title">Machinery Availability</h2>
            <div className="wz-input-row">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 17h18" />
                <circle cx="7" cy="17" r="3" />
                <circle cx="17" cy="17" r="3" />
                <path d="M9 14h6" />
                <path d="M4 14V8h8l4 6" />
              </svg>
              <select aria-label="Machinery type" value={selectedMachineryType} onChange={(e) => setSelectedMachineryType(e.target.value)}>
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
              <input
                aria-label="Availability date"
                aria-invalid={pastAvailabilityDate}
                aria-describedby={pastAvailabilityDate ? "manager-availability-date-error" : undefined}
                type="date"
                min={earliestAvailabilityDate}
                value={selectedDate}
                onChange={(event) => {
                  setSelectedDate(event.target.value);
                  setAvailResult(null);
                }}
              />
            </div>
            {pastAvailabilityDate && (
              <p id="manager-availability-date-error" role="alert">Choose today or a future date.</p>
            )}

            <div className="wz-input-row">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <polyline points="12 6 12 12 16 14" />
              </svg>
              <input
                type="text"
                aria-label="Availability time"
                value={selectedTime}
                onChange={(e) => setSelectedTime(e.target.value)}
                placeholder="10:00 AM"
              />
            </div>

            <button className="wz-btn-check" onClick={handleCheckAvailability} disabled={!selectedDate || pastAvailabilityDate}>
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
          </section>

          <BookingSchedule
            bookings={scheduleAvailable ? liveApps : null}
            loading={loadingStats}
            today={earliestAvailabilityDate}
            showCalendarLink={Boolean(accessFor("calendar"))}
            className="wz-card wz-manager-booking-schedule"
          />

          {canViewBookings && (
            <LatestBookings bookings={liveApps} loading={loadingStats} available={scheduleAvailable} />
          )}

          <div className="wz-card wz-manager-volume">
            <div className="wz-card-header">
              <h2 className="wz-card-title">Bookings Overview</h2>
              <select
                className="wz-dropdown-select"
                value={bookingsYearMode}
                onChange={(e) => setBookingsYearMode(e.target.value)}
                aria-label="Bookings overview year"
              >
                {CHART_PERIODS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>

            <div className="wz-barchart-wrap">
              <svg width="100%" height="100%" viewBox="0 0 540 180" preserveAspectRatio="none">
                {[1, 0.75, 0.5, 0.25, 0].map((f) => {
                  const y = 155 - f * 135;
                  return (
                    <g key={f}>
                      <line x1="38" y1={y} x2="520" y2={y} stroke={f === 0 ? "var(--mgr-border)" : "var(--mgr-grid)"} strokeWidth="1" />
                      <text x="32" y={y + 4} textAnchor="end" fill="var(--mgr-muted)" fontSize="10">
                        {Math.round(bookingsOverview.max * f)}
                      </text>
                    </g>
                  );
                })}

                {bookingsOverview.months.map((m, i) => {
                  const x = 38 + (i + .5) * (482 / bookingsOverview.months.length) - 8;
                  const h = (m.count / bookingsOverview.max) * 135;
                  const isPeak = i === bookingsOverview.peakIdx;
                  return (
                    <g key={m.label}>
                      {m.count > 0 && (
                        <rect x={x} y={155 - h} width="16" height={h} rx="4" ry="4" fill={isPeak ? "var(--mgr-chart-accent)" : "var(--mgr-chart-deep)"}>
                          <title>{`${m.label}: ${m.count} booking${m.count === 1 ? "" : "s"}`}</title>
                        </rect>
                      )}
                      {isPeak && (
                        <text x={x + 8} y={150 - h} textAnchor="middle" fill="var(--mgr-ink)" fontSize="10" fontWeight="800">
                          {m.count}
                        </text>
                      )}
                      <text
                        x={x + 8}
                        y="172"
                        fill={isPeak ? "var(--mgr-chart-accent)" : "var(--mgr-muted)"}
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
                  <text x="280" y="90" textAnchor="middle" fill="var(--mgr-muted)" fontSize="13" fontWeight="600">
                    No bookings recorded in this period
                  </text>
                )}
              </svg>
            </div>
          </div>

          {/* Rent Status Card (Active, Pending, Cancelled) */}
          <div className="wz-card wz-manager-rent">
            <div className="wz-card-header">
              <h2 className="wz-card-title">Rent Status</h2>
              <select
                className="wz-dropdown-select"
                value={rentStatusPeriod}
                onChange={(e) => setRentStatusPeriod(e.target.value)}
                aria-label="Rent status period"
              >
                {CHART_PERIODS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>

            <div className="wz-donut-container">
              <svg className="wz-manager-rent-chart" viewBox="0 0 160 160" aria-hidden="true">
                <circle cx="80" cy="80" r="55" fill="transparent" stroke="var(--mgr-border)" strokeWidth="22" />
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
                <text x="80" y="78" textAnchor="middle" fill="var(--mgr-ink)" fontSize="22" fontWeight="800">
                  {rentStatus.total}
                </text>
                <text x="80" y="96" textAnchor="middle" fill="var(--mgr-muted)" fontSize="10" fontWeight="600">
                  bookings
                </text>
              </svg>
            </div>

            <div className="wz-legend-list">
              {[
                { key: "active", label: "Active", color: "var(--mgr-chart-deep)" },
                { key: "pending", label: "Pending", color: "var(--mgr-chart-accent)" },
                { key: "cancelled", label: "Cancelled", color: "var(--mgr-chart-neutral)" },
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

          <section className="wz-card wz-manager-machinery">
            <h2 id="manager-machinery-units" className="wz-card-title">Machinery Units</h2>
            {liveUnits.length === 0 ? (
              <p style={{ color: "var(--mgr-muted)", fontSize: "0.82rem" }}>
                {loadingStats ? "Loading fleet…" : "No machinery units registered yet."}
              </p>
            ) : (
              <div
                className="wz-machinery-scroll-list"
                role="region"
                aria-labelledby="manager-machinery-units"
                tabIndex={liveUnits.length > 5 ? 0 : undefined}
              >
                {liveUnits.map((unit) => {
                  const id = unit._id || unit.id || unit.unitId;
                  const photo = unit.imageUrl || unit.photos?.[0];
                  const content = (
                    <>
                    <span className="wz-machinery-thumb wz-machinery-unit-icon" aria-hidden="true">
                      {String(unit.category || unit.name || "Equipment").charAt(0).toUpperCase()}
                      {photo && (
                        <img key={photo} src={photo} alt="" loading="lazy"
                          onError={(event) => { event.currentTarget.hidden = true; }} />
                      )}
                    </span>
                    <span className="wz-machinery-info">
                      <span className="wz-machinery-name" title={unit.name}>{unit.name || "Machinery unit"}</span>
                      <span className="wz-machinery-unit-meta">
                        {[unit.unitId, unit.category].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    </>
                  );
                  return id && accessFor("units") ? (
                    <Link className="wz-machinery-type-item wz-machinery-unit-link" key={id}
                      to={`/manager/units?unit=${encodeURIComponent(id)}`}>
                      {content}
                    </Link>
                  ) : (
                    <div className="wz-machinery-type-item" key={id}>{content}</div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Reminders Card */}
          <div id="manager-reminders" className="wz-card wz-manager-notes">
            <div className="wz-card-header">
              <h2 className="wz-card-title">Reminders</h2>
              {canScheduleReminders && <button
                className="wz-icon-btn"
                style={{ width: "30px", height: "30px", fontSize: "1.1rem" }}
                onClick={() => setShowAddReminder(!showAddReminder)}
                title="Add Reminder"
              >
                +
              </button>}
            </div>

            <div className="wz-manager-reminders-scroll" role="region" aria-label="Reminder list" tabIndex={0}>
            {reminderError && <p role="alert">{reminderError}</p>}
            {showAddReminder && canScheduleReminders && (
              <form className="wz-manager-reminder-form" onSubmit={handleAddReminder}>
                <label>Reminder
                  <input required maxLength={140} value={newReminderText}
                    onChange={(event) => setNewReminderText(event.target.value)} />
                </label>
                <label>Due date and time (Philippine time)
                  <input type="datetime-local" required value={reminderDue}
                    onChange={(event) => setReminderDue(event.target.value)} />
                </label>
                <label>Notify me
                  <select value={reminderAdvance} onChange={(event) => setReminderAdvance(event.target.value)}>
                    <option value="0">At the due time</option>
                    <option value="30">30 minutes before</option>
                    <option value="60">1 hour before</option>
                    <option value="120">2 hours before</option>
                    <option value="1440">1 day before</option>
                    <option value="2880">2 days before</option>
                  </select>
                </label>
                <button type="submit" className="wz-btn-check" disabled={reminderSaving}>
                  {reminderSaving ? "Saving…" : "Save reminder"}
                </button>
              </form>
            )}

            <div className="wz-reminders-list">
              {[...reminders].sort((a, b) => {
                const first = Date.parse(a.reminderDueAt);
                const second = Date.parse(b.reminderDueAt);
                return Number(first < reminderSortTime) - Number(second < reminderSortTime) || first - second;
              }).map((item) => (
                <div key={item._id} className="wz-reminder-item">
                  <div className="wz-reminder-icon">!</div>
                  <div className="wz-reminder-content">
                    <p className="wz-reminder-title">{item.message}</p>
                    <span className="wz-reminder-date">{reminderDateTime.format(new Date(item.reminderDueAt))}</span>
                  </div>
                </div>
              ))}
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
              {stats.pendingCount === 0 && reminders.length === 0 && (
                <p style={{ color: "var(--mgr-muted)", fontSize: "0.82rem", margin: 0 }}>No reminders.</p>
              )}
            </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
