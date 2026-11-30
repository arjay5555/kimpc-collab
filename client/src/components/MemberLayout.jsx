import React, { useEffect, useState } from "react";
import { Outlet } from "react-router-dom";
import MemberSidebar from "./MemberSidebar";
import "../styles/admin-kimpc.css";
import "../styles/member-portal.css";

export default function MemberLayout({ children }) {
  // Follow the app-wide theme (set in Settings) so member pages match the rest of the system.
  const currentTheme = () =>
    document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  const [theme, setTheme] = useState(currentTheme);

  useEffect(() => {
    const syncTheme = (event) => {
      const next = event?.detail?.effective || (typeof event?.detail === "string" ? event.detail : "") || currentTheme();
      setTheme(next === "dark" ? "dark" : "light");
    };
    window.addEventListener("kimpc-theme-change", syncTheme);
    window.addEventListener("member-theme-change", syncTheme);
    return () => {
      window.removeEventListener("kimpc-theme-change", syncTheme);
      window.removeEventListener("member-theme-change", syncTheme);
    };
  }, []);

  return (
    <div className="wz-dashboard-container member-portal" data-theme={theme}>
      <MemberSidebar />
      <main className="wz-content-wrapper member-main">{children || <Outlet />}</main>
    </div>
  );
}
