import React, { useCallback, useEffect, useState } from "react";
import { api } from "../../services/api";
import MemberTopbar from "../../components/MemberTopbar";
import PremiumIcon from "../../components/PremiumIcon";

export default function Notifications() {
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadNotifications = useCallback(async () => {
    const response = await api("/notifications", { skipCache: true });
    if (response.ok) {
      setNotifications(Array.isArray(response.data?.notifications) ? response.data.notifications : []);
      setError("");
    } else {
      setError(response.data?.error || "Could not load notifications.");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadNotifications();
    window.addEventListener("member-notifications-updated", loadNotifications);
    return () => window.removeEventListener("member-notifications-updated", loadNotifications);
  }, [loadNotifications]);

  const updateNotification = async (id, method, path = "") => {
    const response = await api(`/notifications/${id}${path}`, { method });
    if (!response.ok) {
      setError(response.data?.error || "Could not update notification.");
      return;
    }
    await loadNotifications();
    window.dispatchEvent(new Event("member-notifications-updated"));
  };

  const markAllRead = async () => {
    const response = await api("/notifications/read-all", { method: "PATCH", body: {} });
    if (!response.ok) {
      setError(response.data?.error || "Could not mark notifications as read.");
      return;
    }
    await loadNotifications();
    window.dispatchEvent(new Event("member-notifications-updated"));
  };

  const unreadCount = notifications.filter((item) => !item.readAt).length;

  return (
    <div className="member-page" style={{ width: "100%", maxWidth: "1400px", margin: "0 auto" }}>
      <MemberTopbar title="Notifications" subtitle="Account alerts, booking updates, and cooperative notices." />

      <section className="wz-table-card wz-admin-notifications wz-admin-notification-page" aria-labelledby="member-notification-list-title">
        <header className="wz-topbar-popover-header">
          <h2 id="member-notification-list-title" className="wz-topbar-popover-title">
            All notifications
            {unreadCount > 0 && <span className="wz-topbar-popover-badge">{unreadCount} new</span>}
          </h2>
          {unreadCount > 0 && (
            <button type="button" className="wz-topbar-popover-action" onClick={markAllRead}>
              Mark all read
            </button>
          )}
        </header>

        {error && (
          <div className="wz-admin-notification-empty" role="alert">
            {error}{" "}
            <button type="button" className="wz-topbar-popover-action" onClick={loadNotifications}>
              Retry
            </button>
          </div>
        )}

        <div className="wz-admin-notification-page-items">
          {loading ? (
            <p className="wz-admin-notification-empty" role="status">Checking for notifications…</p>
          ) : notifications.length === 0 ? (
            <p className="wz-admin-notification-empty">No notifications need your attention.</p>
          ) : (
            notifications.map((item) => {
              const tone = item.type === "reminder" ? "alert" : "info";
              const icon = item.type === "reminder" ? "bell" : item.type === "booking" ? "calendar" : "badge";
              return (
                <article key={item._id} className={`wz-notif-item ${item.readAt ? "" : "unread"}`}>
                  <span className={`wz-notif-icon-wrap ${tone}`}>
                    <PremiumIcon name={icon} size={17} />
                  </span>
                  <div className="wz-notif-content">
                    <div className="wz-notif-title">{item.title}</div>
                    <div className="wz-notif-desc">{item.message}</div>
                    <div className="wz-notif-time">{new Date(item.createdAt).toLocaleString()}</div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: "8px", flexShrink: 0 }}>
                    {!item.readAt && (
                      <button
                        type="button"
                        className="wz-topbar-popover-action"
                        onClick={() => updateNotification(item._id, "PATCH", "/read")}
                      >
                        Mark read
                      </button>
                    )}
                    <button
                      type="button"
                      className="wz-topbar-popover-action"
                      style={{ color: "#dc2626" }}
                      onClick={() => updateNotification(item._id, "DELETE")}
                      aria-label={`Delete ${item.title}`}
                    >
                      Delete
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
