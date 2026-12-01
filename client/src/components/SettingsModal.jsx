import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { api, replaceAuthToken } from "../services/api";
import { getStoredTheme, applyTheme } from "../services/theme";
import { validatePhone, sanitizePhoneInput, PHONE_MAX_LENGTH } from "../utils/phone";
import PremiumIcon from "./PremiumIcon";
import { getCoverPermissions } from "../services/coverAccess";

const adminProfileFields = [
  ["username", "Username", "username"],
  ["address", "Street address", "address-line1"],
  ["address2", "Apartment, suite, or unit", "address-line2"],
  ["city", "City or municipality", "address-level2"],
  ["region", "Province or region", "address-level1"],
  ["postalCode", "Postal code", "postal-code"],
  ["country", "Country", "country-name"],
];

export default function SettingsModal({
  isOpen: isOpenProp,
  onClose,
  inline = false, // render as a regular page section instead of a modal
  initialTab = "account", // "account" | "appearance"
}) {
  const isOpen = inline || isOpenProp;
  const { user, updateProfile } = useAuth();
  const navigate = useNavigate();
  const isAdmin = user?.role === "admin";
  const canEditStaffProfile = isAdmin || (user?.role === "manager" && !getCoverPermissions());

  const [activeTab, setActiveTab] = useState(initialTab === "oauth" ? "account" : initialTab);
  const showAccountSections = !inline && activeTab === "account";
  const [currentTheme, setCurrentTheme] = useState(() => getStoredTheme());

  // Edit Profile Form State
  const [profileData, setProfileData] = useState({
    fullName: user?.fullName || "",
    phone: "",
    email: user?.email || "",
    cooperativeId: "",
  });
  const [profileLoading, setProfileLoading] = useState(false);
  const [photoLoading, setPhotoLoading] = useState(false);
  const [profileFeedback, setProfileFeedback] = useState({ message: "", isError: false });

  // Change Password Form State
  const [passwordData, setPasswordData] = useState({
    currentPassword: "",
    newPassword: "",
    confirmPassword: "",
  });
  const [showPasswords, setShowPasswords] = useState(false);
  const [passwordLoading, setPasswordLoading] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState({ message: "", isError: false });

  // Admin 6-Digit Security PIN Form State (Admin Only)
  const [pinData, setPinData] = useState({
    currentPin: "",
    newPin: "",
    confirmPin: "",
  });
  const [showPinForm, setShowPinForm] = useState(false);
  const [pinLoading, setPinLoading] = useState(false);
  const [pinFeedback, setPinFeedback] = useState({ message: "", isError: false });
  const [adminHasPin, setAdminHasPin] = useState(false);

  const fetchPinStatus = async () => {
    if (!isAdmin || !user?.email) return;
    try {
      const res = await api(`/admin/pin-status?email=${encodeURIComponent(user.email)}`);
      if (res.ok && res.data) {
        setAdminHasPin(Boolean(res.data.hasPin));
      }
    } catch (err) {
      console.warn("Could not fetch PIN status:", err);
    }
  };

  useEffect(() => {
    if (isOpen && isAdmin) {
      fetchPinStatus();
    }
  }, [isOpen, isAdmin, user?.email]);

  const handlePinSubmit = async (e) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(pinData.newPin)) {
      setPinFeedback({ message: "New PIN must be exactly 6 numeric digits.", isError: true });
      return;
    }
    if (pinData.newPin !== pinData.confirmPin) {
      setPinFeedback({ message: "New PIN and confirmation do not match.", isError: true });
      return;
    }
    if (pinData.newPin === pinData.currentPin) {
      setPinFeedback({ message: "New PIN must be different from current PIN.", isError: true });
      return;
    }

    setPinLoading(true);
    setPinFeedback({ message: "", isError: false });

    try {
      const res = await api("/admin/pin-changes", {
        method: "POST",
        body: {
          email: user?.email,
          currentPin: pinData.currentPin,
          newPin: pinData.newPin,
          confirmPin: pinData.confirmPin,
        },
      });

      setPinLoading(false);
      if (!res.ok) {
        setPinFeedback({ message: res.data?.error || "Failed to update security PIN.", isError: true });
      } else {
        setPinData({ currentPin: "", newPin: "", confirmPin: "" });
        setAdminHasPin(true);
        setPinFeedback({ message: "6-digit admin security PIN updated successfully!", isError: false });
        setTimeout(() => setPinFeedback({ message: "", isError: false }), 4000);
      }
    } catch (err) {
      setPinLoading(false);
      setPinFeedback({ message: "Network error updating security PIN.", isError: true });
    }
  };

  // Fetch complete profile on mount
  useEffect(() => {
    if (isOpen) {
      api("/auth/me").then(({ ok, data }) => {
        if (ok && data) {
          setProfileData({
            fullName: data.fullName || user?.fullName || "",
            phone: data.phone || "",
            email: data.email || user?.email || "",
            cooperativeId: data.cooperativeId || "",
            avatar: data.avatar || "",
            savedAvatar: data.avatar || "",
            savedUsername: data.username || "",
            ...Object.fromEntries(adminProfileFields.map(([field]) => [field, data[field] || ""])),
          });
        }
      });
      setCurrentTheme(getStoredTheme());
      setActiveTab(initialTab === "oauth" ? "account" : initialTab);
      setProfileFeedback({ message: "", isError: false });
      setPasswordFeedback({ message: "", isError: false });
    }
  }, [isOpen, initialTab, user]);

  if (!isOpen) return null;

  const handleThemeSelect = (mode) => {
    applyTheme(mode);
    setCurrentTheme(mode);
  };

  const choosePhoto = (event) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 1048576) {
      setProfileFeedback({ message: "Choose a JPG, PNG, or WebP image up to 1 MB.", isError: true });
      return;
    }
    setPhotoLoading(true);
    setProfileFeedback({ message: "", isError: false });
    const reader = new FileReader();
    reader.onload = () => setProfileData((profile) => ({ ...profile, avatar: reader.result }));
    reader.onerror = () => setProfileFeedback({ message: "Could not read the photo.", isError: true });
    reader.onloadend = () => setPhotoLoading(false);
    reader.readAsDataURL(file);
  };

  const handleProfileSubmit = async (e) => {
    e.preventDefault();
    if (!profileData.fullName.trim()) {
      setProfileFeedback({ message: "Full Name cannot be empty.", isError: true });
      return;
    }
    const phoneCheck = validatePhone(profileData.phone);
    if (!phoneCheck.ok) {
      setProfileFeedback({ message: phoneCheck.error, isError: true });
      return;
    }
    setProfileLoading(true);
    setProfileFeedback({ message: "", isError: false });

    const res = await api("/auth/profile", {
      method: "PATCH",
      body: {
        fullName: profileData.fullName.trim(),
        phone: phoneCheck.value,
        ...(canEditStaffProfile && {
          ...Object.fromEntries(adminProfileFields.filter(([field]) =>
            field !== "username" || (profileData.username !== undefined && profileData.username !== profileData.savedUsername))
            .map(([field]) => [field, profileData[field]])),
          ...(profileData.avatar !== undefined && profileData.avatar !== profileData.savedAvatar
            ? { avatar: profileData.avatar } : {}),
        }),
      },
    });

    setProfileLoading(false);
    if (!res.ok) {
      setProfileFeedback({ message: res.data?.error || "Failed to update profile.", isError: true });
    } else {
      setProfileData((prev) => ({ ...prev, phone: phoneCheck.value }));
      updateProfile({ fullName: res.data.user.fullName, ...(canEditStaffProfile && { avatar: res.data.user.avatar || "" }) });
      setProfileFeedback({ message: "Profile details updated successfully!", isError: false });
      setTimeout(() => setProfileFeedback({ message: "", isError: false }), 4000);
    }
  };

  // Live password rules (same policy as account sign-up and the server)
  const pwNew = passwordData.newPassword;
  const passwordChecks = [
    { id: "length", label: "8 to 72 characters", ok: pwNew.length >= 8 && pwNew.length <= 72, error: "New password must be 8 to 72 characters." },
    { id: "letter", label: "At least one letter", ok: /[A-Za-z]/.test(pwNew), error: "New password must include a letter." },
    { id: "number", label: "At least one number", ok: /\d/.test(pwNew), error: "New password must include a number." },
    { id: "different", label: "Different from current password", ok: Boolean(pwNew) && pwNew !== passwordData.currentPassword, error: "Choose a password different from your current one." },
    { id: "match", label: "Matches confirmation", ok: Boolean(pwNew) && pwNew === passwordData.confirmPassword, error: "New password and confirmation do not match." },
  ];
  const passwordValid = Boolean(passwordData.currentPassword) && passwordChecks.every((r) => r.ok);

  const handlePasswordSubmit = async (e) => {
    e.preventDefault();
    if (!passwordData.currentPassword) {
      setPasswordFeedback({ message: "Enter your current password.", isError: true });
      return;
    }
    const firstUnmet = passwordChecks.find((r) => !r.ok);
    if (firstUnmet) {
      setPasswordFeedback({ message: firstUnmet.error, isError: true });
      return;
    }

    setPasswordLoading(true);
    setPasswordFeedback({ message: "", isError: false });

    const res = await api("/me/password-changes", {
      method: "POST",
      body: {
        currentPassword: passwordData.currentPassword,
        newPassword: passwordData.newPassword,
        confirmPassword: passwordData.confirmPassword,
      },
    });

    setPasswordLoading(false);
    if (!res.ok) {
      setPasswordFeedback({ message: res.data?.error || "Failed to update password.", isError: true });
    } else {
      if (res.data?.token) replaceAuthToken(res.data.token);
      setPasswordData({ currentPassword: "", newPassword: "", confirmPassword: "" });
      setPasswordFeedback({ message: "Password updated successfully!", isError: false });
      setTimeout(() => setPasswordFeedback({ message: "", isError: false }), 4000);
    }
  };

  return (
    <div className={inline ? "wz-settings-page" : "wz-modal-overlay"} style={inline ? undefined : { zIndex: 1300 }}>
      <div className={inline ? "wz-settings-modal wz-settings-modal--inline" : "wz-settings-modal"}>
        {!inline && (
        <>
        {/* Modal Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "18px 24px", borderBottom: "1px solid var(--wz-border, #e2e8f0)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
            <div style={{ width: "34px", height: "34px", borderRadius: "8px", background: "#f0fdf4", color: "var(--wz-text-muted, #166534)", display: "flex", alignItems: "center", justifyContent: "center" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: "1.1rem", fontWeight: 800, color: "var(--wz-text, #0f172a)" }}>
                Settings
              </h3>
              <p style={{ margin: 0, fontSize: "0.75rem", color: "var(--wz-text-muted, #64748b)" }}>
                KIMPC Portal Account &amp; Preferences
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "none",
              border: "none",
              fontSize: "1.2rem",
              color: "var(--wz-text-muted, #94a3b8)",
              cursor: "pointer",
              padding: "4px 8px",
              borderRadius: "6px",
            }}
          >
            ✕
          </button>
        </div>

        </>
        )}

        {/* Modal Navigation Tabs */}
        {!inline && (
        <div className="wz-settings-tabs">
          <button
            type="button"
            className={`wz-settings-tab ${activeTab === "account" ? "active" : ""}`}
            onClick={() => setActiveTab("account")}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
              <circle cx="12" cy="7" r="4" />
            </svg>
            <span>Account &amp; Security</span>
          </button>

          <button
            type="button"
            className={`wz-settings-tab ${activeTab === "appearance" ? "active" : ""}`}
            onClick={() => setActiveTab("appearance")}
          >
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="5" />
              <line x1="12" y1="1" x2="12" y2="3" />
              <line x1="12" y1="21" x2="12" y2="23" />
              <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
              <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
              <line x1="1" y1="12" x2="3" y2="12" />
              <line x1="21" y1="12" x2="23" y2="12" />
              <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
              <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
            </svg>
            <span>Appearance</span>
          </button>
        </div>
        )}

        {/* Tab Contents */}
        <div className="wz-settings-content">
          {/* ================= TAB 1: Account & Security ================= */}
          {(showAccountSections || (inline && ["profile", "password", "pin"].includes(initialTab))) && (
            <div>
              {/* Section 1: Edit Own Profile */}
              {(showAccountSections || initialTab === "profile") && (
              <div className="wz-set-card" style={{ marginBottom: "28px" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: "14px" }}>
                  <div>
                    <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 800, color: "var(--wz-text, #0f172a)" }}>
                      Profile
                    </h4>
                    <p style={{ margin: "2px 0 0", fontSize: "0.75rem", color: "var(--wz-text-muted, #64748b)" }}>
                      Update your cooperative display name and contact phone.
                    </p>
                  </div>
                </div>

                {profileFeedback.message && (
                  <div
                    style={{
                      padding: "8px 12px",
                      marginBottom: "12px",
                      borderRadius: "8px",
                      fontSize: "0.8rem",
                      background: profileFeedback.isError ? "#fee2e2" : "#f0fdf4",
                      color: profileFeedback.isError ? "#991b1b" : "#166534",
                      border: `1px solid ${profileFeedback.isError ? "#fca5a5" : "#bbf7d0"}`,
                    }}
                  >
                    {profileFeedback.message}
                  </div>
                )}

                <form onSubmit={handleProfileSubmit}>
                  {canEditStaffProfile && (
                    <div className="wz-admin-profile-photo">
                      <span className="wz-avatar" aria-hidden="true">
                        {profileData.avatar ? <img src={profileData.avatar} alt="" /> : <PremiumIcon name="profile" size={25} />}
                      </span>
                      <div>
                        <label className="wz-form-label" htmlFor="settings-profile-photo">Profile photo</label>
                        <input id="settings-profile-photo" type="file" accept="image/jpeg,image/png,image/webp"
                          disabled={photoLoading || profileLoading} onChange={choosePhoto} />
                        {profileData.avatar && (
                          <button type="button" disabled={photoLoading || profileLoading}
                            onClick={() => setProfileData((profile) => ({ ...profile, avatar: "" }))}>Remove photo</button>
                        )}
                        <small>JPG, PNG, or WebP up to 1 MB</small>
                      </div>
                    </div>
                  )}
                  <div className="wz-form-group">
                    <label className="wz-form-label" htmlFor="settings-full-name">Full Name</label>
                    <input id="settings-full-name" autoComplete="name"
                      type="text"
                      className="wz-form-input"
                      value={profileData.fullName}
                      onChange={(e) => setProfileData({ ...profileData, fullName: e.target.value })}
                      placeholder="Enter your full name"
                      required
                    />
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                    <div className="wz-form-group">
                      <label className="wz-form-label" htmlFor="settings-phone">Phone Number</label>
                      <input id="settings-phone" autoComplete="tel"
                        type="tel"
                        inputMode="tel"
                        maxLength={PHONE_MAX_LENGTH}
                        className="wz-form-input"
                        value={profileData.phone}
                        onChange={(e) => setProfileData({ ...profileData, phone: sanitizePhoneInput(e.target.value) })}
                        placeholder="09XXXXXXXXX"
                      />
                    </div>
                    <div className="wz-form-group">
                      <label className="wz-form-label" htmlFor="settings-cooperative-id">Cooperative ID</label>
                      <input id="settings-cooperative-id" autoComplete="off"
                        type="text"
                        className="wz-form-input"
                        value={profileData.cooperativeId || "—"}
                        disabled
                      />
                    </div>
                  </div>

                  <div className="wz-form-group">
                    <label className="wz-form-label" htmlFor="settings-email">Email Address {isAdmin ? "(Primary Account)" : "(System Account)"}</label>
                    <input id="settings-email" autoComplete="email"
                      type="email"
                      className="wz-form-input"
                      value={profileData.email}
                      disabled
                    />
                  </div>

                  {canEditStaffProfile && (
                    <div className="wz-admin-profile-fields">
                      {adminProfileFields.map(([field, label, autocomplete]) => (
                        <div className="wz-form-group" key={field}>
                          <label className="wz-form-label" htmlFor={`settings-${field}`}>{label}</label>
                          <input id={`settings-${field}`} className="wz-form-input" autoComplete={autocomplete}
                            maxLength={field === "username" ? 30 : 200}
                            value={profileData[field] || ""}
                            onChange={(event) => setProfileData({ ...profileData, [field]: event.target.value })}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                  <button
                    type="submit"
                    className="wz-btn-submit"
                    disabled={profileLoading || photoLoading}
                  >
                    {profileLoading ? "Saving changes…" : "Save changes"}
                  </button>
                </form>
              </div>
              )}

              <hr style={{ border: "none", borderTop: "1px solid var(--wz-border, #e2e8f0)", margin: "24px 0" }} />

              {/* Section 2: Change Password */}
              {(showAccountSections || initialTab === "password") && (
              <div className="wz-set-card">
                <div style={{ marginBottom: "14px" }}>
                  <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 800, color: "var(--wz-text, #0f172a)" }}>
                    Change Password
                  </h4>
                  <p style={{ margin: "2px 0 0", fontSize: "0.75rem", color: "var(--wz-text-muted, #64748b)" }}>
                    Ensure your account is using a long, random password to stay secure.
                  </p>
                </div>

                {passwordFeedback.message && (
                  <div
                    style={{
                      padding: "8px 12px",
                      marginBottom: "12px",
                      borderRadius: "8px",
                      fontSize: "0.8rem",
                      background: passwordFeedback.isError ? "#fee2e2" : "#f0fdf4",
                      color: passwordFeedback.isError ? "#991b1b" : "#166534",
                      border: `1px solid ${passwordFeedback.isError ? "#fca5a5" : "#bbf7d0"}`,
                    }}
                  >
                    {passwordFeedback.message}
                  </div>
                )}

                <form onSubmit={handlePasswordSubmit}>
                  <div className="wz-form-group">
                    <label className="wz-form-label" htmlFor="settings-current-password">Current Password</label>
                    <input id="settings-current-password" autoComplete="current-password"
                      type={showPasswords ? "text" : "password"}
                      className="wz-form-input"
                      value={passwordData.currentPassword}
                      onChange={(e) => setPasswordData({ ...passwordData, currentPassword: e.target.value })}
                      placeholder="Enter current password"
                      required
                    />
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                    <div className="wz-form-group">
                      <label className="wz-form-label" htmlFor="settings-new-password">New Password</label>
                      <input id="settings-new-password" autoComplete="new-password"
                        type={showPasswords ? "text" : "password"}
                        className="wz-form-input"
                        value={passwordData.newPassword}
                        onChange={(e) => setPasswordData({ ...passwordData, newPassword: e.target.value })}
                        placeholder="8+ characters, letter and number"
                        required
                      />
                    </div>
                    <div className="wz-form-group">
                      <label className="wz-form-label" htmlFor="settings-confirm-password">Confirm New Password</label>
                      <input id="settings-confirm-password" autoComplete="new-password"
                        type={showPasswords ? "text" : "password"}
                        className="wz-form-input"
                        value={passwordData.confirmPassword}
                        onChange={(e) => setPasswordData({ ...passwordData, confirmPassword: e.target.value })}
                        placeholder="Repeat new password"
                        required
                      />
                    </div>
                  </div>

                  <ul className="wz-pw-rules" aria-label="Password requirements">
                    {passwordChecks.map((r) => (
                      <li key={r.id} className={r.ok ? "is-ok" : pwNew || passwordData.confirmPassword ? "is-bad" : ""}>
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          {r.ok ? <polyline points="20 6 9 17 4 12" /> : <circle cx="12" cy="12" r="8" />}
                        </svg>
                        <span>{r.label}</span>
                      </li>
                    ))}
                  </ul>

                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: "4px", marginBottom: "16px" }}>
                    <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "0.78rem", color: "var(--wz-text-muted, #64748b)", cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={showPasswords}
                        onChange={(e) => setShowPasswords(e.target.checked)}
                      />
                      <span>Show passwords</span>
                    </label>
                  </div>

                  <button
                    type="submit"
                    className="wz-btn-submit"
                    disabled={passwordLoading || !passwordValid}
                  >
                    {passwordLoading ? "Updating..." : "Update Password"}
                  </button>
                </form>
              </div>
              )}

              {/* Section 3: Admin 6-Digit Security PIN (Admin Only) */}
              {isAdmin && (showAccountSections || initialTab === "pin") && (
                <>
                  <hr style={{ border: "none", borderTop: "1px solid var(--wz-border, #e2e8f0)", margin: "24px 0" }} />
                  <div className="wz-set-card">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "14px" }}>
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                          <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 800, color: "var(--wz-text, #0f172a)" }}>
                            Security PIN
                          </h4>
                          <span
                            style={{
                              fontSize: "0.70rem",
                              fontWeight: 700,
                              padding: "2px 8px",
                              borderRadius: "10px",
                              background: adminHasPin ? "#ecfdf5" : "#fffbeb",
                              color: adminHasPin ? "#15803d" : "#b45309",
                              border: `1px solid ${adminHasPin ? "#86efac" : "#fde68a"}`,
                            }}
                          >
                            {adminHasPin ? "PIN configured" : "Setup PIN"}
                          </span>
                        </div>
                        <p style={{ margin: "2px 0 0", fontSize: "0.75rem", color: "var(--wz-text-muted, #64748b)" }}>
                          Manage the 6-digit PIN required to authorize sensitive administrator actions (integrations, account management).
                        </p>
                      </div>
                    </div>

                    {pinFeedback.message && (
                      <div
                        style={{
                          padding: "8px 12px",
                          marginBottom: "12px",
                          borderRadius: "8px",
                          fontSize: "0.8rem",
                          background: pinFeedback.isError ? "#fee2e2" : "#f0fdf4",
                          color: pinFeedback.isError ? "#991b1b" : "#166534",
                          border: `1px solid ${pinFeedback.isError ? "#fca5a5" : "#bbf7d0"}`,
                        }}
                      >
                        {pinFeedback.message}
                      </div>
                    )}

                    <form onSubmit={handlePinSubmit}>
                      <div className="wz-form-group">
                        <label className="wz-form-label">
                          Current 6-digit PIN
                        </label>
                        <input
                          type={showPinForm ? "text" : "password"}
                          className="wz-form-input"
                          maxLength={6}
                          inputMode="numeric"
                          pattern="[0-9]*"
                          value={pinData.currentPin}
                          onChange={(e) => setPinData({ ...pinData, currentPin: e.target.value.replace(/\D/g, "") })}
                          placeholder={adminHasPin ? "Enter current 6-digit PIN" : "Default: 123456"}
                          required
                        />
                      </div>

                      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                        <div className="wz-form-group">
                          <label className="wz-form-label">New 6-Digit PIN</label>
                          <input
                            type={showPinForm ? "text" : "password"}
                            className="wz-form-input"
                            maxLength={6}
                            inputMode="numeric"
                            pattern="[0-9]*"
                            value={pinData.newPin}
                            onChange={(e) => setPinData({ ...pinData, newPin: e.target.value.replace(/\D/g, "") })}
                            placeholder="Exactly 6 digits"
                            required
                          />
                        </div>
                        <div className="wz-form-group">
                          <label className="wz-form-label">Confirm New PIN</label>
                          <input
                            type={showPinForm ? "text" : "password"}
                            className="wz-form-input"
                            maxLength={6}
                            inputMode="numeric"
                            pattern="[0-9]*"
                            value={pinData.confirmPin}
                            onChange={(e) => setPinData({ ...pinData, confirmPin: e.target.value.replace(/\D/g, "") })}
                            placeholder="Repeat 6 digits"
                            required
                          />
                        </div>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: "4px", marginBottom: "16px" }}>
                        <label style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "0.78rem", color: "var(--wz-text-muted, #64748b)", cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={showPinForm}
                            onChange={(e) => setShowPinForm(e.target.checked)}
                          />
                          <span>Show PIN digits</span>
                        </label>
                      </div>

                      <button
                        type="submit"
                        className="wz-btn-submit"
                        disabled={pinLoading}
                      >
                        {pinLoading ? "Updating PIN..." : "Update Security PIN"}
                      </button>
                    </form>
                  </div>
                </>
              )}
            </div>
          )}

          {/* ================= TAB 2: Appearance ================= */}
          {(inline ? initialTab === "appearance" : activeTab === "appearance") && (
            <div className="wz-set-card wz-set-card--wide">
              <div>
                <h4 style={{ margin: 0, fontSize: "0.95rem", fontWeight: 800, color: "var(--wz-text, #0f172a)" }}>
                  Appearance
                </h4>
                <p style={{ margin: "2px 0 0", fontSize: "0.75rem", color: "var(--wz-text-muted, #64748b)" }}>
                  Select how KIMPC displays across your workspace.
                </p>
              </div>

              <div className="wz-theme-grid">
                {/* Light Option */}
                <button type="button" aria-pressed={currentTheme === "light"}
                  className={`wz-theme-card ${currentTheme === "light" ? "active" : ""}`}
                  onClick={() => handleThemeSelect("light")}
                >
                  {currentTheme === "light" && <span className="wz-theme-check"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg></span>}
                  <span className="wz-theme-preview light">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" /></svg>
                  </span>
                  <span className="wz-theme-title">Light</span>
                  <span className="wz-theme-desc">Crisp, bright daytime contrast</span>
                </button>

                {/* Dark Option */}
                <button type="button" aria-pressed={currentTheme === "dark"}
                  className={`wz-theme-card ${currentTheme === "dark" ? "active" : ""}`}
                  onClick={() => handleThemeSelect("dark")}
                >
                  {currentTheme === "dark" && <span className="wz-theme-check"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg></span>}
                  <span className="wz-theme-preview dark">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" /></svg>
                  </span>
                  <span className="wz-theme-title">Dark</span>
                  <span className="wz-theme-desc">Reduced eye strain in low-light</span>
                </button>

                {/* Follow Device Option */}
                <button type="button" aria-pressed={currentTheme === "device"}
                  className={`wz-theme-card ${currentTheme === "device" ? "active" : ""}`}
                  onClick={() => handleThemeSelect("device")}
                >
                  {currentTheme === "device" && <span className="wz-theme-check"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12" /></svg></span>}
                  <span className="wz-theme-preview device">
                    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2" y="4" width="20" height="13" rx="2" /><path d="M8 21h8M12 17v4" /></svg>
                  </span>
                  <span className="wz-theme-title">Follow Device</span>
                  <span className="wz-theme-desc">Sync automatically with system OS</span>
                </button>
              </div>

              <div style={{ marginTop: "24px", padding: "14px 16px", background: "#f8fafc", borderRadius: "10px", border: "1px solid var(--wz-border, #e2e8f0)" }}>
                <div style={{ fontSize: "0.78rem", fontWeight: 700, color: "var(--wz-text-muted, #475569)", marginBottom: "4px" }}>
                  Active Mode: <span style={{ color: "var(--wz-text-muted, #166534)", textTransform: "capitalize" }}>{currentTheme}</span>
                </div>
                <p style={{ margin: 0, fontSize: "0.74rem", color: "var(--wz-text-muted, #64748b)", lineHeight: 1.4 }}>
                  Your theme is saved in this browser.
                </p>
              </div>
            </div>
          )}
        </div>

        {!inline && (
        <>
        {/* Modal Footer */}
        <div style={{ padding: "14px 24px", background: "var(--wz-card-bg, #ffffff)", borderTop: "1px solid var(--wz-border, #e2e8f0)", display: "flex", justifyContent: "flex-end" }}>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: "8px 18px",
              background: "#0f172a",
              color: "var(--wz-text-muted, #ffffff)",
              border: "none",
              borderRadius: "8px",
              fontSize: "0.82rem",
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Close
          </button>
        </div>
        </>
        )}
      </div>
    </div>
  );
}

