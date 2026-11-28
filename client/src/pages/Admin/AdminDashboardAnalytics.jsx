import React, { useEffect, useMemo, useState } from "react";
import AdminTablePagination from "../../components/AdminTablePagination";
import { useAdminTablePage } from "../../utils/adminTablePagination";
import { Link } from "react-router-dom";
import AdminCashFlowChart from "./AdminCashFlowChart";
import PremiumIcon from "../../components/PremiumIcon";
import { listCashMovements } from "../../utils/paymentSummary";

const localDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", year: "numeric", month: "2-digit", day: "2-digit" });
const localHour = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Manila", hour: "2-digit", hourCycle: "h23" });
const dateHeading = new Intl.DateTimeFormat("en-PH", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
const shortDate = new Intl.DateTimeFormat("en-PH", { timeZone: "UTC", month: "short", day: "numeric" });
const shortDay = new Intl.DateTimeFormat("en-PH", { timeZone: "UTC", weekday: "short" });
const money = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", maximumFractionDigits: 2 });
const count = new Intl.NumberFormat("en-PH");
const fleetStages = [
  { label: "On rent", color: "var(--chart-blue)" },
  { label: "Available", color: "var(--chart-teal)" },
  { label: "Maintenance or repair", color: "var(--chart-amber)" },
  { label: "Retired or other", color: "var(--chart-gray)" },
];

function dateKey(date) {
  const parts = Object.fromEntries(localDate.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month.padStart(2, "0")}-${parts.day.padStart(2, "0")}`;
}

function weekFor(today) {
  const date = new Date(today + "T00:00:00Z");
  const monday = date.getUTCDate() - (date.getUTCDay() + 6) % 7;
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(date);
    day.setUTCDate(monday + index);
    return day;
  });
}

function bookingDate(value) {
  if (!value) return "—";
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) ? shortDate.format(date) : "—";
}

function summarize(bookings, units, today) {
  const pending = (bookings ?? []).filter(({ status }) => status === "Pending");
  const rented = (bookings ?? []).filter(({ status }) => status === "Checked-Out");
  const overdue = rented.filter(({ endDate }) => endDate && endDate < today);
  const cancellations = (bookings ?? []).filter(({ status }) => status === "Cancellation Requested");
  const checkedOutIds = new Set(rented.map(({ machineryUnitId }) => machineryUnitId).filter(Boolean));
  const fleet = [0, 0, 0, 0];
  for (const unit of units ?? []) {
    if (checkedOutIds.has(unit.unitId)) fleet[0] += 1;
    else if (["Maintenance", "Repair", "Under Maintenance"].includes(unit.status) || unit.operatingCondition === "Under Maintenance") fleet[2] += 1;
    else if (["Available", "Operational"].includes(unit.status) || unit.operatingCondition === "Operational") fleet[1] += 1;
    else fleet[3] += 1;
  }
  return { pending, rented, overdue, cancellations, fleet };
}

function BookingSchedule({ bookings, loading, today }) {
  const [selectedDay, setSelectedDay] = useState(null);
  const days = weekFor(today);
  const day = days.find((entry) => entry.toISOString().slice(0, 10) === selectedDay)
    ?? new Date(today + "T00:00:00Z");
  const key = day.toISOString().slice(0, 10);
  const events = (bookings ?? []).flatMap((booking) => {
    const items = [];
    if (booking.status === "Approved" && booking.startDate === key) items.push({ booking, label: "Pick-up" });
    if (["Approved", "Checked-Out"].includes(booking.status) && booking.endDate === key) items.push({ booking, label: "Return" });
    return items;
  });

  return (
    <section className="admin-chart admin-schedule" aria-labelledby="schedule-heading">
      <div className="admin-overview-heading">
        <div><h2 id="schedule-heading">Booking schedule</h2><p>{dateHeading.format(day)}</p></div>
        <Link className="admin-overview-link" to="/manager/calendar"><PremiumIcon name="calendar" size={18} /> Calendar</Link>
      </div>
      <div className="admin-schedule-week" aria-label="Select a day this week">
        {days.map((entry) => {
          const value = entry.toISOString().slice(0, 10);
          return <button type="button" key={value} aria-pressed={key === value} aria-label={dateHeading.format(entry)} onClick={() => setSelectedDay(value)}>
            <span>{shortDay.format(entry)}</span><strong>{entry.getUTCDate()}</strong>
          </button>;
        })}
      </div>
      {events.length ? (
        <ul className="admin-ops-list admin-schedule-events">
            {events.map(({ booking, label }) => <li key={booking._id + label}>
              <span><strong>{booking.equipment || "Machinery booking"}</strong><small>{booking.memberName}</small></span>
              <span className="admin-ops-pill">{label}</span>
            </li>)}
        </ul>
      ) : <p className="admin-ops-empty">{bookings ? "No scheduled handovers for this day." : loading ? "Loading schedule…" : "Schedule unavailable."}</p>}
    </section>
  );
}

export default function AdminDashboardAnalytics({ name, units, bookings, accounts, expenses, loading, onRefresh }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const clock = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(clock);
  }, []);
  const today = dateKey(now);
  const hour = Number(localHour.format(now));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const { pending, rented, overdue, cancellations, fleet } = useMemo(() => summarize(bookings, units, today), [bookings, units, today]);
  const fleetTotal = units?.length;
  let fleetOffset = 0;
  const fleetSegments = fleetTotal ? fleetStages.map(({ color }, index) => {
    const start = fleetOffset;
    fleetOffset += fleet[index];
    return `${color} ${start / fleetTotal * 100}% ${fleetOffset / fleetTotal * 100}%`;
  }) : [];
  const pendingAccounts = accounts?.filter((account) =>
    !account.isArchived && account.verificationStatus !== "declined" &&
    (account.verificationStatus === "pending" || !account.emailVerified)
  ).length;
  const activeAccounts = accounts?.filter((account) =>
    account.emailVerified && !account.isArchived && !account.isSuspended &&
    !["pending", "declined"].includes(account.verificationStatus)
  ).length;
  const incomeEntries = useMemo(() => bookings && listCashMovements(bookings).flatMap(({ date, amount }) => {
    const when = new Date(date);
    if (!date || !Number.isFinite(when.getTime())) return [];
    const key = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : dateKey(when);
    return [{ date: key, amount }];
  }), [bookings]);
  const expenseEntries = useMemo(() => expenses?.flatMap((expense) => {
    const date = typeof expense?.date === "string" ? expense.date.slice(0, 10) : "";
    const amount = Number(expense?.amount);
    return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(amount) ? [{ date, amount }] : [];
  }), [expenses]);
  const sumThisMonth = (entries) => entries?.reduce((total, { date, amount }) =>
    date.startsWith(today.slice(0, 7)) && date <= today ? total + amount : total, 0);
  const monthIncome = sumThisMonth(incomeEntries);
  const monthExpenses = sumThisMonth(expenseEntries);
  const metrics = [
    { label: "Active rentals", value: bookings ? count.format(rented.length) : "—", detail: "Checked-out bookings", icon: "fleet", tone: "teal" },
    { label: "Income", value: monthIncome == null ? "—" : money.format(monthIncome), detail: "Net payments this month", icon: "tag", tone: "blue" },
    { label: "Expenses", value: monthExpenses == null ? "—" : money.format(monthExpenses), detail: "This month · recorded on this browser", icon: "layers", tone: "purple" },
    { label: "Active accounts", value: activeAccounts == null ? "—" : count.format(activeAccounts), detail: "Verified members and staff", icon: "operator", tone: "amber" },
  ];
  const attention = [
    { label: "Overdue returns", total: overdue.length, icon: "calendar", tone: "red", to: "/manager/bookings" },
    { label: "Awaiting approval", total: pending.length, icon: "steps", tone: "amber", to: "/manager/bookings" },
    { label: "Cancellation requests", total: cancellations.length, icon: "bell", tone: "blue", to: "/manager/bookings" },
    { label: "Maintenance or repair", total: fleet[2], icon: "wrench", tone: "teal", to: "/manager/units" },
  ].filter(({ total }) => total > 0);
  const attentionTotal = attention.reduce((total, item) => total + item.total, 0);
  const bookingPage = useAdminTablePage(bookings ?? []);

  return (
    <section className="admin-analytics" aria-labelledby="operations-heading">
      <div className="admin-ops-greeting">
        <h2 id="operations-heading">{greeting}, {name?.trim().split(/\s+/)[0] || "Admin"}</h2>
        <button className="admin-overview-refresh" type="button" onClick={onRefresh} disabled={loading}>
          <PremiumIcon name="live" size={17} /> {loading ? "Refreshing…" : "Refresh dashboard"}
        </button>
      </div>

      <div className="admin-ops-split admin-ops-top">
        <section className="admin-analytics-header" aria-labelledby="administration-overview-heading">
          <div>
            <h2 id="administration-overview-heading">Administration overview</h2>
            <p>Oversee account access, verify registrations, and review activity across the cooperative.</p>
            <div className="admin-ops-hero-actions">
              <Link to="/account-management" className="admin-ops-hero-link">Manage accounts <PremiumIcon name="arrow" size={17} /></Link>
              <Link to="/audit-logs" className="admin-ops-hero-link admin-ops-hero-secondary">View audit logs</Link>
            </div>
          </div>
          <dl className="admin-hero-accounts">
            <div><dt>Active accounts</dt><dd>{activeAccounts == null ? "—" : count.format(activeAccounts)}</dd></div>
            <div><dt>Pending verification</dt><dd>{pendingAccounts == null ? "—" : count.format(pendingAccounts)}</dd></div>
          </dl>
        </section>
        <BookingSchedule bookings={bookings} loading={loading} today={today} />
      </div>

      <ul className="admin-analytics-metrics">
        {metrics.map(({ label, value, detail, icon, tone }) => (
          <li className="admin-analytics-metric" data-tone={tone} key={label}>
            <span className="admin-analytics-icon"><PremiumIcon name={icon} size={20} /></span>
            <span className="admin-analytics-label">{label}</span>
            <strong className="admin-analytics-value">{value}</strong>
            <p>{detail}</p>
          </li>
        ))}
      </ul>

      <div className="admin-ops-split admin-analytics-charts admin-cash-flow-row">
        <AdminCashFlowChart income={incomeEntries} expenses={expenseEntries} today={today} loading={loading} />

        <section className="admin-chart admin-attention-card" aria-labelledby="attention-heading">
          <div className="admin-overview-heading">
            <h2 id="attention-heading">Needs attention</h2>
            {attentionTotal > 0 && <span className="admin-panel-count">{count.format(attentionTotal)} {attentionTotal === 1 ? "item" : "items"}</span>}
          </div>
          {attention.length > 0 && <ul className="admin-attention-list">{attention.map(({ label, total, icon, tone, to }) => <li key={label}>
            <Link to={to} data-tone={tone}>
              <span className="admin-attention-icon"><PremiumIcon name={icon} size={17} /></span>
              <span>{label}</span>
              <strong>{count.format(total)}</strong>
              <PremiumIcon name="arrow" size={15} />
            </Link>
          </li>)}</ul>}
          {units && bookings ? !attention.length && <div className="admin-attention-clear">
            <span className="admin-attention-icon"><PremiumIcon name="ready" size={18} /></span>
            <p>No issues to review.</p>
          </div> :
            <p className="admin-ops-empty">{loading ? "Checking operational data…" : "Some operational data is unavailable."}</p>}
        </section>
      </div>

      <div className="admin-ops-split admin-analytics-charts">
        <section className="admin-chart" aria-labelledby="recent-bookings-heading">
          <div className="admin-overview-heading"><h2 id="recent-bookings-heading">Recent bookings</h2><Link className="admin-overview-link" to="/manager/bookings">View all <PremiumIcon name="arrow" size={16} /></Link></div>
          {bookingPage.total ? <div className="admin-ops-table-wrap" role="region" aria-label="Recent booking records" tabIndex={0}>
            <table className="admin-ops-table">
              <thead><tr><th>Member</th><th>Machine</th><th>Period</th><th>Amount</th><th>Status</th></tr></thead>
              <tbody>{bookingPage.rows.map((booking) => {
                const status = booking.status === "Checked-Out" && booking.endDate && booking.endDate < today ? "Overdue" : booking.status;
                return <tr key={booking._id}>
                  <td><strong>{booking.memberName || "—"}</strong></td><td>{booking.equipment || "—"}</td>
                  <td>{bookingDate(booking.startDate)} – {bookingDate(booking.endDate)}</td>
                  <td>{booking.totalAmount == null ? "—" : money.format(booking.totalAmount)}</td>
                  <td><span className="admin-ops-pill" data-status={status}>{status || "—"}</span></td>
                </tr>;
              })}</tbody>
            </table>
          </div> : <p className="admin-ops-empty">{bookings ? "No bookings yet." : loading ? "Loading bookings…" : "Bookings are unavailable."}</p>}
          <AdminTablePagination label="Recent bookings" {...bookingPage} />
        </section>

        <section className="admin-chart admin-fleet-card" aria-labelledby="booking-status-heading">
          <div className="admin-overview-heading">
            <h2 id="booking-status-heading">Fleet status</h2>
          </div>
          {units && bookings ? (
            <div className="admin-fleet-breakdown">
              <div className="admin-fleet-ring" style={{
                background: fleetTotal ? `conic-gradient(${fleetSegments.join(", ")})` : "var(--admin-inset)",
              }}>
                <div><strong>{count.format(fleetTotal)}</strong><span>{fleetTotal === 1 ? "machine" : "machines"}</span></div>
              </div>
              <dl className="admin-fleet-status-list">
                {fleetStages.map(({ label, color }, index) => <div key={label}>
                  <dt><span aria-hidden="true" style={{ background: color }} />{label}</dt>
                  <dd>{count.format(fleet[index])}</dd>
                </div>)}
              </dl>
            </div>
          ) : <p className="admin-chart-empty">{loading ? "Loading fleet…" : "Fleet status is unavailable."}</p>}
        </section>
      </div>
    </section>
  );
}
