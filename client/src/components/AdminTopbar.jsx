import React, { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api } from "../services/api";
import AdminNotifications from "./AdminNotifications";
import ProfileDropdown from "./ProfileDropdown";
import PremiumIcon from "./PremiumIcon";
import { useAdminNotificationPreferences } from "../utils/adminNotificationPreferences";
import { SidebarToggleButton } from "./SidebarDrawer";

export default function AdminTopbar({
  title = "Administrative Dashboard",
  subtitle = "",
  searchQuery = "",
  onSearchChange = null,
  searchPlaceholder = "Search records, users, logs...",
  settings: externalSettings = null,
  onToggleGoogle: externalToggleGoogle = null,
  onToggleRecaptcha: externalToggleRecaptcha = null,
  onToggleWeather: externalToggleWeather = null,
  onToggleOneSignal: externalToggleOneSignal = null,
  onToggleCloudinary: externalToggleCloudinary = null,
}) {
  const { user } = useAuth();
  const { preferences } = useAdminNotificationPreferences(user?.email);
  const [savedAvatar, setSavedAvatar] = useState("");
  useEffect(() => {
    let active = true;
    if (user?.email) api("/auth/me").then(({ ok, data }) => {
      if (active && ok) setSavedAvatar(data.avatar || "");
    });
    return () => { active = false; };
  }, [user?.email]);
  const avatar = user?.avatar ?? savedAvatar;
  const navigate = useNavigate();

  // Modals & Popovers
  const [profileOpen, setProfileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  // Fallback internal settings if not passed as props
  const [internalSettings, setInternalSettings] = useState({
    googleLoginEnabled: true,
    recaptchaEnabled: true,
    weatherEnabled: true,
    oneSignalEnabled: true,
    cloudinaryEnabled: true,
  });

  const searchInputRef = useRef(null);
  const searchTriggerRef = useRef(null);
  const restoreSearchFocus = useRef(false);
  const searchRef = useRef(null);

  // Active settings value
  const activeSettings = externalSettings || internalSettings;

  // Fetch initial config
  useEffect(() => {
    // Fetch auth config
    if (!externalSettings) {
      api("/config").then(({ ok, data }) => {
        if (ok && data) {
          setInternalSettings({
            googleLoginEnabled: data.googleLoginEnabled !== false,
            recaptchaEnabled: data.recaptchaEnabled !== false,
            weatherEnabled: data.weatherEnabled !== false,
            oneSignalEnabled: data.oneSignalEnabled !== false,
            cloudinaryEnabled: data.cloudinaryEnabled !== false,
          });
        }
      });
    }

  }, [externalSettings]);

  // Close search on outside clicks and Escape
  useEffect(() => {
    function handleClickOutside(event) {
      if (searchRef.current && !searchRef.current.contains(event.target)) setSearchOpen(false);
    }

    function handleKeyDown(event) {
      if (event.key === "Escape" && searchRef.current?.contains(document.activeElement)) {
        restoreSearchFocus.current = true;
        setSearchOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const handleOpenSettings = (tab = "account") => {
    navigate(tab && tab !== "account" ? `/admin/settings?tab=${encodeURIComponent(tab)}` : "/admin/settings");
  };

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
    else if (restoreSearchFocus.current) {
      restoreSearchFocus.current = false;
      searchTriggerRef.current?.focus();
    }
  }, [searchOpen]);

  const handleSearchSubmit = (event) => {
    event.preventDefault();
    if (!onSearchChange) {
      const query = searchInputRef.current?.value.trim();
      if (query) navigate("/account-management?q=" + encodeURIComponent(query));
    }
    setSearchOpen(false);
  };

  const handleInternalToggleGoogle = async () => {
    if (externalToggleGoogle) {
      externalToggleGoogle();
      return;
    }
    const nextState = !activeSettings.googleLoginEnabled;
    setInternalSettings((prev) => ({ ...prev, googleLoginEnabled: nextState }));
    const res = await api("/admin/settings/google-login", {
      method: "POST",
      body: { enabled: nextState },
    });
    if (!res.ok) {
      setInternalSettings((prev) => ({ ...prev, googleLoginEnabled: !nextState }));
    }
  };



  const handleInternalToggleRecaptcha = async () => {
    if (externalToggleRecaptcha) {
      externalToggleRecaptcha();
      return;
    }
    const nextState = !activeSettings.recaptchaEnabled;
    setInternalSettings((prev) => ({ ...prev, recaptchaEnabled: nextState }));
    const res = await api("/admin/settings/recaptcha", {
      method: "POST",
      body: { enabled: nextState },
    });
    if (!res.ok) {
      setInternalSettings((prev) => ({ ...prev, recaptchaEnabled: !nextState }));
    }
  };

  const handleInternalToggleWeather = async () => {
    if (externalToggleWeather) {
      externalToggleWeather();
      return;
    }
    const nextState = activeSettings.weatherEnabled === false ? true : false;
    setInternalSettings((prev) => ({ ...prev, weatherEnabled: nextState }));
    const res = await api("/admin/settings/weather", {
      method: "POST",
      body: { enabled: nextState },
    });
    if (!res.ok) {
      setInternalSettings((prev) => ({ ...prev, weatherEnabled: !nextState }));
    }
  };

  const handleInternalToggleOneSignal = async () => {
    if (externalToggleOneSignal) {
      externalToggleOneSignal();
      return;
    }
    const nextState = activeSettings.oneSignalEnabled === false ? true : false;
    setInternalSettings((prev) => ({ ...prev, oneSignalEnabled: nextState }));
    const res = await api("/admin/settings/onesignal", {
      method: "POST",
      body: { enabled: nextState },
    });
    if (!res.ok) {
      setInternalSettings((prev) => ({ ...prev, oneSignalEnabled: !nextState }));
    }
  };

  const handleInternalToggleCloudinary = async () => {
    if (externalToggleCloudinary) {
      externalToggleCloudinary();
      return;
    }
    const nextState = activeSettings.cloudinaryEnabled === false ? true : false;
    setInternalSettings((prev) => ({ ...prev, cloudinaryEnabled: nextState }));
    const res = await api("/admin/settings/cloudinary", {
      method: "POST",
      body: { enabled: nextState },
    });
    if (!res.ok) {
      setInternalSettings((prev) => ({ ...prev, cloudinaryEnabled: !nextState }));
    }
  };

  return (
    <>
      <header className={searchOpen ? "wz-topbar wz-admin-topbar wz-admin-topbar-searching" : "wz-topbar wz-admin-topbar"}>
        {/* Title & Subtitle */}
        <div className="wz-topbar-lead">
          <SidebarToggleButton />
          <div>
            <h1 className="wz-topbar-title">{title}</h1>
            {subtitle && (
              <p className="wz-admin-topbar-subtitle">
                {subtitle}
              </p>
            )}
          </div>
        </div>

        {/* Topbar Right Actions */}
        <div className="wz-topbar-actions">
          <div className="wz-admin-search" ref={searchRef}>
            {searchOpen ? (
              <form className="wz-admin-search-field" role="search" onSubmit={handleSearchSubmit}>
                {onSearchChange ? (
                  <PremiumIcon name="search" size={17} />
                ) : (
                  <button type="submit" aria-label="Search accounts" title="Search accounts">
                    <PremiumIcon name="search" size={17} />
                  </button>
                )}
                <input ref={searchInputRef} type="search" aria-label={onSearchChange ? "Search this page" : "Search accounts"}
                  placeholder={onSearchChange ? searchPlaceholder : "Search accounts"}
                  value={onSearchChange ? searchQuery : undefined}
                  onChange={onSearchChange ? (event) => onSearchChange(event.target.value) : undefined} />
                  <button type="button" aria-label="Close search" title="Close search" onClick={() => {
                    restoreSearchFocus.current = true;
                    setSearchOpen(false);
                  }}>
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                      <path d="m4 4 8 8m0-8-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                    </svg>
                  </button>
              </form>
            ) : (
              <button ref={searchTriggerRef} type="button" className="wz-icon-btn" aria-label={onSearchChange ? "Search this page" : "Search accounts"}
                title={onSearchChange ? "Search this page" : "Search accounts"} onClick={() => setSearchOpen(true)}>
                <PremiumIcon name="search" size={19} strokeWidth={2} />
              </button>
            )}
          </div>

          <AdminNotifications key={user?.email} email={user?.email} />

          {/* ================= Profile Pill with Log Out in Dropdown ================= */}
          <div className="wz-profile-wrapper">
            <button type="button" aria-expanded={profileOpen}
              className="wz-user-pill"
              onClick={() => setProfileOpen((p) => !p)}
              title="Click to view your profile and settings"
              style={{ cursor: "pointer" }}
            >
              <div
                className="wz-avatar"
                style={{
                  background: "#0f172a",
                  color: "#ffffff",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontWeight: 800,
                  fontSize: "0.92rem",
                }}
              >
                {avatar ? <img src={avatar} alt="" /> : <PremiumIcon name="profile" size={19} />}
              </div>
              <div className="wz-user-info">
                <span className="wz-user-name">{user?.fullName || "System Administrator"}</span>
                {preferences.showRole && <span className="wz-user-role" style={{ color: "#0f766e", fontWeight: 600 }}>Administrator</span>}
              </div>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ marginLeft: "4px", color: "#64748b" }}>
                <polyline points="6 9 12 15 18 9" />
              </svg>
            </button>

            {/* Profile Dropdown */}
            <ProfileDropdown
              isOpen={profileOpen}
              onClose={() => setProfileOpen(false)}
              onOpenSettings={() => handleOpenSettings("account")}
            />
          </div>
        </div>
      </header>
    </>
  );
}
