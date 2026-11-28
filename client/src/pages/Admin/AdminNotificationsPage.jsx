import React from "react";
import { useAuth } from "../../context/AuthContext";
import AdminSidebar from "../../components/AdminSidebar";
import AdminTopbar from "../../components/AdminTopbar";
import { AdminNotificationList } from "../../components/AdminNotifications";
import "../../styles/admin-kimpc.css";

export default function AdminNotificationsPage() {
  const { user } = useAuth();

  return (
    <div className="wz-dashboard-container">
      <AdminSidebar />
      <main className="wz-content-wrapper wz-admin-notification-workspace">
        <AdminTopbar title="Notifications" />
        <AdminNotificationList key={user?.email} email={user?.email} />
      </main>
    </div>
  );
}
