import React, { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../services/api";
import PremiumIcon from "./PremiumIcon";
import { useAdminNotificationPreferences } from "../utils/adminNotificationPreferences";

function accountNotifications(accounts) {
  return accounts.flatMap((account) => {
    if (account.isArchived || account.isSuspended || !account.emailVerified || !account.email) return [];

    const identity = account.id || account._id || account.email;
    const name = account.fullName || account.email;
    const link = "/account-management?view=" + encodeURIComponent(account.email);

    if (account.adminPasswordRequested && account.verificationStatus === "verified") {
      return [{
        id: "otp:" + identity + ":" + (account.updatedAt || ""),
        title: "One-time password requested",
        name, link, icon: "badge", tone: "alert", category: "otp",
      }];
    }

    if (account.verificationStatus === "pending") {
      return [{
        id: "approval:" + identity + ":" + (account.emailVerifiedAt || ""),
        title: "Account ready for approval",
        name, link, icon: "userPlus", tone: "info", category: "approval",
      }];
    }

    return [];
  });
}

function readSeenNotifications(storageKey) {
  try {
    const ids = JSON.parse(sessionStorage.getItem(storageKey) || "[]");
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
}

const readEvent = "kimpc:admin-notifications-read";

function useAdminNotifications(email, forBell = false) {
  const storageKey = "kimpc-admin-notifications:" + (email || "");
  const [seen, setSeen] = useState(() => readSeenNotifications(storageKey));
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState({ revision: -1, items: [], error: "" });
  const { preferences } = useAdminNotificationPreferences(email);
  const { error } = result;
  const items = forBell ? result.items.filter(({ category }) => preferences[category]) : result.items;
  const unread = items.filter(({ id }) => !seen.includes(id));

  useEffect(() => {
    let cancelled = false;
    api("/accounts", { skipCache: true }).then((response) => {
      if (cancelled) return;
      const success = response.ok && !response.isOffline && Array.isArray(response.data);
      setResult((previous) => ({
        revision,
        items: success ? accountNotifications(response.data) : previous.items,
        error: success ? "" : "Could not load current notifications.",
      }));
    });
    return () => { cancelled = true; };
  }, [revision]);

  useEffect(() => {
    const syncSeen = ({ detail }) => { if (detail?.storageKey === storageKey) setSeen(detail.ids); };
    window.addEventListener(readEvent, syncSeen);
    return () => window.removeEventListener(readEvent, syncSeen);
  }, [storageKey]);

  function markRead(ids) {
    const next = [...new Set([...seen, ...ids])];
    setSeen(next);
    try { sessionStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Browser storage is optional. */ }
    window.dispatchEvent(new CustomEvent(readEvent, { detail: { storageKey, ids: next } }));
  }

  return {
    items, unread, seen, error, loading: result.revision !== revision, markRead,
    refresh: () => setRevision((value) => value + 1),
  };
}

function NotificationItems({ notifications, preview = false, onOpen }) {
  const { items, seen, error, loading, markRead, refresh } = notifications;
  const displayed = preview ? items.slice(0, 5) : items;
  return (
    <>
      {loading ? <p className="wz-admin-notification-empty" role="status">Checking for notifications…</p>
        : error ? <div className="wz-admin-notification-empty" role="status">
          {error} <button type="button" className="wz-topbar-popover-action" onClick={refresh}>Retry</button>
        </div> : items.length === 0 && <p className="wz-admin-notification-empty">No accounts need your attention.</p>}
      {displayed.map(({ id, title, name, link, icon, tone }) => (
        <Link key={id} to={link} className={`wz-notif-item ${seen.includes(id) ? "" : "unread"}`}
          onClick={() => { markRead([id]); onOpen?.(); }}>
          <span className={`wz-notif-icon-wrap ${tone}`}><PremiumIcon name={icon} size={17} /></span>
          <span className="wz-notif-content">
            <span className="wz-notif-title">{title}</span>
            <span className="wz-notif-desc">{name}</span>
          </span>
          <PremiumIcon name="arrow" size={16} />
        </Link>
      ))}
    </>
  );
}

export function AdminNotificationList({ email }) {
  const notifications = useAdminNotifications(email);
  const { unread, markRead } = notifications;
  return (
    <section className="wz-table-card wz-admin-notifications wz-admin-notification-page" aria-labelledby="admin-notification-list-title">
      <header className="wz-topbar-popover-header">
        <h2 id="admin-notification-list-title" className="wz-topbar-popover-title">
          All notifications
          {unread.length > 0 && <span className="wz-topbar-popover-badge">{unread.length} new</span>}
        </h2>
        {unread.length > 0 && <button type="button" className="wz-topbar-popover-action"
          onClick={() => markRead(unread.map(({ id }) => id))}>Mark all read</button>}
      </header>
      <div className="wz-admin-notification-page-items"><NotificationItems notifications={notifications} /></div>
    </section>
  );
}

export default function AdminNotifications({ email }) {
  const notifications = useAdminNotifications(email, true);
  const { unread, markRead, refresh } = notifications;
  const [open, setOpen] = useState(false);
  const wrapper = useRef(null);
  const bell = useRef(null);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event) => {
      if (!wrapper.current?.contains(event.target)) setOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      bell.current?.focus();
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return (
    <div className="wz-topbar-popover-wrapper" ref={wrapper}>
      <button type="button" ref={bell} className="wz-icon-btn"
        aria-label={unread.length ? `Notifications, ${unread.length} unread` : "Notifications"}
        title="Notifications" aria-expanded={open} aria-controls={open ? "admin-notifications" : undefined}
        onClick={() => {
          if (!open) refresh();
          setOpen(!open);
        }}>
        <PremiumIcon name="bell" size={18} strokeWidth={2} />
        {unread.length > 0 && <span className="wz-notif-dot" aria-hidden="true" />}
      </button>

      {open && (
        <section id="admin-notifications" className="wz-topbar-popover wz-admin-notifications" aria-label="Admin notifications">
          <header className="wz-topbar-popover-header">
            <h2 className="wz-topbar-popover-title">
              Notifications
              {unread.length > 0 && <span className="wz-topbar-popover-badge">{unread.length} new</span>}
            </h2>
            {unread.length > 0 && <button type="button" className="wz-topbar-popover-action"
              onClick={() => markRead(unread.map(({ id }) => id))}>Mark all read</button>}
          </header>
          <div className="wz-topbar-popover-body">
            <NotificationItems notifications={notifications} preview onOpen={() => setOpen(false)} />
          </div>
          <footer className="wz-topbar-popover-footer">
            <Link className="wz-topbar-popover-link" to="/admin/notifications" onClick={() => setOpen(false)}>View all</Link>
          </footer>
        </section>
      )}
    </div>
  );
}
