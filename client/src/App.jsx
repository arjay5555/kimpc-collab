import React, { lazy, Suspense } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import { getDashboardForRole } from "./services/api";
import ProtectedRoute from "./components/ProtectedRoute";
import MemberLayout from "./components/MemberLayout";
import VersionConflictBanner from "./components/VersionConflictBanner";
import ModalScrollLockWatcher from "./components/ModalScrollLockWatcher";

// Auth
import Login from "./pages/Auth/Login";
import ActivateAccount from "./pages/Auth/ActivateAccount";
import ForgotPassword from "./pages/Auth/ForgotPassword";
import ResetPassword from "./pages/Auth/ResetPassword";

// Member
import MemberDashboard from "./pages/Member/MemberDashboard";
import Applications from "./pages/Member/Applications";
import BookingHistory from "./pages/Member/BookingHistory";
import EquipmentCatalog from "./pages/Member/EquipmentCatalog";
import Notifications from "./pages/Member/Notifications";
import Settings from "./pages/Member/Settings";
import MemberPayments from "./pages/Member/Payments";

// Manager
import ManagerDashboard from "./pages/Manager/ManagerDashboard";
import BookingApprovals from "./pages/Manager/BookingApprovals";
import Units from "./pages/Manager/Units";
import ManagerCalendar from "./pages/Manager/ManagerCalendar";
import Drivers from "./pages/Manager/Drivers";
import Payments from "./pages/Manager/Payments";
import Expenses from "./pages/Manager/Expenses";

// Admin
import AdminDashboard from "./pages/Admin/AdminDashboard";
import AdminNotificationsPage from "./pages/Admin/AdminNotificationsPage";
import AccountManagement from "./pages/Admin/AccountManagement";
import AdminBackups from "./pages/Admin/AdminBackups";
import AdminSettings from "./pages/Admin/AdminSettings";
import AuditLogs from "./pages/Admin/AuditLogs";
import AdminIntegrations from "./pages/Admin/AdminIntegrations";

import AdminSystemSettings from "./pages/Admin/AdminSystemSettings";

const AdminReports = lazy(() => import("./pages/Admin/AdminReports"));
const ManagerReports = lazy(() => import("./pages/Manager/ManagerReports"));

function RootRedirect() {
  const { user, isAuthenticated } = useAuth();
  if (isAuthenticated && user?.role) {
    return <Navigate to={getDashboardForRole(user.role)} replace />;
  }
  return <Navigate to="/login" replace />;
}

