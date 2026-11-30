import React, { useState, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { getCoverPermissions, featureForPath, accessFor } from "../services/coverAccess";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import AdminTopbar from "./AdminTopbar";
import ProfileDropdown from "./ProfileDropdown";
import AdminNotifications from "./AdminNotifications";
import PremiumIcon from "./PremiumIcon";
import { useAdminNotificationPreferences } from "../utils/adminNotificationPreferences";
import "../styles/manager-portal.css";
import { SidebarToggleButton } from "./SidebarDrawer";

export default function ManagerTopbar(props) {
  const { user } = useAuth();
  return user?.role === "admin" ? <AdminTopbar {...props} /> : <ManagerPortalTopbar {...props} />;
}

function ManagerPortalTopbar({
  title = "Dashboard",
  subtitle = "",
  searchQuery = "",
  onSearchChange = null,
  searchPlaceholder = "Search...",
}) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const coverPerms = getCoverPermissions();
  const pageFeature = featureForPath(pathname);
  const isViewOnly = Boolean(coverPerms && pageFeature && accessFor(pageFeature, coverPerms) === "view");

  // Dropdowns / Modals
  const [profileOpen, setProfileOpen] = useState(false);
  const navigate = useNavigate();
  const { preferences } = useAdminNotificationPreferences(user?.email);
  const [savedAvatar, setSavedAvatar] = useState("");
  useEffect(() => {
    let active = true;
    api("/auth/me").then(({ ok, data }) => {
      if (active && ok) setSavedAvatar(data?.avatar || "");
    });
    return () => { active = false; };
  }, [user?.email]);
  const avatar = user?.avatar ?? savedAvatar;

  return (
    <>
      <header className="wz-topbar wz-manager-topbar">
        {/* Title */}
        <div className="wz-topbar-lead">
          <SidebarToggleButton />
          <div>
            <h1 className="wz-topbar-title">
              {title}
              {isViewOnly && (
                <span
                  title="An administrator gave you view-only access to this page. Changes will be refused."
                  style={{ marginLeft: "8px", padding: "2px 8px", borderRadius: "10px", fontSize: "0.7rem", fontWeight: 700, background: "#fef3c7", color: "#92400e", verticalAlign: "middle" }}
                >
                  View only
                </span>
              )}
            </h1>
            {subtitle && (
              <p style={{ margin: "2px 0 0", fontSize: "0.8rem", color: "var(--wz-text-muted, #64748b)" }}>
                {subtitle}
              </p>
            )}
          </div>
        </div>

        {onSearchChange && (
          <div className="wz-manager-header-search">
            <PremiumIcon name="search" size={16} />
            <input
              type="search"
              aria-label={searchPlaceholder}
              placeholder={searchPlaceholder}
              value={searchQuery}
              onChange={(event) => onSearchChange(event.target.value)}
            />
          </div>
        )}
        <div className="wz-topbar-actions">
          <AdminNotifications key={user?.email} email={user?.email} manager />

          {/* ================= Profile Pill with Log Out in Dropdown ================= */}
          <div className="wz-profile-wrapper">
            <button
              type="button"
              className="wz-user-pill"
              onClick={() => setProfileOpen((p) => !p)}
              aria-label="Profile and settings"
              aria-expanded={profileOpen}
            >
              <span
                className="wz-avatar"
                style={{
                  background: "#166534",
                  color: "#ffffff",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontWeight: 800,
                  fontSize: "0.92rem",
                }}
              >
                {avatar ? <img src={avatar} alt="" /> : <PremiumIcon name="profile" size={19} />}
              </span>
              <span className="wz-user-info">
                <span className="wz-user-name">{user?.fullName || "Operations Manager"}</span>
                {preferences.showRole && <span className="wz-user-role" style={{ color: "#166534", fontWeight: 600 }}>Manager</span>}
              </span>
              <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ marginLeft: "4px", color: "var(--wz-text-muted, #64748b)" }}>
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>

            {/* Profile Dropdown Component */}
            <ProfileDropdown
              isOpen={profileOpen}
              onClose={() => setProfileOpen(false)}
              onOpenSettings={() => navigate("/manager/settings")}
            />
          </div>
        </div>
      </header>

    </>
  );
}

