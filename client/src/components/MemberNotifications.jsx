import React, { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../services/api";
import PremiumIcon from "./PremiumIcon";

const SEEN_EVENT = "kimpc:member-notifications-read";

function readSeen(storageKey) {
  try {
    const ids = JSON.parse(sessionStorage.getItem(storageKey) || "[]");
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
}

function buildBookingAlerts(applications, user) {
  if (!Array.isArray(applications)) return [];
  const userApps = applications.filter(
    (a) => a.memberEmail === user?.email || a.userId === user?.id
  );
  const alerts = [];

  const approvedApps = userApps.filter(
    (a) => String(a.status || "").toLowerCase() === "approved"
  );
  if (approvedApps.length > 0) {
    const idsSig = approvedApps.map((a) => a.id || a._id).sort().join(",");
    alerts.push({
      id: `member-approved:${idsSig}`,
      isDb: false,
      tone: "info",
      icon: "badge",
      title: `${approvedApps.length} Approved Booking${approvedApps.length > 1 ? "s" : ""}`,
      desc: `Your reservation for ${approvedApps[0].equipment || "equipment"} has been approved.`,
      link: "/applications",
      read: false,
    });
  }

  const pendingApps = userApps.filter(
    (a) => String(a.status || "").toLowerCase() === "pending"
  );
  if (pendingApps.length > 0) {
    const idsSig = pendingApps.map((a) => a.id || a._id).sort().join(",");
    alerts.push({
      id: `member-pending:${idsSig}`,
      isDb: false,
      tone: "alert",
      icon: "calendar",
      title: `${pendingApps.length} Booking${pendingApps.length > 1 ? "s" : ""} Pending Approval`,
      desc: "Your machinery request is being reviewed by KIMPC management.",
      link: "/applications",
      read: false,
    });
  }

  return alerts;
}

export default function MemberNotifications({ user }) {
  const storageKey = `kimpc-member-notifications:${user?.email || user?.id || ""}`;
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [items, setItems] = useState([]);
  const [seenIds, setSeenIds] = useState(() => readSeen(storageKey));

  const wrapperRef = useRef(null);
  const bellRef = useRef(null);

  const loadAlerts = useCallback(async () => {
    try {
      const [notifRes, appRes] = await Promise.all([
        api("/notifications", { skipCache: true }),
        api("/applications", { skipCache: true }),
      ]);

      if (!notifRes.ok && !appRes.ok) {
        setError("Could not load current notifications.");
        setLoading(false);
        return;
      }

      const dbNotifs =
        notifRes.ok && Array.isArray(notifRes.data?.notifications)
          ? notifRes.data.notifications.slice(0, 8).map((n) => ({
              id: n._id,
              isDb: true,
              tone: n.type === "reminder" ? "alert" : "info",
              icon: n.type === "reminder" ? "bell" : n.type === "booking" ? "calendar" : "badge",
              title: n.title || "KIMPC Notice",
              desc: n.message || n.desc || "Cooperative update available.",
              link: "/member/notifications",
              read: Boolean(n.readAt || n.read),
            }))
          : [];

      const bookingAlerts = appRes.ok ? buildBookingAlerts(appRes.data, user) : [];

      setItems([...dbNotifs, ...bookingAlerts]);
      setError("");
    } catch {
      setError("Could not load current notifications.");
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    loadAlerts();
    const timer = window.setInterval(loadAlerts, 30_000);
    window.addEventListener("member-notifications-updated", loadAlerts);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("member-notifications-updated", loadAlerts);
    };
  }, [loadAlerts]);

  useEffect(() => {
    const syncSeen = ({ detail }) => {
      if (detail?.storageKey === storageKey && Array.isArray(detail.ids)) {
        setSeenIds(detail.ids);
      }
    };
    window.addEventListener(SEEN_EVENT, syncSeen);
    return () => window.removeEventListener(SEEN_EVENT, syncSeen);
  }, [storageKey]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event) => {
      if (!wrapperRef.current?.contains(event.target)) setOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      bellRef.current?.focus();
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const markLocalSeen = (ids) => {
    if (!ids.length) return;
    const next = [...new Set([...seenIds, ...ids])];
    setSeenIds(next);
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      /* Browser storage is optional. */
    }
    window.dispatchEvent(new CustomEvent(SEEN_EVENT, { detail: { storageKey, ids: next } }));
  };

  const handleItemClick = async (item) => {
    setOpen(false);
    if (item.isDb && !item.read) {
      setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, read: true } : n)));
      await api(`/notifications/${item.id}/read`, { method: "PATCH" }).catch(() => {});
      window.dispatchEvent(new Event("member-notifications-updated"));
    } else if (!item.isDb) {
      markLocalSeen([item.id]);
    }
  };

  const handleMarkAllRead = async () => {
    const unreadDb = items.some((n) => n.isDb && !n.read);
    const localIds = items.filter((n) => !n.isDb).map((n) => n.id);
    setItems((prev) => prev.map((n) => ({ ...n, read: true })));
    markLocalSeen(localIds);
    if (unreadDb) {
      await api("/notifications/read-all", { method: "PATCH", body: {} }).catch(() => {});
      window.dispatchEvent(new Event("member-notifications-updated"));
    }
  };

  const isUnread = (item) => (item.isDb ? !item.read : !seenIds.includes(item.id));
  const unreadCount = items.filter(isUnread).length;
  const displayed = items.slice(0, 5);

  return (
    <div className="wz-topbar-popover-wrapper" ref={wrapperRef}>
      <button
        type="button"
        ref={bellRef}
        className="wz-icon-btn"
        aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : "Notifications"}
        title="Notifications"
        aria-expanded={open}
        aria-controls={open ? "member-notifications" : undefined}
        onClick={() => {
          if (!open) loadAlerts();
          setOpen(!open);
        }}
      >
        <PremiumIcon name="bell" size={18} strokeWidth={2} />
        {unreadCount > 0 && <span className="wz-notif-dot" aria-hidden="true" />}
      </button>

      {open && (
        <section id="member-notifications" className="wz-topbar-popover wz-admin-notifications" aria-label="Member notifications">
          <header className="wz-topbar-popover-header">
            <h2 className="wz-topbar-popover-title">
              Notifications
              {unreadCount > 0 && <span className="wz-topbar-popover-badge">{unreadCount} new</span>}
            </h2>
            {unreadCount > 0 && (
              <button type="button" className="wz-topbar-popover-action" onClick={handleMarkAllRead}>
                Mark all read
              </button>
            )}
          </header>

          <div className="wz-topbar-popover-body">
            {loading ? (
              <p className="wz-admin-notification-empty" role="status">Checking for notifications…</p>
            ) : error ? (
              <div className="wz-admin-notification-empty" role="status">
                {error}{" "}
                <button type="button" className="wz-topbar-popover-action" onClick={loadAlerts}>
                  Retry
                </button>
              </div>
            ) : displayed.length === 0 ? (
              <p className="wz-admin-notification-empty">No notifications need your attention.</p>
            ) : (
              displayed.map((item) => (
                <Link
                  key={item.id}
                  to={item.link}
                  className={`wz-notif-item ${isUnread(item) ? "unread" : ""}`}
                  onClick={() => handleItemClick(item)}
                >
                  <span className={`wz-notif-icon-wrap ${item.tone}`}>
                    <PremiumIcon name={item.icon} size={17} />
                  </span>
                  <span className="wz-notif-content">
                    <span className="wz-notif-title">{item.title}</span>
                    <span className="wz-notif-desc">{item.desc}</span>
                  </span>
                  <PremiumIcon name="arrow" size={16} />
                </Link>
              ))
            )}
          </div>

          <footer className="wz-topbar-popover-footer">
            <Link className="wz-topbar-popover-link" to="/member/notifications" onClick={() => setOpen(false)}>
              View all
            </Link>
          </footer>
        </section>
      )}
    </div>
  );
}
