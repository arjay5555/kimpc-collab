import React, { useState } from "react";
import { Link } from "react-router-dom";
import PremiumIcon from "./PremiumIcon";

const dateHeading = new Intl.DateTimeFormat("en-PH", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });
const shortDay = new Intl.DateTimeFormat("en-PH", { timeZone: "UTC", weekday: "short" });

function weekFor(today) {
  const date = new Date(today + "T00:00:00Z");
  const monday = date.getUTCDate() - (date.getUTCDay() + 6) % 7;
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(date);
    day.setUTCDate(monday + index);
    return day;
  });
}

export default function BookingSchedule({ bookings, loading, today, className = "admin-chart", showCalendarLink = true }) {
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
    <section className={className + " admin-schedule"} aria-labelledby="schedule-heading">
      <div className="admin-overview-heading">
        <div><h2 id="schedule-heading">Booking schedule</h2><p>{dateHeading.format(day)}</p></div>
        {showCalendarLink && <Link className="admin-overview-link" to="/manager/calendar"><PremiumIcon name="calendar" size={18} /> Calendar</Link>}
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
      ) : <p className="admin-ops-empty">{loading ? "Loading schedule…" : bookings ? "No scheduled handovers for this day." : "Schedule unavailable."}</p>}
    </section>
  );
}
