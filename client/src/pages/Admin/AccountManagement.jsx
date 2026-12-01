import React, { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import AccountDialog from "./AccountDialog";
import CreateAccountDialog from "./CreateAccountDialog";
import AdminTablePagination from "../../components/AdminTablePagination";
import { ADMIN_PAGE_SIZE, useAdminTablePage } from "../../utils/adminTablePagination";
import { useAuth } from "../../context/AuthContext";
import { api } from "../../services/api";
import AdminSidebar from "../../components/AdminSidebar";
import AdminTopbar from "../../components/AdminTopbar";
import { COVER_FEATURES } from "../../services/coverAccess";
import { validatePhone } from "../../utils/phone";
import "../../styles/admin-kimpc.css";

export default function AccountManagement() {
  const { user: currentUser, logout, updateProfile } = useAuth();

  // Accounts state
  const [accounts, setAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [searchParams, setSearchParams] = useSearchParams();
  const [searchQuery, setSearchQuery] = useState(() => searchParams.get("q") || "");
  const [filterStatus, setFilterStatus] = useState("all"); // "all" | "pending" | "active" | "deactivated" | "declined" | "staff"
  const [feedback, setFeedback] = useState({ message: "", isError: false });

  const [accountDialog, setAccountDialog] = useState(null);

  // Decline confirmation modal state
  const [declineModal, setDeclineModal] = useState({ open: false, account: null, reason: "" });

  // Add Account (Staff & Member) modal state
  const [addModal, setAddModal] = useState({
    open: false,
    role: "member", // "member" | "manager" | "admin"
    fullName: "",
    email: "",
    phone: "",
    cooperativeId: "",
    password: "",
    adminPin: "",
    mustChangePassword: true,
    isSubmitting: false,
    feedback: { message: "", isError: false },
  });
  const [createdAccountResult, setCreatedAccountResult] = useState(null);
  const [copiedCredentials, setCopiedCredentials] = useState(false);

  const fetchAccounts = async () => {
    const res = await api("/accounts", { skipCache: true });
    if (res.ok && !res.isOffline && Array.isArray(res.data)) {
      setAccounts(res.data);
      setLoadError("");
    } else {
      setLoadError(res.data?.error || "Could not load current account records.");
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchAccounts();
    window.addEventListener("focus", fetchAccounts);
    return () => window.removeEventListener("focus", fetchAccounts);
  }, []);

  // Account Action 1: Activate / Verify
  const handleActivateAccount = async (account) => {
    setFeedback({ message: `Activating ${account.fullName}...`, isError: false });
    const res = await api(`/admin/accounts/${encodeURIComponent(account.email)}/activate`, {
      method: "PATCH",
      body: {},
    });

    if (!res.ok) {
      setFeedback({
        message: res.data?.error || `Failed to activate account (HTTP ${res.status}).`,
        isError: true,
      });
    } else {
      setFeedback({ message: `Account "${account.fullName}" has been activated and verified successfully!`, isError: false });
      fetchAccounts();
      setTimeout(() => setFeedback({ message: "", isError: false }), 4000);
    }
  };

  // Account Action 2: Decline registration
  const handleConfirmDecline = async () => {
    if (!declineModal.account) return;
    const account = declineModal.account;
    const reason = declineModal.reason.trim() || "Application declined by administrator";

    setFeedback({ message: `Declining registration for ${account.fullName}...`, isError: false });
    const res = await api(`/admin/accounts/${encodeURIComponent(account.email)}/decline`, {
      method: "PATCH",
      body: { reason },
    });

    setDeclineModal({ open: false, account: null, reason: "" });

    if (!res.ok) {
      setFeedback({
        message: res.data?.error || `Failed to decline account (HTTP ${res.status}).`,
        isError: true,
      });
    } else {
      setFeedback({ message: `Registration for "${account.fullName}" has been declined.`, isError: false });
      fetchAccounts();
      setTimeout(() => setFeedback({ message: "", isError: false }), 4000);
    }
  };

  // Account Action 3: Deactivate (preserves all records and places below active accounts)
  const handleDeactivateAccount = async (account) => {
    if (currentUser?.email && account.email.toLowerCase() === currentUser.email.toLowerCase()) {
      setFeedback({ message: "You cannot deactivate your own active administrator account.", isError: true });
      return;
    }

    setFeedback({ message: `Deactivating ${account.fullName} while preserving all records...`, isError: false });
    const res = await api(`/admin/accounts/${encodeURIComponent(account.email)}/deactivate`, {
      method: "PATCH",
      body: { reason: "Deactivated by administrator" },
    });

    if (!res.ok) {
      setFeedback({
        message: res.data?.error || `Failed to deactivate account (HTTP ${res.status}).`,
        isError: true,
      });
    } else {
      setFeedback({
        message: `Account "${account.fullName}" has been deactivated and placed below active accounts. All historical records are preserved.`,
        isError: false,
      });
      fetchAccounts();
      setTimeout(() => setFeedback({ message: "", isError: false }), 4000);
    }
  };

  // Manager cover: temporary manager access for a member while the manager is on leave
  const closedCoverModal = { open: false, account: null, until: "", permissions: {} };
  const [coverModal, setCoverModal] = useState(closedCoverModal);
  const hasActiveCover = (acc) =>
    acc.role === "member" && Boolean(acc.managerCover?.until) && new Date(acc.managerCover.until) > new Date();
  const toLocalInput = (d) => {
    const date = new Date(d);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  const openCoverModal = (acc) =>
    setCoverModal(
      hasActiveCover(acc)
        ? { open: true, account: acc, until: toLocalInput(acc.managerCover.until), permissions: { ...(acc.managerCover.permissions || {}) } }
        : { ...closedCoverModal, open: true, account: acc }
    );
  const setCoverLevel = (feature, level) =>
    setCoverModal((m) => {
      const permissions = { ...m.permissions };
      if (level) permissions[feature] = level;
      else delete permissions[feature];
      return { ...m, permissions };
    });
  const coverReady = Boolean(coverModal.until) && Object.keys(coverModal.permissions).length > 0;

  const handleAssignCover = async () => {
    const { account, until, permissions } = coverModal;
    if (!account || !coverReady) return;
    const res = await api(`/admin/accounts/${encodeURIComponent(account.email)}/manager-cover`, {
      method: "PUT",
      body: { until: new Date(until).toISOString(), permissions },
    });
    if (!res.ok) {
      setFeedback({ message: res.data?.error || `Failed to assign manager access (HTTP ${res.status}).`, isError: true });
      return;
    }
    setCoverModal(closedCoverModal);
    setFeedback({
      message: `"${account.fullName}" can manage the manager portal until ${new Date(until).toLocaleString()}. They must sign in again to switch portals.`,
      isError: false,
    });
    fetchAccounts();
  };

  const handleRevokeCover = async (account) => {
    const res = await api(`/admin/accounts/${encodeURIComponent(account.email)}/manager-cover`, { method: "DELETE" });
    if (!res.ok) {
      setFeedback({ message: res.data?.error || `Failed to revoke manager access (HTTP ${res.status}).`, isError: true });
      return;
    }
    setFeedback({ message: `Manager access for "${account.fullName}" has been revoked.`, isError: false });
    fetchAccounts();
  };

  // Legacy helper for toggle
  const handleToggleActive = async (account) => {
    if (account.isSuspended) {
      await handleActivateAccount(account);
    } else {
      await handleDeactivateAccount(account);
    }
  };

  const replaceAccount = (originalEmail, updated) => {
    setAccounts((previous) => previous.map((account) => account.email === originalEmail ? updated : account));
  };

  const openAccountDetails = async (account) => {
    setAccountDialog({ email: account.email, mode: "details" });
    const response = await api(`/accounts/${encodeURIComponent(account.email)}`, { skipCache: true });
    if (response.ok && !response.isOffline && response.data?.email === account.email) {
      setAccounts((previous) => previous.map((item) =>
        item.email === account.email && (item.version ?? 0) <= (response.data.version ?? 0) ? response.data : item
      ));
    }
  };

  const saveAccountProfile = async (account, changes, version) => {
    const response = await api(`/accounts/${encodeURIComponent(account.email)}`, {
      method: "PATCH",
      body: { ...changes, version },
    });
    if (!response.ok) return response.data?.error || "Could not save account details.";

    const updated = response.data;
    if (typeof updated?.email !== "string" || !updated.email) {
      return "The server did not confirm the saved account. Reopen the account to check its current details.";
    }
    const unconfirmed = Object.entries(changes).some(([field, value]) => {
      const savedValue = field === "defaultFarmLocation"
        ? updated.memberSettings?.defaultFarmLocation
        : updated[field];
      if (field === "email" || field === "username") return savedValue !== value.toLowerCase();
      if (field === "phone") return (savedValue ?? "") !== validatePhone(value).value;
      return (savedValue ?? "") !== value;
    });
    replaceAccount(account.email, updated);
    setAccountDialog({ email: updated.email, mode: "details" });
    if (account.email === currentUser?.email) {
      if (updated.email !== account.email) logout();
      else updateProfile({ fullName: updated.fullName });
    }
    return unconfirmed ? "The server did not save all changes. Your entries are still in the form." : "";
  };

  const handleIssueOtp = async (account) => {
    if (!window.confirm("Generate a one-time password? This replaces the current password and signs the account out.")) return {};
    const response = await api(`/accounts/${encodeURIComponent(account.email)}`, {
      method: "PATCH",
      body: { issueRecoveryPassword: true, version: account.version },
    });
    if (!response.ok) return { error: response.data?.error || "Could not issue a one-time password." };
    replaceAccount(account.email, response.data.account);
    return { temporaryPassword: response.data.temporaryPassword };
  };

  // Helper to generate a random 10-character alphanumeric password
  const generateRandomPassword = () => {
    const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    const lower = "abcdefghijkmnopqrstuvwxyz";
    const digits = "23456789";
    const special = "@#$!";
    const all = upper + lower + digits + special;
    let pwd = "";
    pwd += upper[Math.floor(Math.random() * upper.length)];
    pwd += lower[Math.floor(Math.random() * lower.length)];
    pwd += digits[Math.floor(Math.random() * digits.length)];
    pwd += special[Math.floor(Math.random() * special.length)];
    for (let i = 4; i < 10; i++) {
      pwd += all[Math.floor(Math.random() * all.length)];
    }
    return pwd;
  };

  const handleOpenAddModal = () => {
    setAddModal({
      open: true,
      role: "member",
      fullName: "",
      email: "",
      phone: "",
      cooperativeId: "",
      password: generateRandomPassword(),
      adminPin: "",
      mustChangePassword: true,
      isSubmitting: false,
      feedback: { message: "", isError: false },
    });
  };

  // Submit Add Account form
  const handleCreateAccountSubmit = async (e) => {
    e.preventDefault();
    const fullName = addModal.fullName.trim();
    const email = addModal.email.trim();

    if (!fullName || !email) {
      setAddModal((prev) => ({
        ...prev,
        feedback: { message: "Full Name and Email Address are required.", isError: true },
      }));
      return;
    }

    if (addModal.password.length < 8 || !/[A-Za-z]/.test(addModal.password) || !/\d/.test(addModal.password)) {
      setAddModal((prev) => ({
        ...prev,
        feedback: { message: "Password must be at least 8 characters with a letter and a number.", isError: true },
      }));
      return;
    }

    const phoneCheck = validatePhone(addModal.phone);
    if (!phoneCheck.ok) {
      setAddModal((prev) => ({
        ...prev,
        feedback: { message: phoneCheck.error, isError: true },
      }));
      return;
    }

    if (addModal.role === "admin" && addModal.adminPin && !/^\d{6}$/.test(addModal.adminPin.trim())) {
      setAddModal((prev) => ({
        ...prev,
        feedback: { message: "Admin PIN must be exactly 6 digits.", isError: true },
      }));
      return;
    }

    setAddModal((prev) => ({ ...prev, isSubmitting: true, feedback: { message: "", isError: false } }));

    const payload = {
      fullName,
      email,
      phone: phoneCheck.value,
      role: addModal.role,
      password: addModal.password,
      cooperativeId: addModal.cooperativeId.trim() || undefined,
      adminPin: addModal.role === "admin" ? addModal.adminPin.trim() : undefined,
      mustChangePassword: addModal.mustChangePassword,
    };

    const res = await api("/accounts", {
      method: "POST",
      body: payload,
    });

    if (!res.ok) {
      setAddModal((prev) => ({
        ...prev,
        isSubmitting: false,
        feedback: { message: res.data?.error || "Failed to create account.", isError: true },
      }));
      return;
    }

    // Success: close form and display credentials summary
    setAddModal((prev) => ({ ...prev, open: false, isSubmitting: false }));
    setCreatedAccountResult({
      fullName: payload.fullName,
      email: payload.email,
      role: payload.role,
      cooperativeId: res.data?.cooperativeId || payload.cooperativeId || "N/A",
      password: payload.password,
      oneTimePin: res.data?.oneTimePin || (payload.role === "admin" ? payload.adminPin : null),
      activationEmailSent: res.data?.activationEmailSent,
    });

    setFeedback({
      message: res.data?.activationEmailSent
        ? "Account created. An activation link was sent to " + payload.email + "."
        : "Account created. The activation email could not be sent. The account holder can request a new link on the sign-in page.",
      isError: !res.data?.activationEmailSent,
    });

    fetchAccounts();
  };

  // Helper to copy credentials to clipboard
  const handleCopyCredentials = () => {
    if (!createdAccountResult) return;
    const { fullName, role, email, cooperativeId, password, oneTimePin } = createdAccountResult;
    const text = [
      `--- KIMPC Cooperative Account Credentials ---`,
      `Full Name: ${fullName}`,
      `Role: ${role.toUpperCase()}`,
      cooperativeId && cooperativeId !== "N/A" ? `Cooperative No. ID: ${cooperativeId}` : null,
      `Email Address: ${email}`,
      `Temporary Password: ${password}`,
      oneTimePin ? `Admin Setup PIN: ${oneTimePin}` : null,
      `Login URL: ${window.location.origin}/login`,
      `---------------------------------------------`,
    ]
      .filter(Boolean)
      .join("\n");

    navigator.clipboard.writeText(text);
    setCopiedCredentials(true);
    setTimeout(() => setCopiedCredentials(false), 3000);
  };

  // Account status resolver
  const getAccountStatus = (acc) => {
    if (acc.verificationStatus === "declined") {
      return { key: "declined", label: "Declined", color: "#dc2626", bg: "#fee2e2" };
    }
    if (acc.verificationStatus === "pending" || !acc.emailVerified) {
      return { key: "pending", label: acc.emailVerified ? "Pending approval" : "Email activation pending", color: "#b45309", bg: "#fef3c7" };
    }
    if (acc.isSuspended) {
      return { key: "deactivated", label: "Deactivated", color: "#475569", bg: "#f1f5f9" };
    }
    return { key: "active", label: "Active", color: "#166534", bg: "#dcfce7" };
  };

  // Filtering
  const filtered = accounts.filter((acc) => {
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      (acc.fullName || "").toLowerCase().includes(q) ||
      (acc.email || "").toLowerCase().includes(q) ||
      (acc.username || "").toLowerCase().includes(q) ||
      (acc.cooperativeId || "").toLowerCase().includes(q);

    if (!matchesSearch) return false;

    const status = getAccountStatus(acc).key;
    const role = (acc.role || "").toLowerCase();

    if (filterStatus === "all") return true;
    if (filterStatus === "pending") return status === "pending";
    if (filterStatus === "active") return status === "active";
    if (filterStatus === "deactivated") return status === "deactivated";
    if (filterStatus === "declined") return status === "declined";
    if (filterStatus === "staff") return role === "manager" || role === "admin";
    return true;
  });

  const rolePriority = { admin: 0, manager: 1, member: 2 };
  const sortedAccounts = filtered.sort((a, b) => {
    const roleA = rolePriority[(a.role || "member").toLowerCase()] ?? 3;
    const roleB = rolePriority[(b.role || "member").toLowerCase()] ?? 3;
    if (roleA !== roleB) return roleA - roleB;

    const statusA = getAccountStatus(a).key;
    const statusB = getAccountStatus(b).key;

    const priority = {
      pending: 0,
      active: 1,
      deactivated: 2,
      declined: 3,
    };

    const rankA = priority[statusA] ?? 1;
    const rankB = priority[statusB] ?? 1;

    if (rankA !== rankB) {
      return rankA - rankB;
    }

    const dateA = new Date(a.createdAt || a.verifiedAt || 0).getTime();
    const dateB = new Date(b.createdAt || b.verifiedAt || 0).getTime();
    return dateB - dateA;
  });

  // KPI counts
  const pendingCount = accounts.filter((a) => getAccountStatus(a).key === "pending").length;
  const activeCount = accounts.filter((a) => getAccountStatus(a).key === "active").length;
  const deactivatedCount = accounts.filter((a) => getAccountStatus(a).key === "deactivated").length;
  const staffCount = accounts.filter((a) => ["manager", "admin"].includes((a.role || "").toLowerCase())).length;

  const notificationAccount = searchParams.get("view");
  const activeDialog = accountDialog || (notificationAccount ? { email: notificationAccount, mode: "details" } : null);
  const dialogAccount = activeDialog ? accounts.find(({ email }) => email === activeDialog.email) : null;
  const closeAccountDialog = () => {
    setAccountDialog(null);
    if (notificationAccount) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete("view");
      setSearchParams(nextParams, { replace: true });
    }
  };
  const accountPage = useAdminTablePage(sortedAccounts, JSON.stringify([searchQuery, filterStatus]));

  return (
    <div className="wz-dashboard-container">
      {/* ================= Left Navigation Sidebar ================= */}
      <AdminSidebar />

      {/* ================= Center Content Area ================= */}
      <main className="wz-content-wrapper">
        <AdminTopbar
          title="Accounts"
          subtitle="Verify new registrations and manage active/deactivated status."
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          searchPlaceholder="Search name, username, email, or cooperative ID"
        />

        {/* Global Feedback Alert */}
        {feedback.message && (
          <div
            style={{
              padding: "12px 18px",
              marginBottom: "20px",
              borderRadius: "10px",
              background: feedback.isError ? "#fef2f2" : "#f0fdf4",
              border: `1px solid ${feedback.isError ? "#fca5a5" : "#86efac"}`,
              color: feedback.isError ? "#991b1b" : "#166534",
              fontSize: "0.86rem",
              fontWeight: 500,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <span>{feedback.message}</span>
            <button
              onClick={() => setFeedback({ message: "", isError: false })}
              style={{ background: "none", border: "none", color: "inherit", cursor: "pointer", fontWeight: 700 }}
            >
              ✕
            </button>
          </div>
        )}

        {/* 4 Summary Metric Cards */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "14px", marginBottom: "20px" }}>
          {/* Card 1: Total Accounts */}
          <div style={{ padding: "16px 18px", background: "var(--wz-card-bg, #ffffff)", border: "1px solid var(--wz-border, #e2e8f0)", borderRadius: "12px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <div style={{ fontSize: "0.72rem", color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>Total Accounts</div>
              <div style={{ fontSize: "1.45rem", fontWeight: 800, color: "var(--wz-text, #0f172a)", marginTop: "2px" }}>{accounts.length}</div>
            </div>
            <div style={{ width: "36px", height: "36px", borderRadius: "8px", background: "#f1f5f9", display: "flex", alignItems: "center", justifyContent: "center", color: "#475569" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                <path d="M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
            </div>
          </div>

          {/* Card 2: Pending Verification */}
          <div style={{ padding: "16px 18px", background: "var(--wz-card-bg, #ffffff)", border: "1px solid var(--wz-border, #e2e8f0)", borderRadius: "12px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <div style={{ fontSize: "0.72rem", color: "#b45309", fontWeight: 700, textTransform: "uppercase" }}>Pending Verification</div>
              <div style={{ fontSize: "1.45rem", fontWeight: 800, color: pendingCount > 0 ? "#b45309" : "var(--wz-text, #0f172a)", marginTop: "2px" }}>
                {pendingCount}
              </div>
            </div>
            <div style={{ width: "36px", height: "36px", borderRadius: "8px", background: "#fef3c7", display: "flex", alignItems: "center", justifyContent: "center", color: "#b45309" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <polyline points="12 6 12 12 14 14" />
              </svg>
            </div>
          </div>

          {/* Card 3: Active Members */}
          <div style={{ padding: "16px 18px", background: "var(--wz-card-bg, #ffffff)", border: "1px solid var(--wz-border, #e2e8f0)", borderRadius: "12px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <div style={{ fontSize: "0.72rem", color: "#166534", fontWeight: 700, textTransform: "uppercase" }}>Active Verified</div>
              <div style={{ fontSize: "1.45rem", fontWeight: 800, color: "#166534", marginTop: "2px" }}>{activeCount}</div>
            </div>
            <div style={{ width: "36px", height: "36px", borderRadius: "8px", background: "#dcfce7", display: "flex", alignItems: "center", justifyContent: "center", color: "#166534" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <polyline points="20 6 9 17 4 12" />
              </svg>
            </div>
          </div>

          {/* Card 4: Deactivated (Preserved Records) */}
          <div style={{ padding: "16px 18px", background: "var(--wz-card-bg, #ffffff)", border: "1px solid var(--wz-border, #e2e8f0)", borderRadius: "12px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <div style={{ fontSize: "0.72rem", color: "#64748b", fontWeight: 700, textTransform: "uppercase" }}>Deactivated (Preserved)</div>
              <div style={{ fontSize: "1.45rem", fontWeight: 800, color: "var(--wz-text, #0f172a)", marginTop: "2px" }}>{deactivatedCount}</div>
            </div>
            <div style={{ width: "36px", height: "36px", borderRadius: "8px", background: "#f1f5f9", display: "flex", alignItems: "center", justifyContent: "center", color: "#64748b" }}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <line x1="4.93" y1="4.93" x2="19.07" y2="19.07" />
              </svg>
            </div>
          </div>
        </div>

        {/* ================= ACCOUNTS DIRECTORY & VERIFICATION ================= */}
        <div className="wz-table-card">
            <div className="wz-table-toolbar">
              <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                <h3 className="wz-table-title" style={{ margin: 0 }}>Registered Cooperative Accounts</h3>
                <span style={{ fontSize: "0.76rem", color: "#64748b", fontWeight: 600 }}>({filtered.length} found)</span>
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                {/* Filter Pills */}
                <div style={{ display: "inline-flex", background: "#f1f5f9", padding: "3px", borderRadius: "8px", flexWrap: "wrap" }}>
                  {[
                    { key: "all", label: "All" },
                    { key: "pending", label: `Pending (${pendingCount})` },
                    { key: "active", label: "Active" },
                    { key: "deactivated", label: "Deactivated" },
                    { key: "declined", label: "Declined" },
                    { key: "staff", label: `Staff (${staffCount})` },
                  ].map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setFilterStatus(tab.key)}
                      style={{
                        padding: "4px 10px",
                        borderRadius: "6px",
                        border: "none",
                        background: filterStatus === tab.key ? "#ffffff" : "transparent",
                        color: filterStatus === tab.key ? "#0f172a" : "#64748b",
                        fontWeight: 600,
                        fontSize: "0.75rem",
                        cursor: "pointer",
                        boxShadow: filterStatus === tab.key ? "0 1px 3px rgba(0,0,0,0.08)" : "none",
                      }}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleOpenAddModal}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    padding: "6px 14px",
                    background: "#166534",
                    border: "1px solid #14532d",
                    borderRadius: "8px",
                    color: "#ffffff",
                    fontSize: "0.78rem",
                    fontWeight: 700,
                    cursor: "pointer",
                    boxShadow: "0 2px 6px rgba(22, 101, 52, 0.25)",
                    transition: "all 0.15s ease",
                  }}
                  title="Create and verify a new Member or Staff account"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <line x1="12" y1="5" x2="12" y2="19" />
                    <line x1="5" y1="12" x2="19" y2="12" />
                  </svg>
                  <span>Add Account</span>
                </button>
              </div>
            </div>

            <div className="wz-table-responsive wz-accounts-table-frame" style={{ "--account-table-page-size": ADMIN_PAGE_SIZE }}>
              <table className="wz-table">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Cooperative ID</th>
                    <th scope="col">Username</th>
                    <th scope="col">Email</th>
                    <th scope="col">Role</th>
                    <th scope="col">Status</th>
                    <th scope="col" style={{ textAlign: "right" }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan="7" style={{ padding: "32px", textAlign: "center", color: "#64748b" }}>
                        Loading accounts directory...
                      </td>
                    </tr>
                  ) : loadError ? (
                    <tr><td colSpan="7" role="alert">{loadError}</td></tr>
                  ) : sortedAccounts.length === 0 ? (
                    <tr>
                      <td colSpan="7" style={{ padding: "32px", textAlign: "center", color: "#64748b" }}>
                        No matching accounts found for the current filter.
                      </td>
                    </tr>
                  ) : (
                    accountPage.rows.map((acc) => {
                      const statusInfo = getAccountStatus(acc);
                      const isStaff = ["manager", "admin"].includes((acc.role || "").toLowerCase());
                      const isDeactivated = statusInfo.key === "deactivated";
                      const isSelf = Boolean(
                        currentUser?.email && acc.email.toLowerCase() === currentUser.email.toLowerCase()
                      );

                      return (
                        <tr
                          key={acc._id || acc.email}
                          style={{
                            opacity: isDeactivated ? 0.75 : 1,
                            background: isDeactivated ? "rgba(241, 245, 249, 0.4)" : "transparent",
                          }}
                        >
                          <td>
                            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                              <div
                                style={{
                                  width: "32px",
                                  height: "32px",
                                  borderRadius: "50%",
                                  background: isStaff ? "#0f172a" : isDeactivated ? "#64748b" : "#166534",
                                  color: "#ffffff",
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                  fontWeight: 700,
                                  fontSize: "0.82rem",
                                  flexShrink: 0,
                                }}
                              >
                                {acc.fullName ? acc.fullName[0].toUpperCase() : "U"}
                              </div>
                              <div>
                                <div style={{ fontWeight: 700, color: "var(--wz-text, #0f172a)", fontSize: "0.86rem" }}>
                                  {acc.fullName || "—"}
                                  {isSelf && (
                                    <span style={{ marginLeft: "6px", fontSize: "0.7rem", color: "#166534", fontWeight: 700 }}>
                                      (You)
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td style={{ fontFamily: "monospace", color: "#0f766e", fontWeight: 600 }}>
                            {acc.cooperativeId || "—"}
                          </td>
                          <td>{acc.username || "—"}</td>
                          <td>{acc.email}</td>
                          <td>
                            <span
                              style={{
                                padding: "3px 9px",
                                borderRadius: "12px",
                                fontSize: "0.74rem",
                                fontWeight: 700,
                                textTransform: "capitalize",
                                background:
                                  acc.role === "admin"
                                    ? "#f1f5f9"
                                    : acc.role === "manager"
                                    ? "#e0f2fe"
                                    : "#dcfce7",
                                color:
                                  acc.role === "admin"
                                    ? "#0f172a"
                                    : acc.role === "manager"
                                    ? "#0369a1"
                                    : "#15803d",
                              }}
                            >
                              {acc.role || "member"}
                            </span>
                            {hasActiveCover(acc) && (
                              <div style={{ fontSize: "0.7rem", color: "#0369a1", fontWeight: 700, marginTop: "3px" }}>
                                Acting manager until {new Date(acc.managerCover.until).toLocaleString()}
                              </div>
                            )}
                          </td>
                          <td>
                            <button
                              type="button"
                              className="wz-account-status-button"
                              data-status={statusInfo.key}
                              disabled={isSelf || !acc.emailVerified}
                              aria-haspopup="dialog"
                              aria-label={isSelf ? statusInfo.label + " · Your account" : "Change status for " + (acc.fullName || acc.email) + ": " + statusInfo.label}
                              onClick={() => setAccountDialog({ email: acc.email, mode: "status" })}
                            >
                              {statusInfo.label}
                              {!isSelf && acc.emailVerified && (
                                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                                  <path d="m3 4.5 3 3 3-3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                                </svg>
                              )}
                            </button>
                          </td>
                          <td style={{ textAlign: "right" }}>
                            <button type="button" className="wz-account-view-button" aria-haspopup="dialog"
                              aria-label={"View account details for " + (acc.fullName || acc.email)}
                              onClick={() => openAccountDetails(acc)}>
                              View
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <AdminTablePagination label="Accounts" {...accountPage} />
          </div>
      </main>

      {dialogAccount && (
        <AccountDialog
          account={dialogAccount}
          mode={activeDialog.mode}
          status={getAccountStatus(dialogAccount)}
          actingManager={hasActiveCover(dialogAccount)}
          onClose={closeAccountDialog}
          onActivate={() => handleActivateAccount(dialogAccount)}
          onDecline={() => setDeclineModal({ open: true, account: dialogAccount, reason: "" })}
          onDeactivate={() => handleDeactivateAccount(dialogAccount)}
          onManagerAccess={() => openCoverModal(dialogAccount)}
          onSaveProfile={(changes, version) => saveAccountProfile(dialogAccount, changes, version)}
          onIssueOtp={() => handleIssueOtp(dialogAccount)}
        />
      )}

      {/* Assign Acting Manager Modal Dialog */}
      {coverModal.open && (
        <div className="wz-modal-overlay">
          <div className="wz-modal-content" style={{ maxWidth: "440px", padding: "24px" }}>
            <h3 style={{ margin: "0 0 8px", fontSize: "1.1rem", fontWeight: 800, color: "var(--wz-text, #0f172a)" }}>
              {hasActiveCover(coverModal.account) ? "Edit Manager Access" : "Assign Acting Manager"}
            </h3>
            <p style={{ fontSize: "0.82rem", color: "#64748b", margin: "0 0 14px", lineHeight: 1.4 }}>
              <strong>{coverModal.account?.fullName}</strong> ({coverModal.account?.email}) will use the Manager portal
              instead of the Member portal until the date below, with only the access you choose.
            </p>
            <div className="wz-form-group">
              <label className="wz-form-label" htmlFor="cover-until">Access ends on</label>
              <input
                id="cover-until"
                type="datetime-local"
                className="wz-form-input"
                value={coverModal.until}
                onChange={(e) => setCoverModal({ ...coverModal, until: e.target.value })}
              />
            </div>

            <div className="wz-form-group" style={{ marginTop: "12px" }}>
              <span className="wz-form-label">Feature access</span>
              <div style={{ display: "flex", flexDirection: "column", gap: "6px", marginTop: "4px" }}>
                {COVER_FEATURES.map((f) => {
                  const level = coverModal.permissions[f.key] || "";
                  const levels = f.viewOnly ? [["", "None"], ["view", "View"]] : [["", "None"], ["view", "View"], ["edit", "Edit"]];
                  return (
                    <div key={f.key} role="radiogroup" aria-label={`${f.label} access`} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                      <span style={{ fontSize: "0.82rem", color: "var(--wz-text, #334155)", fontWeight: 600 }}>{f.label}</span>
                      <div style={{ display: "inline-flex", border: "1px solid #cbd5e1", borderRadius: "6px", overflow: "hidden" }}>
                        {levels.map(([value, text]) => (
                          <button
                            key={value || "none"}
                            type="button"
                            role="radio"
                            aria-checked={level === value}
                            onClick={() => setCoverLevel(f.key, value)}
                            style={{
                              padding: "4px 10px",
                              border: "none",
                              fontSize: "0.74rem",
                              fontWeight: 700,
                              cursor: "pointer",
                              background: level === value ? (value === "edit" ? "#0369a1" : value === "view" ? "#e0f2fe" : "#f1f5f9") : "#ffffff",
                              color: level === value ? (value === "edit" ? "#ffffff" : value === "view" ? "#0369a1" : "#475569") : "#94a3b8",
                            }}
                          >
                            {text}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "16px" }}>
              {hasActiveCover(coverModal.account) && (
                <button
                  type="button"
                  onClick={() => {
                    const acc = coverModal.account;
                    setCoverModal(closedCoverModal);
                    handleRevokeCover(acc);
                  }}
                  style={{ marginRight: "auto", padding: "7px 14px", background: "#ffffff", border: "1px solid #fca5a5", color: "#dc2626", borderRadius: "6px", fontSize: "0.8rem", fontWeight: 600, cursor: "pointer" }}
                >
                  Revoke Access
                </button>
              )}
              <button
                type="button"
                onClick={() => setCoverModal(closedCoverModal)}
                style={{ padding: "7px 14px", background: "#ffffff", border: "1px solid #cbd5e1", borderRadius: "6px", fontSize: "0.8rem", cursor: "pointer" }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleAssignCover}
                disabled={!coverReady}
                style={{
                  padding: "7px 16px",
                  background: coverReady ? "#0369a1" : "#94a3b8",
                  color: "#ffffff",
                  border: "none",
                  borderRadius: "6px",
                  fontSize: "0.8rem",
                  fontWeight: 700,
                  cursor: coverReady ? "pointer" : "default",
                }}
              >
                Save Access
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Decline Account Modal Dialog */}
      {declineModal.open && (
        <div className="wz-modal-overlay">
          <div className="wz-modal-content" style={{ maxWidth: "440px", padding: "24px" }}>
            <h3 style={{ margin: "0 0 8px", fontSize: "1.1rem", fontWeight: 800, color: "var(--wz-text, #0f172a)" }}>
              Decline Registration
            </h3>
            <p style={{ fontSize: "0.82rem", color: "#64748b", margin: "0 0 14px", lineHeight: 1.4 }}>
              Are you sure you want to decline registration for{" "}
              <strong>{declineModal.account?.fullName}</strong> ({declineModal.account?.email})?
            </p>

            <div className="wz-form-group">
              <label className="wz-form-label">Decline Reason (Optional)</label>
              <textarea
                className="wz-form-input"
                rows={3}
                placeholder="e.g. Incomplete cooperative credentials, duplicate registration, or unverified farm jurisdiction."
                value={declineModal.reason}
                onChange={(e) => setDeclineModal({ ...declineModal, reason: e.target.value })}
              />
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "16px" }}>
              <button
                type="button"
                onClick={() => setDeclineModal({ open: false, account: null, reason: "" })}
                style={{
                  padding: "7px 14px",
                  background: "#ffffff",
                  border: "1px solid #cbd5e1",
                  borderRadius: "6px",
                  fontSize: "0.8rem",
                  cursor: "pointer",
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDecline}
                style={{
                  padding: "7px 16px",
                  background: "#dc2626",
                  color: "#ffffff",
                  border: "none",
                  borderRadius: "6px",
                  fontSize: "0.8rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Confirm Decline
              </button>
            </div>
          </div>
        </div>
      )}

      {addModal.open && (
        <CreateAccountDialog
          form={addModal}
          onChange={(field, value) => setAddModal((previous) => ({ ...previous, [field]: value }))}
          onSubmit={handleCreateAccountSubmit}
          onClose={() => setAddModal((previous) => ({ ...previous, open: false }))}
          onGeneratePassword={() => setAddModal((previous) => ({ ...previous, password: generateRandomPassword() }))}
        />
      )}

      {/* ================= CREATED ACCOUNT RESULT & CREDENTIALS MODAL ================= */}
      {createdAccountResult && (
        <div className="wz-modal-overlay">
          <div className="wz-modal-content" style={{ maxWidth: "480px", padding: "28px", borderRadius: "16px" }}>
            <div style={{ textAlign: "center", marginBottom: "16px" }}>
              <div
                style={{
                  width: "50px",
                  height: "50px",
                  borderRadius: "50%",
                  background: "#dcfce7",
                  color: "#166534",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  marginBottom: "12px",
                }}
              >
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </div>
              <h3 style={{ margin: 0, fontSize: "1.25rem", fontWeight: 800, color: "var(--wz-text, #0f172a)" }}>
                Account Created Successfully!
              </h3>
              <p style={{ margin: "6px 0 0", fontSize: "0.82rem", color: "#64748b" }}>
                {createdAccountResult.activationEmailSent
                  ? "The activation link was sent to the account’s email. The user must confirm it before signing in."
                  : "The user can request a new activation link on the sign-in page."} Share these initial sign-in details privately.
              </p>
            </div>

            {/* Credentials Card */}
            <div
              style={{
                background: "#f8fafc",
                border: "1px solid #cbd5e1",
                borderRadius: "12px",
                padding: "16px",
                marginBottom: "18px",
              }}
            >
              <div style={{ display: "grid", gridTemplateColumns: "130px 1fr", gap: "8px", fontSize: "0.82rem" }}>
                <span style={{ color: "#64748b", fontWeight: 600 }}>Full Name:</span>
                <span style={{ fontWeight: 700, color: "#0f172a" }}>{createdAccountResult.fullName}</span>

                <span style={{ color: "#64748b", fontWeight: 600 }}>Role:</span>
                <span style={{ fontWeight: 700, color: "#166534", textTransform: "uppercase" }}>{createdAccountResult.role}</span>

                {createdAccountResult.cooperativeId && createdAccountResult.cooperativeId !== "N/A" && (
                  <>
                    <span style={{ color: "#64748b", fontWeight: 600 }}>Cooperative ID:</span>
                    <span style={{ fontWeight: 800, color: "#0f766e", fontFamily: "monospace" }}>{createdAccountResult.cooperativeId}</span>
                  </>
                )}

                <span style={{ color: "#64748b", fontWeight: 600 }}>Email Address:</span>
                <span style={{ fontWeight: 600, color: "#0f172a" }}>{createdAccountResult.email}</span>

                <span style={{ color: "#64748b", fontWeight: 600 }}>Initial Password:</span>
                <span style={{ fontWeight: 800, color: "#dc2626", fontFamily: "monospace" }}>{createdAccountResult.password}</span>

                {createdAccountResult.oneTimePin && (
                  <>
                    <span style={{ color: "#64748b", fontWeight: 600 }}>Admin Setup PIN:</span>
                    <span style={{ fontWeight: 800, color: "#7c3aed", fontFamily: "monospace" }}>{createdAccountResult.oneTimePin}</span>
                  </>
                )}
              </div>
            </div>

            <div style={{ display: "flex", gap: "10px" }}>
              <button
                type="button"
                onClick={handleCopyCredentials}
                style={{
                  flex: 1,
                  padding: "9px 14px",
                  background: copiedCredentials ? "#166534" : "#ffffff",
                  color: copiedCredentials ? "#ffffff" : "#0f172a",
                  border: "1px solid #cbd5e1",
                  borderRadius: "8px",
                  fontSize: "0.84rem",
                  fontWeight: 700,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px",
                  transition: "all 0.15s ease",
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
                <span>{copiedCredentials ? "✓ Copied to Clipboard!" : "Copy Credentials"}</span>
              </button>

              <button
                type="button"
                onClick={() => setCreatedAccountResult(null)}
                style={{
                  flex: 1,
                  padding: "9px 14px",
                  background: "#0f172a",
                  color: "#ffffff",
                  border: "none",
                  borderRadius: "8px",
                  fontSize: "0.84rem",
                  fontWeight: 700,
                  cursor: "pointer",
                }}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
