import React, { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import AdminSidebar from "../../components/AdminSidebar";
import AdminTopbar from "../../components/AdminTopbar";
import ManagerSidebar from "../../components/ManagerSidebar";
import ManagerTopbar from "../../components/ManagerTopbar";
import PremiumIcon from "../../components/PremiumIcon";
import SettingsModal from "../../components/SettingsModal";
import { useAdminNotificationPreferences } from "../../utils/adminNotificationPreferences";
import "../../styles/admin-kimpc.css";
import "./admin-settings.css";

const sections = [
  { id: "profile", label: "Profile", icon: "profile" },
  { id: "appearance", label: "Appearance", icon: "layers" },
  { id: "workspace", label: "Workspace", icon: "fleet" },
  { id: "notifications", label: "Notifications", icon: "bell" },
  { id: "password", label: "Password", icon: "tag" },
  { id: "pin", label: "Security PIN", icon: "badge" },
];

const notificationTypes = [
  { id: "approval", label: "Account approvals", description: "When an account confirms its email and is ready for approval." },
  { id: "otp", label: "One-time password requests", description: "When an account holder asks an admin for a temporary password." },
];

const managerNotificationTypes = [
  { id: "booking", label: "Booking requests", description: "When a new equipment request needs review." },
  { id: "cancellation", label: "Cancellation requests", description: "When a member requests to cancel a booking." },
];

const workspaceOptions = [
  { id: "compactSidebar", label: "Compact sidebar", description: "Fit more navigation items on screen." },
  { id: "showRole", label: "Show role in the header", description: "Display Administrator under your name." },
];

function Preferences({ email, workspace, manager }) {
  const { preferences, savePreferences } = useAdminNotificationPreferences(email);
  const [error, setError] = useState(false);
  return (
    <section className="wz-set-card wz-admin-settings-notifications" aria-labelledby="notification-settings-heading">
      <h2 id="notification-settings-heading">{workspace ? "Workspace layout" : "Notification preferences"}</h2>
      <p>{workspace ? "Customize your sidebar and header for this browser." :
        "Choose which alerts appear in your top-bar bell on this browser. The Notifications page still lists all current alerts."}</p>
      {(workspace ? workspaceOptions : manager ? managerNotificationTypes : notificationTypes).map(({ id, label, description }) => (
        <label key={id} className="wz-admin-preference">
          <span><strong>{label}</strong><small>{manager && id === "showRole" ? "Display Manager under your name." : description}</small></span>
          <input type="checkbox" checked={preferences[id]} onChange={(event) => {
            setError(!savePreferences({ ...preferences, [id]: event.target.checked }));
          }} />
        </label>
      ))}
      {error && <p role="alert">Could not save your preferences in this browser.</p>}
    </section>
  );
}

export default function AdminSettings({ manager = false }) {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const Sidebar = manager ? ManagerSidebar : AdminSidebar;
  const Topbar = manager ? ManagerTopbar : AdminTopbar;
  const availableSections = manager ? sections.filter(({ id }) => id !== "pin") : sections;
  const section = availableSections.find(({ id }) => id === params.get("tab"))?.id || "profile";

  return (
    <div className="wz-dashboard-container">
      <Sidebar />
      <main className="wz-content-wrapper">
        <Topbar title="My Settings" subtitle="Manage your account and personalize your workspace." />
        <div className="wz-admin-settings-layout">
          <nav className="wz-admin-settings-nav" aria-label="My Settings sections">
            {availableSections.map(({ id, label, icon }) => (
              <Link key={id} to={{ pathname: manager ? "/manager/settings" : "/admin/settings", search: id === "profile" ? "" : "?tab=" + id }}
                className="wz-admin-settings-link"
                aria-current={section === id ? "page" : undefined}>
                <PremiumIcon name={icon} size={18} />
                {label}
              </Link>
            ))}
          </nav>
          <div className="wz-admin-settings-panel">
            {section === "notifications" || section === "workspace"
              ? <Preferences key={section} email={user?.email} workspace={section === "workspace"} manager={manager} />
              : <SettingsModal key={section} inline initialTab={section} />}
          </div>
        </div>
      </main>
    </div>
  );
}
