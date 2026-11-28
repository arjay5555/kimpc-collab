import React, { useState, useEffect } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useSidebarDrawerBehavior, SidebarDrawerBackdrop, setSidebarDrawerOpen, SIDEBAR_DRAWER_ID } from "./SidebarDrawer";
import { api } from "../services/api";

export default function ManagerSidebar() {
  const location = useLocation();
  const navigate = useNavigate();
  const currentPath = location.pathname;
  const drawerOpen = useSidebarDrawerBehavior();

  const isFinancialsActive =
    currentPath.startsWith("/manager/financials") ||
    currentPath.startsWith("/financials");

  const [financialsOpen, setFinancialsOpen] = useState(isFinancialsActive);

  useEffect(() => {
    if (isFinancialsActive) {
      setFinancialsOpen(true);
    }
  }, [currentPath, isFinancialsActive]);

  const isDashboardActive = currentPath === "/manager";
  const isBookingsActive =
    currentPath === "/booking-approvals" ||
    currentPath.startsWith("/manager/bookings");
  const isUnitsActive =
    currentPath === "/manager/units" || currentPath === "/units";
  const isCalendarActive =
    currentPath === "/manager/calendar" || currentPath === "/calendar";
  const isDriversActive =
    currentPath === "/manager/drivers" || currentPath === "/drivers";
  const isPaymentsActive =
    currentPath === "/manager/financials/payments" ||
    currentPath === "/financials/payments" ||
    currentPath === "/manager/financials" ||
    currentPath === "/financials";
  const isExpensesActive =
    currentPath === "/manager/financials/expenses" ||
    currentPath === "/financials/expenses";
  const isReportsActive =
    currentPath === "/manager/reports" ||
    currentPath.startsWith("/manager/reports");
  const isMessagesActive =
    currentPath === "/manager/messages" ||
    currentPath === "/messages" ||
    currentPath.startsWith("/manager/messages");

  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    let isMounted = true;
    const fetchUnread = async () => {
      try {
        const res = await api("/manager/messages");
        if (isMounted && res.ok && res.data) {
          const count = (res.data.messages || []).filter((m) => m.status === "unread").length;
          setUnreadCount(count);
        }
      } catch (err) {
        // ignore
      }
    };
    fetchUnread();
    const timer = setInterval(fetchUnread, 15000);
    return () => {
      isMounted = false;
      clearInterval(timer);
    };
  }, []);

  return (
    <>
    <SidebarDrawerBackdrop open={drawerOpen} />
    <aside
      id={SIDEBAR_DRAWER_ID}
      className={`wz-sidebar ${drawerOpen ? "is-open" : ""}`}
      aria-label="Main navigation"
      onClick={(e) => { if (e.target.closest("a")) setSidebarDrawerOpen(false); }}
    >
      <button
        type="button"
        className="wz-sidebar-close"
        aria-label="Close navigation menu"
        onClick={() => setSidebarDrawerOpen(false)}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
      {/* Brand Header */}
      <Link to="/manager" className="wz-brand" style={{ display: "flex", alignItems: "center", gap: "8px", textDecoration: "none" }}>
        <img
          src="/images/kimpc logo.png"
          alt="KIMPC Logo"
          style={{ width: "28px", height: "28px", objectFit: "contain", borderRadius: "6px" }}
        />
        <div style={{ display: "flex", flexDirection: "column", lineHeight: 1.1 }}>
          <span style={{ fontSize: "0.98rem", fontWeight: 800, color: "#0f172a", letterSpacing: "0.02em" }}>KIMPC</span>
          <span style={{ fontSize: "0.62rem", fontWeight: 600, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.04em" }}>Cooperative</span>
        </div>
      </Link>

      {/* Navigation Links */}
      <nav className="wz-nav">
        {/* Dashboard */}
        <Link
          to="/manager"
          className={`wz-nav-item ${isDashboardActive ? "active" : ""}`}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="3" width="7" height="7" rx="1.5" />
            <rect x="14" y="3" width="7" height="7" rx="1.5" />
            <rect x="14" y="14" width="7" height="7" rx="1.5" />
            <rect x="3" y="14" width="7" height="7" rx="1.5" />
          </svg>
          <span>Dashboard</span>
        </Link>

        {/* Bookings */}
        <Link
          to="/booking-approvals"
          className={`wz-nav-item ${isBookingsActive ? "active" : ""}`}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="9 11 12 14 22 4" />
            <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
          </svg>
          <span>Bookings</span>
        </Link>

        {/* Units */}
        <Link
          to="/manager/units"
          className={`wz-nav-item ${isUnitsActive ? "active" : ""}`}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2" />
            <circle cx="7" cy="17" r="2" />
            <circle cx="17" cy="17" r="2" />
          </svg>
          <span>Units</span>
        </Link>

        {/* Calendar */}
        <Link
          to="/manager/calendar"
          className={`wz-nav-item ${isCalendarActive ? "active" : ""}`}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
            <line x1="16" y1="2" x2="16" y2="6" />
            <line x1="8" y1="2" x2="8" y2="6" />
            <line x1="3" y1="10" x2="21" y2="10" />
          </svg>
          <span>Calendar</span>
        </Link>

        {/* Drivers */}
        <Link
          to="/manager/drivers"
          className={`wz-nav-item ${isDriversActive ? "active" : ""}`}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
            <line x1="8" y1="21" x2="16" y2="21" />
            <line x1="12" y1="17" x2="12" y2="21" />
          </svg>
          <span>Drivers</span>
        </Link>

        {/* Financials (Dropdown) */}
        <div
          className={`wz-nav-parent ${financialsOpen ? "active-parent" : ""}`}
          onClick={() => setFinancialsOpen((prev) => !prev)}
        >
          <div className="wz-nav-parent-left">
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="12" cy="12" r="10" />
              <path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8" />
              <line x1="12" y1="6" x2="12" y2="8" />
              <line x1="12" y1="16" x2="12" y2="18" />
            </svg>
            <span>Financials</span>
          </div>
          <span className="wz-nav-chevron">
            {financialsOpen ? "▲" : "▼"}
          </span>
        </div>

        {financialsOpen && (
          <div className="wz-nav-submenu">
            <Link
              to="/manager/financials/payments"
              className={`wz-nav-subitem ${isPaymentsActive ? "active" : ""}`}
            >
              Payments
            </Link>
            <Link
              to="/manager/financials/expenses"
              className={`wz-nav-subitem ${isExpensesActive ? "active" : ""}`}
            >
              Expenses
            </Link>
          </div>
        )}

        {/* Reports */}
        <Link
          to="/manager/reports"
          className={`wz-nav-item ${isReportsActive ? "active" : ""}`}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <polyline points="14 2 14 8 20 8" />
            <line x1="16" y1="13" x2="8" y2="13" />
            <line x1="16" y1="17" x2="8" y2="17" />
            <polyline points="10 9 9 9 8 9" />
          </svg>
          <span>Reports</span>
        </Link>

        {/* Messages */}
        <Link
          to="/manager/messages"
          className={`wz-nav-item ${isMessagesActive ? "active" : ""}`}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          <span>Messages</span>
          {unreadCount > 0 && <span className="wz-nav-badge">{unreadCount}</span>}
        </Link>
      </nav>
    </aside>
    </>
  );
}
