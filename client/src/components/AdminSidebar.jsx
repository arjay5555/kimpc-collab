import React from "react";
import { Link, NavLink, matchPath, useLocation } from "react-router-dom";
import PremiumIcon from "./PremiumIcon";
import "../styles/manager-portal.css";
import { systemSettingsBase, systemSettingsPages } from "../pages/Admin/systemSettingsPages";
import { useAuth } from "../context/AuthContext";
import { useAdminNotificationPreferences } from "../utils/adminNotificationPreferences";
import { useSidebarDrawerBehavior, SidebarDrawerBackdrop, setSidebarDrawerOpen, SIDEBAR_DRAWER_ID } from "./SidebarDrawer";

const operationsLinks = [
  { to: "/manager/bookings", label: "Bookings", icon: "steps", aliases: ["/booking-approvals"] },
  { to: "/manager/units", label: "Machinery Units", icon: "fleet", aliases: ["/units"] },
  { to: "/manager/calendar", label: "Calendar", icon: "calendar", aliases: ["/calendar"] },
  { to: "/manager/drivers", label: "Drivers", icon: "drivers", aliases: ["/drivers"] },
  { to: "/manager/financials/payments", label: "Payments", icon: "tag", aliases: ["/manager/financials", "/financials", "/financials/payments", "/manager/payments"] },
  { to: "/manager/financials/expenses", label: "Expenses", icon: "layers", aliases: ["/financials/expenses", "/manager/expenses"] },
];

const settingsLinks = [
  { to: systemSettingsBase + "/organization", label: "Organization & Website", icon: "profile",
    aliases: ["branding", "website"].map((id) => systemSettingsBase + "/" + id) },
  ...systemSettingsPages.filter(({ id }) => id === "payment")
    .map(({ id, label, icon }) => ({ to: systemSettingsBase + "/" + id, label, icon })),
];

function SidebarSection({ id, label, children }) {
  return (
    <section className="wz-admin-nav-section" aria-labelledby={id}>
      <h2 id={id}>{label}</h2>
      {children}
    </section>
  );
}

function SidebarLinks({ links }) {
  const { pathname } = useLocation();
  return links.map(({ to, label, icon, aliases = [] }) => {
    const active = [to, ...aliases].some((path) => matchPath(path, pathname));
    return (
      <Link key={to} to={to} className={`wz-nav-item ${active ? "active" : ""}`}
        aria-current={active ? "page" : undefined}>
        <PremiumIcon name={icon} size={20} strokeWidth={2} />
        <span>{label}</span>
      </Link>
    );
  });
}

export default function AdminSidebar() {
  const { user } = useAuth();
  const { preferences } = useAdminNotificationPreferences(user?.email);
  const drawerOpen = useSidebarDrawerBehavior();

  return (
    <>
    <SidebarDrawerBackdrop open={drawerOpen} />
    <aside
      id={SIDEBAR_DRAWER_ID}
      className={`wz-sidebar wz-admin-sidebar ${drawerOpen ? "is-open" : ""} ${preferences.compactSidebar ? "wz-sidebar--compact" : ""}`}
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
      <Link to="/admin" className="wz-brand" style={{ display: "flex", alignItems: "center", gap: "8px", textDecoration: "none" }}>
        <img
          src="/api/public/system-logo"
          alt="KIMPC Logo"
          style={{ width: "28px", height: "28px", objectFit: "contain", borderRadius: "6px" }}
        />
        <div style={{ display: "flex", flexDirection: "column", lineHeight: 1.1 }}>
          <span style={{ fontSize: "0.98rem", fontWeight: 800, color: "var(--wz-text, #0f172a)", letterSpacing: "0.02em" }}>KIMPC</span>
          <span style={{ fontSize: "0.62rem", fontWeight: 600, color: "#64748b", textTransform: "uppercase", letterSpacing: "0.04em" }}>Administrator</span>
        </div>
      </Link>

      {/* Navigation Links */}
      <nav className="wz-nav wz-admin-nav">
        <SidebarSection id="admin-nav-administration" label="Administration">
          {/* Dashboard */}
          <NavLink
            to="/admin"
            end className="wz-nav-item"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="3" width="7" height="7" rx="1.5" />
              <rect x="14" y="3" width="7" height="7" rx="1.5" />
              <rect x="14" y="14" width="7" height="7" rx="1.5" />
              <rect x="3" y="14" width="7" height="7" rx="1.5" />
            </svg>
            <span>Dashboard</span>
          </NavLink>

          {/* Account Management & Roles */}
          <NavLink
            to="/account-management"
            end className="wz-nav-item"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
            <span>Accounts</span>
          </NavLink>

          {/* Reports */}
          <NavLink
            to="/admin/reports"
            end className="wz-nav-item"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="18" y1="20" x2="18" y2="10" />
              <line x1="12" y1="20" x2="12" y2="4" />
              <line x1="6" y1="20" x2="6" y2="14" />
            </svg>
            <span>Reports</span>
          </NavLink>

        </SidebarSection>
        <SidebarSection id="admin-nav-configuration" label="System Configuration">
          <SidebarLinks links={settingsLinks} />
          {/* Integrations & API Keys */}
          <NavLink
            to="/admin/integrations"
            end className="wz-nav-item"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 22v-5" />
              <path d="M9 8V2" />
              <path d="M15 2v6" />
              <path d="M18 8v5a6 6 0 0 1-12 0V8z" />
            </svg>
            <span>Integrations</span>
          </NavLink>

          {/* Audit Logs */}
          <NavLink
            to="/audit-logs"
            end className="wz-nav-item"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              <polyline points="9 12 11 14 15 10" />
            </svg>
            <span>Audit Logs</span>
          </NavLink>

        </SidebarSection>
        <SidebarSection id="admin-nav-operations" label="Operations">
          <SidebarLinks links={operationsLinks} />
        </SidebarSection>
      </nav>
    </aside>
    </>
  );
}