export default function App() {
  return (
    <>
    <VersionConflictBanner />
    <ModalScrollLockWatcher />
    <Suspense fallback={<p role="status">Loading page…</p>}>
    <Routes>
      <Route path="/manager/notifications" element={
        <ProtectedRoute allowedRoles={["manager"]}><AdminNotificationsPage manager /></ProtectedRoute>
      } />
      <Route path="/manager/settings" element={
        <ProtectedRoute allowedRoles={["manager"]}><AdminSettings manager /></ProtectedRoute>
      } />
      <Route path="/admin/system-settings/:section?" element={
        <ProtectedRoute allowedRoles={["admin"]}>
          <AdminSystemSettings />
        </ProtectedRoute>
      } />
      <Route path="/" element={<RootRedirect />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Navigate to="/login#signup" replace />} />
      <Route path="/registration" element={<Navigate to="/login#signup" replace />} />
      <Route path="/activate-account" element={<ActivateAccount />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />

      {/* Member Routes */}
      <Route
        path="/member"
        element={
          <ProtectedRoute allowedRoles={["member", "manager", "admin"]}>
            <MemberLayout>
              <MemberDashboard />
            </MemberLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/applications"
        element={
          <ProtectedRoute allowedRoles={["member", "manager", "admin"]}>
            <MemberLayout>
              <Applications />
            </MemberLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/my-bookings"
        element={
          <ProtectedRoute allowedRoles={["member", "manager", "admin"]}>
            <MemberLayout>
              <Applications />
            </MemberLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/member/payments"
        element={
          <ProtectedRoute allowedRoles={["member", "manager", "admin"]}>
            <MemberLayout>
              <MemberPayments />
            </MemberLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/member/history"
        element={
          <ProtectedRoute allowedRoles={["member", "manager", "admin"]}>
            <MemberLayout>
              <BookingHistory />
            </MemberLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/member/book"
        element={
          <ProtectedRoute allowedRoles={["member", "manager", "admin"]}>
            <MemberLayout>
              <EquipmentCatalog />
            </MemberLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/member/book/:id"
        element={
          <ProtectedRoute allowedRoles={["member", "manager", "admin"]}>
            <MemberLayout>
              <EquipmentCatalog />
            </MemberLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/member/notifications"
        element={
          <ProtectedRoute allowedRoles={["member", "manager", "admin"]}>
            <MemberLayout>
              <Notifications />
            </MemberLayout>
          </ProtectedRoute>
        }
      />
      <Route
        path="/member/settings"
        element={
          <ProtectedRoute allowedRoles={["member"]}>
            <MemberLayout>
              <Settings />
            </MemberLayout>
          </ProtectedRoute>
        }
      />

      {/* Manager Routes */}
      <Route
        path="/manager"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <ManagerDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/booking-approvals"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <BookingApprovals />
          </ProtectedRoute>
        }
      />
      <Route
        path="/manager/bookings"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <BookingApprovals />
          </ProtectedRoute>
        }
      />
      <Route
        path="/manager/units"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <Units />
          </ProtectedRoute>
        }
      />
      <Route
        path="/units"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <Units />
          </ProtectedRoute>
        }
      />
      <Route
        path="/manager/calendar"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <ManagerCalendar />
          </ProtectedRoute>
        }
      />
      <Route
        path="/calendar"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <ManagerCalendar />
          </ProtectedRoute>
        }
      />
      <Route
        path="/manager/drivers"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <Drivers />
          </ProtectedRoute>
        }
      />
      <Route
        path="/drivers"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <Drivers />
          </ProtectedRoute>
        }
      />
      <Route
        path="/manager/financials"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <Payments />
          </ProtectedRoute>
        }
      />
      <Route
        path="/financials"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <Payments />
          </ProtectedRoute>
        }
      />
      <Route
        path="/manager/financials/payments"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <Payments />
          </ProtectedRoute>
        }
      />
      <Route
        path="/financials/payments"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <Payments />
          </ProtectedRoute>
        }
      />
      <Route
        path="/manager/payments"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <Payments />
          </ProtectedRoute>
        }
      />
      <Route
        path="/manager/financials/expenses"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <Expenses />
          </ProtectedRoute>
        }
      />
      <Route
        path="/financials/expenses"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <Expenses />
          </ProtectedRoute>
        }
      />
      <Route
        path="/manager/expenses"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <Expenses />
          </ProtectedRoute>
        }
      />
      <Route
        path="/manager/reports"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <ManagerReports />
          </ProtectedRoute>
        }
      />
      <Route
        path="/reports"
        element={
          <ProtectedRoute allowedRoles={["manager", "admin"]}>
            <ManagerReports />
          </ProtectedRoute>
        }
      />

      {/* Admin Routes */}
      <Route
        path="/admin"
        element={
          <ProtectedRoute allowedRoles={["admin"]}>
            <AdminDashboard />
          </ProtectedRoute>
        }
      />
      <Route
        path="/account-management"
        element={
          <ProtectedRoute allowedRoles={["admin"]}>
            <AccountManagement />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/notifications"
        element={
          <ProtectedRoute allowedRoles={["admin"]}>
            <AdminNotificationsPage />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/reports"
        element={
          <ProtectedRoute allowedRoles={["admin"]}>
            <AdminReports />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/settings"
        element={
          <ProtectedRoute allowedRoles={["admin"]}>
            <AdminSettings />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/backups"
        element={
          <ProtectedRoute allowedRoles={["admin"]}>
            <AdminBackups />
          </ProtectedRoute>
        }
      />
      <Route
        path="/audit-logs"
        element={
          <ProtectedRoute allowedRoles={["admin"]}>
            <AuditLogs />
          </ProtectedRoute>
        }
      />
      {/* Manager account audit history */}
      <Route
        path="/manager/audit-logs"
        element={
          <ProtectedRoute allowedRoles={["manager"]}>
            <AuditLogs />
          </ProtectedRoute>
        }
      />
      <Route
        path="/admin/integrations"
        element={
          <ProtectedRoute allowedRoles={["admin"]}>
            <AdminIntegrations />
          </ProtectedRoute>
        }
      />

      {/* Catch-all */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </Suspense>
    </>
  );
}
