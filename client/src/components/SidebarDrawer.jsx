import React, { useEffect, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";

/*
 * Shared off-canvas sidebar state for the Manager, Admin and Member layouts.
 *
 * Sidebars and topbars are rendered as siblings by each page, so the open
 * state lives in a tiny module-level store instead of React context.
 * Below the drawer breakpoint (see .wz-sidebar rules in admin-kimpc.css) the
 * sidebar is hidden off-canvas and the topbar shows a hamburger toggle.
 */

export const SIDEBAR_DRAWER_ID = "wz-app-sidebar";

let drawerOpen = false;
const listeners = new Set();

function emit() {
  listeners.forEach((listener) => listener());
}

export function setSidebarDrawerOpen(next) {
  const value = typeof next === "function" ? Boolean(next(drawerOpen)) : Boolean(next);
  if (value === drawerOpen) return;
  drawerOpen = value;
  emit();
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  return drawerOpen;
}

export function useSidebarDrawerOpen() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * Behaviour wiring used by every sidebar: closes on route change, Escape,
 * viewport width change, and locks page scroll while the drawer is open.
 */
export function useSidebarDrawerBehavior() {
  const open = useSidebarDrawerOpen();
  const location = useLocation();

  // Close after navigating (nav link click).
  useEffect(() => {
    setSidebarDrawerOpen(false);
  }, [location.pathname, location.search]);

  // Close when the viewport width changes (e.g. back to desktop).
  useEffect(() => {
    let lastWidth = window.innerWidth;
    const onResize = () => {
      if (window.innerWidth !== lastWidth) {
        lastWidth = window.innerWidth;
        setSidebarDrawerOpen(false);
      }
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Escape + body scroll lock while open.
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") setSidebarDrawerOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    document.documentElement.classList.add("wz-drawer-lock");
    document.body.classList.add("wz-drawer-lock");
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.documentElement.classList.remove("wz-drawer-lock");
      document.body.classList.remove("wz-drawer-lock");
    };
  }, [open]);

  // Reset on unmount so a stale "open" doesn't leak into the next layout.
  useEffect(() => () => setSidebarDrawerOpen(false), []);

  return open;
}

/** Backdrop rendered next to the sidebar while the drawer is open. */
export function SidebarDrawerBackdrop({ open }) {
  if (!open) return null;
  return (
    <div
      className="wz-sidebar-backdrop"
      aria-hidden="true"
      onClick={() => setSidebarDrawerOpen(false)}
    />
  );
}

/** Hamburger button shown in topbars below the drawer breakpoint. */
export function SidebarToggleButton() {
  const open = useSidebarDrawerOpen();
  return (
    <button
      type="button"
      className="wz-icon-btn wz-sidebar-toggle"
      aria-label={open ? "Close navigation menu" : "Open navigation menu"}
      aria-controls={SIDEBAR_DRAWER_ID}
      aria-expanded={open}
      title="Menu"
      onClick={() => setSidebarDrawerOpen((prev) => !prev)}
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
        <line x1="4" y1="6" x2="20" y2="6" />
        <line x1="4" y1="12" x2="20" y2="12" />
        <line x1="4" y1="18" x2="20" y2="18" />
      </svg>
    </button>
  );
}
