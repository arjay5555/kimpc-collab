import React, { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import MemberNotifications from "./MemberNotifications";
import ProfileDropdown from "./ProfileDropdown";
import SettingsModal from "./SettingsModal";
import { SidebarToggleButton } from "./SidebarDrawer";

export default function MemberTopbar({
  title = "Member Dashboard",
  subtitle = "",
  searchQuery = "",
  onSearchChange = null,
  searchPlaceholder = "Search machinery, bookings...",
}) {
  const { user } = useAuth();
  const navigate = useNavigate();

  // Dropdowns / Modals
  const [profileOpen, setProfileOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState("account");

  // Search expansion state
  const [isSearchExpanded, setIsSearchExpanded] = useState(Boolean(searchQuery));
  const searchInputRef = useRef(null);
  const searchContainerRef = useRef(null);

  // Click outside to collapse search
  useEffect(() => {
    function handleClickOutside(event) {
      if (
        isSearchExpanded &&
        !searchQuery &&
        searchContainerRef.current &&
        !searchContainerRef.current.contains(event.target)
      ) {
        setIsSearchExpanded(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [isSearchExpanded, searchQuery]);

  // Expand if searchQuery is updated externally
  useEffect(() => {
    if (searchQuery) {
      setIsSearchExpanded(true);
    }
  }, [searchQuery]);

  // Focus input when expanded
  useEffect(() => {
    if (isSearchExpanded && searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, [isSearchExpanded]);

  const handleOpenSettings = (tab = "account") => {
    setSettingsInitialTab(tab);
    setSettingsModalOpen(true);
  };

  return (
    <>
      <header className="wz-topbar">
        {/* Title */}
        <div className="wz-topbar-lead">
          <SidebarToggleButton />
          <div>
            <h1 className="wz-topbar-title">{title}</h1>
            {subtitle && (
              <p style={{ margin: "2px 0 0", fontSize: "0.8rem", color: "#64748b" }}>
                {subtitle}
              </p>
            )}
          </div>
        </div>

        {/* Topbar Actions */}
        <div className="wz-topbar-actions">
          {/* Optional Search */}
          {onSearchChange ? (
            isSearchExpanded ? (
              <div
                ref={searchContainerRef}
                style={{
                  position: "relative",
                  display: "flex",
                  alignItems: "center",
                  animation: "fadeIn 0.15s ease-out",
                }}
              >
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder={searchPlaceholder}
                  value={searchQuery}
                  onChange={(e) => onSearchChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      if (!searchQuery) {
                        setIsSearchExpanded(false);
                      } else {
                        onSearchChange("");
                      }
                    }
                  }}
                  style={{
                    padding: "8px 30px 8px 34px",
                    fontSize: "0.84rem",
                    borderRadius: "20px",
                    border: "1px solid var(--wz-border, #cbd5e1)",
                    background: "var(--wz-card-bg, #ffffff)",
                    color: "var(--wz-text, #0f172a)",
                    outline: "none",
                    width: "230px",
                    boxShadow: "0 1px 3px rgba(0,0,0,0.04)",
                  }}
                />
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="#64748b"
                  strokeWidth="2.5"
                  style={{ position: "absolute", left: "11px", pointerEvents: "none" }}
                >
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
                <button
                  type="button"
                  title="Close search"
                  aria-label="Close search"
                  onClick={() => {
                    onSearchChange("");
                    setIsSearchExpanded(false);
                  }}
                  style={{
                    position: "absolute",
                    right: "8px",
                    background: "transparent",
                    border: "none",
                    cursor: "pointer",
                    color: "#94a3b8",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    padding: "3px",
                    borderRadius: "50%",
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.color = "#334155")}
                  onMouseLeave={(e) => (e.currentTarget.style.color = "#94a3b8")}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                    <line x1="18" y1="6" x2="6" y2="18" />
                    <line x1="6" y1="6" x2="18" y2="18" />
                  </svg>
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="wz-icon-btn"
                title="Search"
                aria-label="Search"
                onClick={() => setIsSearchExpanded(true)}
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="11" cy="11" r="8" />
                  <line x1="21" y1="21" x2="16.65" y2="16.65" />
                </svg>
              </button>
            )
          ) : null}

          {/* ================= Notifications Icon (Bell) ================= */}
          <MemberNotifications key={user?.email || user?.id} user={user} />

          {/* ================= Desktop-Only: Settings & Profile (Hidden on Phone Size) ================= */}
          <div className="member-topbar-desktop-only" style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            {/* Settings Icon (Gear) */}
            <button
              type="button"
              className="wz-icon-btn"
              title="Account, Notifications & System Settings"
              aria-label="Settings"
              onClick={() => navigate("/member/settings")}
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>

            {/* Profile Pill with Dropdown */}
            <div className="wz-profile-wrapper">
              <div
                className="wz-user-pill"
                onClick={() => setProfileOpen((p) => !p)}
                title="Click to view your profile and settings"
                style={{ cursor: "pointer" }}
              >
                <div
                  className="wz-avatar"
                  style={{
                    background: "#15803d",
                    color: "#ffffff",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontWeight: 800,
                    fontSize: "0.92rem",
                    overflow: "hidden",
                  }}
                >
                  {user?.avatar || localStorage.getItem(`kimpc-avatar-${user?.email}`) ? (
                    <img
                      src={user?.avatar || localStorage.getItem(`kimpc-avatar-${user?.email}`)}
                      alt="Avatar"
                      style={{ width: "100%", height: "100%", objectFit: "cover" }}
                    />
                  ) : user?.fullName ? (
                    user.fullName[0].toUpperCase()
                  ) : (
                    "M"
                  )}
                </div>
                <div className="wz-user-info">
                  <span className="wz-user-name">{user?.fullName || "Member"}</span>
                  <span className="wz-user-role" style={{ color: "#15803d", fontWeight: 600 }}>Member</span>
                </div>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ marginLeft: "4px", color: "#64748b" }}>
                  <polyline points="6 9 12 15 18 9" />
                </svg>
              </div>

              {/* Profile Dropdown Component */}
              <ProfileDropdown
                isOpen={profileOpen}
                onClose={() => setProfileOpen(false)}
                onOpenSettings={() => handleOpenSettings("account")}
              />
            </div>
          </div>
        </div>
      </header>

      {/* Settings Modal (Account & Security + Appearance) */}
      <SettingsModal
        isOpen={settingsModalOpen}
        onClose={() => setSettingsModalOpen(false)}
        initialTab={settingsInitialTab}
      />
    </>
  );
}

