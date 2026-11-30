import React from "react";
import { useAuth } from "../../context/AuthContext";
import AdminSidebar from "../../components/AdminSidebar";
import AdminTopbar from "../../components/AdminTopbar";
import ManagerSidebar from "../../components/ManagerSidebar";
import ManagerTopbar from "../../components/ManagerTopbar";
import { AdminNotificationList } from "../../components/AdminNotifications";
import "../../styles/admin-kimpc.css";

export default function AdminNotificationsPage({ manager = false }) {
  const { user } = useAuth();
  const Sidebar = manager ? ManagerSidebar : AdminSidebar;
  const Topbar = manager ? ManagerTopbar : AdminTopbar;

  return (
    <div className="wz-dashboard-container">
      <Sidebar />
      <main className="wz-content-wrapper wz-admin-notification-workspace">
        <Topbar title="Notifications" />
        <AdminNotificationList key={user?.email} email={user?.email} manager={manager} />
      </main>
    </div>
  );
}
