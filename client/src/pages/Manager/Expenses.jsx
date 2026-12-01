import ManagerCashFlowChart from "../../components/ManagerCashFlowChart";
import ManagerHistoryButton from "../../components/ManagerHistoryButton";
import React, { useState, useMemo, useEffect } from "react";
import { CHART_PERIODS, chartPeriod } from "../../utils/chartPeriods";
import { useAuth } from "../../context/AuthContext";
import AdminTablePagination from "../../components/AdminTablePagination";
import { ADMIN_PAGE_SIZE } from "../../utils/adminTablePagination";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../../services/api";
import { computePaymentSummary, listCashMovements, toValidDate } from "../../utils/paymentSummary";
import { EXPENSE_STORAGE_KEY, readStoredExpenses } from "../../utils/expenseStorage";
import ManagerSidebar from "../../components/ManagerSidebar";
import ManagerSearchBar from "../../components/ManagerSearchBar";
import ManagerTopbar from "../../components/ManagerTopbar";
import "../../styles/admin-kimpc.css";


// Stable palette for expense categories (unknown categories fall back to neutral shades)
const CATEGORY_COLORS = {
  "Machinery Maintenance": "#ff3b5c",
  "Vehicle Maintenance": "#f97316",
  "Staff Salaries": "#182538",
  "Fuel": "#38bdf8",
  "Insurance": "#93c5fd",
  "Office Supplies": "#94a3b8",
  "Marketing": "#cbd5e1",
};
const FALLBACK_CATEGORY_COLORS = ["#64748b", "#a855f7", "#14b8a6", "#eab308", "#475569"];

const DONUT_RADIUS = 38;
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS;

function expenseReference({ id }) {
  const uuid = /^EXP-([a-f0-9]{8})-([a-f0-9]{4})-[a-f0-9-]{23}$/i.exec(id);
  return uuid ? `EXP-${(uuid[1] + uuid[2]).toUpperCase()}` : id;
}

export default function Expenses() {
  const { user } = useAuth();
  const navigate = useNavigate();

  // Navigation sub-menu toggle
  const [financialsOpen, setFinancialsOpen] = useState(true);

  // Expenses are loaded from the shared ledger.
  const [historyOpen, setHistoryOpen] = useState(false);
  const [voidError, setVoidError] = useState("");
  const [transactions, setTransactions] = useState([]);
  const [legacyExpenses, setLegacyExpenses] = useState(() => readStoredExpenses({ includeVoided: true }) ?? []);
  const [importing, setImporting] = useState(false);
  const loadExpenses = async () => {
    const result = await api("/manager/expenses?details=true", { storeCache: false });
    if (!result.ok || result.isOffline || !Array.isArray(result.data)) throw new Error("Could not load expenses.");
    setTransactions(result.data);
  };
  useEffect(() => {
    loadExpenses().catch(() => setVoidError("Could not load expenses."));
  }, []);
  const importExpenses = async () => {
    setImporting(true);
    setVoidError("");
    try {
      for (const expense of legacyExpenses) {
        const result = await api(`/manager/expenses/${encodeURIComponent(expense.id)}`, {
          method: "PUT", body: { ...expense, amount: Number(expense.amount), importing: true },
        });
        if (!result.ok || result.isOffline) throw new Error(result.data?.error || "Could not import an expense.");
      }
      await loadExpenses();
      localStorage.removeItem(EXPENSE_STORAGE_KEY);
      setLegacyExpenses([]);
    } catch (error) {
      setVoidError(error.message || "Could not import expenses. The browser copy is still available.");
    } finally {
      setImporting(false);
    }
  };
  const [expenseCategories, setExpenseCategories] = useState([]);
  const [categoryError, setCategoryError] = useState("");
  const [expenseError, setExpenseError] = useState("");
  const [expenseSaving, setExpenseSaving] = useState(false);
  const [expenseImage, setExpenseImage] = useState(null);
  const [expenseImagePreview, setExpenseImagePreview] = useState("");
  const [savedReceiptUrl, setSavedReceiptUrl] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState(null);
  useEffect(() => {
    setSavedReceiptUrl("");
    if (!isModalOpen || !editingExpense?.image) return;
    let active = true;
    api(`/manager/expenses/${encodeURIComponent(editingExpense.id)}/receipt`, { storeCache: false })
      .then(({ ok, data }) => {
        if (active && ok) setSavedReceiptUrl(data.url);
        if (active && !ok) setExpenseError("Could not load the saved receipt.");
      });
    return () => { active = false; };
  }, [isModalOpen, editingExpense]);

  useEffect(() => {
    if (!expenseImage) return;
    const preview = URL.createObjectURL(expenseImage);
    setExpenseImagePreview(preview);
    return () => URL.revokeObjectURL(preview);
  }, [expenseImage]);
  const [expenseDrivers, setExpenseDrivers] = useState([]);
  const [driverLoadMessage, setDriverLoadMessage] = useState("");
  const [reportUnits, setReportUnits] = useState([]);
  useEffect(() => {
    let active = true;
    api("/machinery-units").then(({ ok, data }) => {
      if (active && ok && Array.isArray(data?.data)) setReportUnits(data.data);
    });
    return () => { active = false; };
  }, []);

  // Live booking payment data (same canonical definitions as Financials > Payments)
  const [liveApplications, setLiveApplications] = useState([]);
  const [loadingIncome, setLoadingIncome] = useState(true);

  useEffect(() => {
    let isMounted = true;
    const fetchFinancials = async () => {
      try {
        const appsRes = await api("/applications").catch(() => ({ ok: false }));
        const apps = Array.isArray(appsRes?.data)
          ? appsRes.data
          : Array.isArray(appsRes?.data?.data)
          ? appsRes.data.data
          : [];
        if (isMounted && appsRes?.ok) setLiveApplications(apps);
      } catch (err) {
        console.error("Error loading income metrics:", err);
      } finally {
        if (isMounted) setLoadingIncome(false);
      }
    };

    fetchFinancials();
    return () => {
      isMounted = false;
    };
  }, []);

  const liveIncome = useMemo(
    () =>
      Math.round(
        liveApplications.reduce((sum, app) => sum + computePaymentSummary(app).netCollected, 0) * 100
      ) / 100,
    [liveApplications]
  );

  const totalExpenseSum = useMemo(() => {
    return transactions.reduce((sum, t) => sum + (t.voidedAt ? 0 : Number(t.amount) || 0), 0);
  }, [transactions]);

  // Real values only - no demo fallbacks. Balance may legitimately be negative.
  const displayIncome = liveIncome;
  const displayExpense = totalExpenseSum;
  const displayBalance = Math.round((displayIncome - displayExpense) * 100) / 100;

  const [selectedIds, setSelectedIds] = useState([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [dateRangeFilter, setDateRangeFilter] = useState("year");
  const [sortBy, setSortBy] = useState("date_desc");
  const adminPagination = user?.role === "admin";
  const [preferredPageSize, setPageSize] = useState(() => {
    const saved = localStorage.getItem("kimpc_manager_pageSize");
    return saved ? Number(saved) : 8;
  });
  const pageSize = adminPagination ? ADMIN_PAGE_SIZE : preferredPageSize;
  const [requestedPage, setCurrentPage] = useState(1);

  // Cashflow chart: selected year & hovered month (defaults to current month)

  // Add / Edit Modal
  const [formData, setFormData] = useState({
    title: "",
    category: "",
    amount: 100,
    date: new Date().toISOString().slice(0, 10),
  });

  const handleLogout = () => {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    navigate("/login");
  };

  // Filtered transactions
  const filteredTransactions = useMemo(() => {
    const period = chartPeriod(dateRangeFilter);
    let result = transactions.filter((t) => {
      if (Boolean(t.voidedAt) !== historyOpen) return false;
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        t.title.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q) || expenseReference(t).toLowerCase().includes(q);


      const matchesPeriod = period.indexOf(toValidDate(t.date)) >= 0;

      return matchesSearch && (historyOpen || matchesPeriod);
    });

    result.sort((a, b) => {
      if (sortBy === "date_asc") return (a.date || "").localeCompare(b.date || "");
      if (sortBy === "date_desc") return (b.date || "").localeCompare(a.date || "");
      if (sortBy === "amount_desc") return (b.amount || 0) - (a.amount || 0);
      if (sortBy === "amount_asc") return (a.amount || 0) - (b.amount || 0);
      if (sortBy === "title_asc") return (a.title || "").localeCompare(b.title || "");
      return 0;
    });

    return result;
  }, [transactions, searchQuery, dateRangeFilter, sortBy, historyOpen]);

  const currentPage = adminPagination ? Math.min(requestedPage, Math.max(1, Math.ceil(filteredTransactions.length / pageSize))) : requestedPage;
  const totalPages = Math.ceil(filteredTransactions.length / pageSize) || 1;
  const paginatedTransactions = useMemo(() => {
    return filteredTransactions.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  }, [filteredTransactions, currentPage, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, dateRangeFilter, sortBy]);

  // Select all checkbox
  const handleSelectAll = (e) => {
    if (e.target.checked) {
      setSelectedIds(filteredTransactions.map((t) => t.id));
    } else {
      setSelectedIds([]);
    }
  };

  const handleSelectOne = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const loadExpenseCategories = async () => {
    setExpenseCategories([]);
    setCategoryError("");
    try {
      const { ok, data, isOffline } = await api("/manager/financials/expense-categories", { skipCache: true });
      if (ok && !isOffline && Array.isArray(data)) {
        setExpenseCategories(data);
        if (data.length === 0) setCategoryError("No expense categories are enabled in Payment Settings.");
        return;
      }
    } catch {
      // Keep existing records editable when the settings request fails.
    }
    setCategoryError("Could not load expense categories. Reopen the form to retry.");
  };

  // Modal actions
  const openCreateModal = () => {
    setExpenseDrivers([]);
    setDriverLoadMessage("");
    setExpenseImage(null);
    setExpenseError("");
    loadExpenseCategories();
    setEditingExpense(null);
    setFormData({
      id: "EXP-" + crypto.randomUUID(),
      title: "",
      category: "",
      amount: 150,
      date: new Date().toISOString().slice(0, 10),
    });
    setIsModalOpen(true);
  };

  const openEditModal = (item) => {
    setExpenseDrivers([]);
    setDriverLoadMessage("");
    setExpenseImage(null);
    setExpenseError("");
    loadExpenseCategories();
    setEditingExpense(item);
    setFormData({
      title: item.title,
      category: item.category,
      amount: item.amount,
      date: item.date,
      unitId: item.unitId || "",
      driver: item.driver || "",
      driverId: item.driverId || "",
    });
    setIsModalOpen(true);
  };

  const handleVoid = async (item) => {
    const reason = window.prompt("Why are you voiding this expense?")?.trim();
    if (!reason) return;
    setVoidError("");
    try {
      const result = await api(`/manager/expenses/${encodeURIComponent(item.id)}/voids`, {
        method: "POST", body: { reason },
      });
      if (!result.ok || result.isOffline) throw new Error(result.data?.error || "Could not void the expense.");
      setTransactions((current) => current.map((entry) => entry.id === item.id ? result.data : entry));
      setSelectedIds((previous) => previous.filter((id) => id !== item.id));
    } catch (error) {
      setVoidError(error.message || "Could not void the expense.");
    }
  };

  const isDriverPay = formData.category.toLowerCase() === "driver pay";
  useEffect(() => {
    if (!isModalOpen || !isDriverPay) return;
    let active = true;
    api("/drivers", { skipCache: true }).then(({ ok, data, isOffline }) => {
      if (!active) return;
      const list = Array.isArray(data) ? data : data?.data;
      if (ok && !isOffline && Array.isArray(list)) {
        setExpenseDrivers(list.filter((driver) => (driver._id || driver.id) && driver.name));
        setDriverLoadMessage(list.length ? "" : "No drivers are available.");
      } else {
        setExpenseDrivers([]);
        setDriverLoadMessage("Could not load drivers.");
      }
    }).catch(() => {
      if (active) {
        setExpenseDrivers([]);
        setDriverLoadMessage("Could not load drivers.");
      }
    });
    return () => { active = false; };
  }, [isModalOpen, isDriverPay]);

  const handleSaveModal = async (event) => {
    event.preventDefault();
    if (expenseSaving) return;
    if (!formData.category || (!expenseCategories.includes(formData.category) && formData.category !== editingExpense?.category)) {
      setExpenseError("Select an enabled category.");
      return;
    }
    const driver = expenseDrivers.find((item) => (item._id || item.id) === formData.driverId);
    const keepExistingDriver = editingExpense?.category?.toLowerCase() === "driver pay" &&
      editingExpense.driver && (editingExpense.driverId || "") === (formData.driverId || "");
    if (isDriverPay && !driver && !keepExistingDriver) {
      setExpenseError("Select a driver from the directory.");
      return;
    }
    setExpenseError("");
    setExpenseSaving(true);
    try {
      let image = "";
      if (expenseImage) {
        image = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(expenseImage);
        });
      }
      const expense = {
        ...editingExpense,
        id: editingExpense?.id || formData.id,
        title: formData.title,
        category: formData.category,
        categoryColor: CATEGORY_COLORS[formData.category] || "#64748b",
        amount: Number(formData.amount) || 0,
        date: formData.date,
        unitId: formData.unitId || "",
        driver: isDriverPay ? (driver?.name || editingExpense?.driver || "") : "",
        driverId: isDriverPay ? (driver?._id || driver?.id || editingExpense?.driverId || "") : "",
        image,
      };
      const result = await api(`/manager/expenses/${encodeURIComponent(expense.id)}`, {
        method: "PUT", body: { ...expense, revision: editingExpense?.updatedAt },
      });
      if (!result.ok || result.isOffline) throw new Error(result.data?.error || "Could not save the expense.");
      setTransactions((current) => editingExpense
        ? current.map((item) => item.id === expense.id ? result.data : item)
        : [result.data, ...current]);
      setIsModalOpen(false);
    } catch (error) {
      setExpenseError(error.message || "Could not save the expense.");
    } finally {
      setExpenseSaving(false);
    }
  };

  // Expense breakdown donut: computed from the records matching the active filters/period
  const expenseBreakdown = useMemo(() => {
    const totals = new Map();
    filteredTransactions.forEach((t) => {
      if (t.voidedAt) return;
      const category = String(t.category || "Uncategorized").trim() || "Uncategorized";
      totals.set(category, (totals.get(category) || 0) + (Number(t.amount) || 0));
    });
    const total = Math.round([...totals.values()].reduce((sum, v) => sum + v, 0) * 100) / 100;
    let fallbackIdx = 0;
    let offset = 0;
    const segments = [...totals.entries()]
      .filter(([, amount]) => amount > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([category, amount]) => {
        const color =
          CATEGORY_COLORS[category] || FALLBACK_CATEGORY_COLORS[fallbackIdx++ % FALLBACK_CATEGORY_COLORS.length];
        const fraction = total > 0 ? amount / total : 0;
        const length = fraction * DONUT_CIRCUMFERENCE;
        const seg = {
          category,
          amount: Math.round(amount * 100) / 100,
          color,
          pct: Math.round(fraction * 1000) / 10,
          dashArray: `${length} ${DONUT_CIRCUMFERENCE - length}`,
          dashOffset: -offset,
        };
        offset += length;
        return seg;
      });
    return { total, segments };
  }, [filteredTransactions]);

  return (
    <div className="wz-dashboard-container">
      {/* ================= LEFT SIDEBAR ================= */}
      <ManagerSidebar />

      {/* ================= MAIN CONTENT ================= */}
      <main className="wz-content-wrapper">
        {/* Top bar header */}
        <ManagerTopbar title="Expenses" />

        {/* ================= EXPENSES BODY ================= */}
        <div className="wz-expenses-page-wrapper">
          {/* Top 2-Column Split: KPIs & Cashflow Chart (Left) + Expense Breakdown Donut (Right) */}
          <section className="wz-expenses-top-grid">
            {/* Left Column */}
            <div className="wz-expenses-left-col">
              {/* Row of 3 KPI Cards */}
              <div className="wz-expenses-kpi-row">
                {/* Card 1: Balance */}
                <div className="wz-booking-kpi-card">
                  <div className="wz-kpi-left">
                    <div className="wz-kpi-circle-icon">
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="2" y="5" width="20" height="14" rx="2" />
                        <line x1="2" y1="10" x2="22" y2="10" />
                      </svg>
                    </div>
                    <div className="wz-kpi-meta">
                      <span className="wz-kpi-label">Balance</span>
                      <span className="wz-kpi-value">
                        {displayBalance < 0 ? "-" : ""}₱{Math.abs(displayBalance).toLocaleString()}
                      </span>
                    </div>
                  </div>
                  <div className="wz-kpi-right">
                    <span className="wz-kpi-subtext">Income − expenses</span>
                  </div>
                </div>

                {/* Card 2: Income */}
                <div className="wz-booking-kpi-card">
                  <div className="wz-kpi-left">
                    <div className="wz-kpi-circle-icon">
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="23 6 13.5 15.5 8.5 10.5 1 18" />
                        <polyline points="17 6 23 6 23 12" />
                      </svg>
                    </div>
                    <div className="wz-kpi-meta">
                      <span className="wz-kpi-label">Income</span>
                      <span className="wz-kpi-value">₱{displayIncome.toLocaleString()}</span>
                    </div>
                  </div>
                  <div className="wz-kpi-right">
                    <span className="wz-kpi-subtext">Net collected payments</span>
                  </div>
                </div>

                {/* Card 3: Expenses */}
                <div className="wz-booking-kpi-card">
                  <div className="wz-kpi-left">
                    <div className="wz-kpi-circle-icon">
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <polyline points="23 18 13.5 8.5 8.5 13.5 1 6" />
                        <polyline points="17 18 23 18 23 12" />
                      </svg>
                    </div>
                    <div className="wz-kpi-meta">
                      <span className="wz-kpi-label">Expenses</span>
                      <span className="wz-kpi-value">₱{displayExpense.toLocaleString()}</span>
                    </div>
                  </div>
                  <div className="wz-kpi-right">
                    <span className="wz-kpi-subtext">
                      {transactions.length} record{transactions.length === 1 ? "" : "s"}
                    </span>
                  </div>
                </div>
              </div>

              {/* Cashflow Chart Card */}
              <div className="wz-manager-expenses-chart wz-manager-board">
                <ManagerCashFlowChart liveApps={liveApplications} expenses={transactions} loadingStats={loadingIncome} />
              </div>
            </div>

            {/* Right Column: Expense Breakdown Card */}
            <div className="wz-expense-breakdown-card">
              <div className="wz-breakdown-header">
                <span style={{ fontSize: "0.95rem", fontWeight: "800", color: "#0f172a" }}>
                  Expense Breakdown
                </span>
                <button style={{ background: "transparent", border: "none", color: "#94a3b8", cursor: "pointer", fontSize: "1rem" }}>
                  •••
                </button>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                {/* Period shares the table's Date Range filter so donut & list always agree */}
                <select
                  value={dateRangeFilter}
                  onChange={(e) => setDateRangeFilter(e.target.value)}
                  aria-label="Expense breakdown period"
                  style={{
                    background: "#f8fafc",
                    border: "1px solid #e2e8f0",
                    borderRadius: "8px",
                    padding: "4px 10px",
                    fontSize: "0.76rem",
                    fontWeight: "600",
                    color: "#475569",
                    outline: "none",
                    cursor: "pointer",
                  }}
                >
                  {CHART_PERIODS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>

              {/* SVG Donut Chart (computed from real expense records) */}
              <div className="wz-donut-container">
                <svg viewBox="0 0 100 100" style={{ width: "100%", height: "100%", transform: "rotate(-90deg)" }}>
                  <circle cx="50" cy="50" r={DONUT_RADIUS} fill="none" stroke="#e2e8f0" strokeWidth="15" />
                  {expenseBreakdown.segments.map((seg) => (
                    <circle
                      key={seg.category}
                      cx="50"
                      cy="50"
                      r={DONUT_RADIUS}
                      fill="none"
                      stroke={seg.color}
                      strokeWidth="15"
                      strokeDasharray={seg.dashArray}
                      strokeDashoffset={seg.dashOffset}
                    >
                      <title>{`${seg.category}: ₱${seg.amount.toLocaleString()} (${seg.pct}%)`}</title>
                    </circle>
                  ))}
                </svg>

                <div className="wz-donut-center-text">
                  <div className="wz-donut-center-sub">Total Expenses</div>
                  <div className="wz-donut-center-amount">₱{expenseBreakdown.total.toLocaleString()}</div>
                </div>
              </div>

              {/* Category Breakdown List */}
              <div className="wz-breakdown-list">
                {expenseBreakdown.segments.length === 0 ? (
                  <div style={{ textAlign: "center", color: "#94a3b8", fontSize: "0.82rem", padding: "12px 0" }}>
                    No expense records for the selected filters.
                  </div>
                ) : (
                  expenseBreakdown.segments.map((seg) => (
                    <div className="wz-breakdown-row" key={seg.category}>
                      <div className="wz-breakdown-row-left">
                        <span
                          className="wz-breakdown-pct-pill"
                          style={{
                            background: seg.color,
                            color: ["#cbd5e1", "#93c5fd"].includes(seg.color) ? "#334155" : undefined,
                          }}
                        >
                          {seg.pct}%
                        </span>
                        <span>{seg.category}</span>
                      </div>
                      <span className="wz-breakdown-amount">₱{seg.amount.toLocaleString()}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </section>

          {/* Bottom Full-Width Section: Recent Transactions Card */}
          {voidError && <p role="alert">{voidError}</p>}
          {legacyExpenses.length > 0 && (
            <button type="button" disabled={importing} onClick={importExpenses}>
              {importing ? "Importing…" : `Import ${legacyExpenses.length} expenses from this browser`}
            </button>
          )}
          <section className="wz-recent-transactions-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px", flexWrap: "wrap", gap: "10px" }}>
              <span style={{ fontSize: "1.05rem", fontWeight: "800", color: "#0f172a" }}>
                Recent Transactions
              </span>
            </div>

            {/* Consistent Toolbar: Search Bar on LEFT, followed by Filters and Sort, Actions on RIGHT */}
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "10px", flexWrap: "wrap", marginBottom: "16px" }}>
              <div style={{ display: "flex", alignItems: "center", gap: "10px", flexWrap: "wrap", flex: 1 }}>
                <ManagerSearchBar
                  searchQuery={searchQuery}
                  onSearchChange={setSearchQuery}
                  placeholder="Search invoice, title, ID..."
                  filters={[
                    {
                      id: "dateRange",
                      label: "Date Range",
                      value: dateRangeFilter,
                      defaultValue: "year",
                      onChange: setDateRangeFilter,
                      options: CHART_PERIODS,
                    },
                  ]}
                  sort={{
                    value: sortBy,
                    defaultValue: "date_desc",
                    onChange: setSortBy,
                    options: [
                      { value: "date_desc", label: "Date (Newest)" },
                      { value: "date_asc", label: "Date (Oldest)" },
                      { value: "amount_desc", label: "Amount (High to Low)" },
                      { value: "amount_asc", label: "Amount (Low to High)" },
                      { value: "title_asc", label: "Title (A-Z)" },
                    ],
                  }}
                />
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                <ManagerHistoryButton subject="Expenses" active={historyOpen} onClick={() => { setHistoryOpen(!historyOpen); setCurrentPage(1); setSelectedIds([]); setVoidError(""); }} />
                <button
                  onClick={openCreateModal}
                  className="wz-expense-create-button"
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    color: "#ffffff",
                    border: "none",
                    borderRadius: "8px",
                    padding: "9px 16px",
                    fontSize: "0.82rem",
                    fontWeight: "700",
                    cursor: "pointer",
                  }}
                >
                  + Add Expense
                </button>
              </div>
            </div>

            {/* Transactions Table */}
            <div style={{ overflowX: "auto" }}>
              <table className="wz-fin-table">
                <thead>
                  <tr>
                    <th style={{ width: "40px", textAlign: "center" }}>
                      <input
                        type="checkbox"
                        checked={
                          filteredTransactions.length > 0 &&
                          selectedIds.length === filteredTransactions.length
                        }
                        onChange={handleSelectAll}
                        style={{ cursor: "pointer" }}
                      />
                    </th>
                    <th>Expense ID</th>
                    <th>Expenses ↕</th>
                    <th>Category ↕</th>
                    <th>Amount ↕</th>
                    <th>Date ↕</th>
                    <th>Status</th>
                    <th style={{ textAlign: "center" }}>Action ↕</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTransactions.length === 0 ? (
                    <tr>
                      <td colSpan="8" style={{ textAlign: "center", padding: "40px", color: "#94a3b8" }}>
                        No transactions found matching your search.
                      </td>
                    </tr>
                  ) : (
                    paginatedTransactions.map((item) => {
                      const isChecked = selectedIds.includes(item.id);
                      return (
                        <tr
                          key={item.id}
                          style={{
                            backgroundColor: isChecked ? "#f0f9ff" : undefined,
                          }}
                        >
                          <td style={{ textAlign: "center" }}>
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => handleSelectOne(item.id)}
                              style={{ cursor: "pointer" }}
                            />
                          </td>
                          <td><code title={item.id}>{expenseReference(item)}</code></td>
                          <td style={{ fontWeight: "700", color: "#0f172a" }}>
                            {item.title}
                          </td>
                          <td>
                            <span className="wz-category-tag">
                              <span
                                className="wz-cat-dot"
                                style={{ backgroundColor: item.categoryColor || "#ff3b5c" }}
                              />
                              <span style={{ color: "#334155" }}>{item.category}</span>
                            </span>
                          </td>
                          <td style={{ fontWeight: "800", color: "#0f172a" }}>
                            ₱{item.amount.toLocaleString()}
                          </td>
                          <td style={{ color: "#64748b" }}>{item.date}</td>
                          <td>
                            <span className={item.voidedAt ? "wz-badge-trans-pending" : "wz-badge-trans-completed"}>
                              {item.voidedAt ? "Voided" : "Recorded"}
                            </span>
                          </td>
                          <td style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                            {item.voidedAt ? (
                              <div style={{ whiteSpace: "normal", overflowWrap: "anywhere" }}>
                                <div>{item.voidReason}</div>
                                <small>{new Date(item.voidedAt).toLocaleString()}</small>
                              </div>
                            ) : (
                              <>
                                <button type="button" className="wz-fin-action-btn" onClick={() => openEditModal(item)}>Edit</button>
                                <button type="button" className="wz-fin-action-btn delete" onClick={() => handleVoid(item)}>Void</button>
                              </>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            {adminPagination ? (
              <AdminTablePagination label="Expenses" page={currentPage} total={filteredTransactions.length} onPageChange={setCurrentPage} />
            ) : (
              <div className="wz-table-footer" style={{ padding: "14px 20px", borderTop: "1px solid var(--wz-border)", background: "#ffffff" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.85rem", color: "#64748b" }}>
                  <span>Results per page:</span>
                  <select
                    className="wz-dropdown-select"
                    value={pageSize}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setPageSize(val);
                      setCurrentPage(1);
                      localStorage.setItem("kimpc_manager_pageSize", String(val));
                    }}
                  >
                    <option value="8">8</option>
                    <option value="16">16</option>
                    <option value="24">24</option>
                    <option value="50">50</option>
                  </select>
                  <span style={{ marginLeft: "12px" }}>
                    Showing {filteredTransactions.length === 0 ? 0 : (currentPage - 1) * pageSize + 1}–
                    {Math.min(currentPage * pageSize, filteredTransactions.length)} of {filteredTransactions.length} expenses
                  </span>
                </div>

                <div className="wz-pagination-btns">
                  <button
                    className="wz-page-btn"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    title="Previous Page"
                  >
                    &lt;
                  </button>

                  {Array.from({ length: totalPages }, (_, i) => i + 1).map((p) => (
                    <button
                      key={p}
                      className={`wz-page-btn ${p === currentPage ? "active" : ""}`}
                      onClick={() => setCurrentPage(p)}
                    >
                      {p}
                    </button>
                  ))}

                  <button
                    className="wz-page-btn"
                    disabled={currentPage >= totalPages}
onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    title="Next Page"
                  >
                    &gt;
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>
      </main>

      {/* ================= MODAL: ADD / EDIT EXPENSE ================= */}
      {isModalOpen && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            backgroundColor: "rgba(15, 23, 42, 0.4)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 1000,
            padding: "20px",
          }}
        >
          <div
            style={{
              background: "#ffffff",
              borderRadius: "16px",
              width: "100%",
              maxWidth: "500px",
              boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.1)",
              overflow: "hidden",
            }}
          >
            <div
              style={{
                padding: "20px 24px",
                borderBottom: "1px solid #f1f5f9",
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <h3 style={{ margin: 0, fontSize: "1.1rem", fontWeight: "800", color: "#0f172a" }}>
                {editingExpense ? "Edit Expense Entry" : "Add New Expense"}
              </h3>
              <button
                onClick={() => setIsModalOpen(false)}
                style={{
                  background: "transparent",
                  border: "none",
                  fontSize: "1.2rem",
                  cursor: "pointer",
                  color: "#94a3b8",
                }}
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveModal} style={{ padding: "24px", display: "flex", flexDirection: "column", gap: "16px" }}>
              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: "700", color: "#475569", marginBottom: "6px" }}>
                  Expense Description *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Engine Oil Replacement"
                  value={formData.title}
                  onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                  style={{
                    width: "100%",
                    padding: "9px 12px",
                    borderRadius: "8px",
                    border: "1px solid #cbd5e1",
                    fontSize: "0.85rem",
                    outline: "none",
                  }}
                />
              </div>

              <div>
                <label style={{ display: "block", fontSize: "0.8rem", fontWeight: "700", color: "#475569", marginBottom: "6px" }}>
                  Category *
                </label>
                <select
                  required
                  value={formData.category}
                  onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                  style={{
                    width: "100%",
                    padding: "9px 12px",
                    borderRadius: "8px",
                    border: "1px solid #cbd5e1",
                    fontSize: "0.85rem",
                    outline: "none",
                  }}
                >
                  <option value="">Select category</option>
                  {editingExpense && !expenseCategories.includes(editingExpense.category) && (
                    <option value={editingExpense.category}>{editingExpense.category} (existing)</option>
                  )}
                  {expenseCategories.map((name) => <option key={name}>{name}</option>)}
                </select>
              </div>

              {categoryError && <p role="alert">{categoryError}</p>}
              {expenseError && <p role="alert">{expenseError}</p>}
              <div className="wz-form-group wz-expense-attachment">
                <label className="wz-form-label" htmlFor="expense-image">Receipt or expense photo <small>(optional)</small></label>
                <div className="wz-expense-upload">
                  {expenseImage || (editingExpense?.image && savedReceiptUrl) ? (
                    <img className="wz-expense-upload-preview" src={expenseImage ? expenseImagePreview || undefined : savedReceiptUrl}
                      alt="Expense attachment preview" />
                  ) : (
                    <span className="wz-expense-upload-icon" aria-hidden="true">
                      <svg width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 16V4m-4 4 4-4 4 4M4 16v4h16v-4" />
                      </svg>
                    </span>
                  )}
                  <div className="wz-expense-upload-copy">
                    {expenseImage && <strong>{expenseImage.name}</strong>}
                    <small id="expense-image-guide">JPG, PNG, or WebP · Up to 1 MB</small>
                    <div className="wz-expense-upload-actions">
                      <label className="wz-expense-upload-trigger">
                        <input id="expense-image" type="file" accept="image/jpeg,image/png,image/webp"
                          aria-describedby="expense-image-guide" disabled={expenseSaving}
                          onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = "";
                            if (!file) return;
                            setExpenseError("");
                            if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 1024 * 1024) {
                              setExpenseError("Choose a JPG, PNG, or WebP image up to 1 MB.");
                              return;
                            }
                            setExpenseImage(file);
                          }}
                        />
                        <span>{expenseImage || editingExpense?.image ? "Replace image" : "Choose image"}</span>
                      </label>
                      {expenseImage && <button type="button" disabled={expenseSaving}
                        onClick={() => { setExpenseImage(null); setExpenseError(""); }}>
                        {editingExpense?.image ? "Undo replacement" : "Remove"}
                      </button>}
                    </div>
                  </div>
                </div>
              </div>

              <div className="wz-form-group">
                <label className="wz-form-label" htmlFor="expense-unit">Machinery (optional)</label>
                <select id="expense-unit" className="wz-form-input" value={formData.unitId || ""} onChange={(e) => setFormData({ ...formData, unitId: e.target.value })}>
                  <option value="">Unassigned</option>
                  {formData.unitId && !reportUnits.some(({ unitId }) => unitId === formData.unitId) && <option value={formData.unitId}>{formData.unitId}</option>}
                  {reportUnits.map(({ unitId, name }) => <option key={unitId} value={unitId}>{unitId} · {name}</option>)}
                </select>
              </div>
              {isDriverPay && <div className="wz-form-group">
                <label className="wz-form-label" htmlFor="expense-driver">Driver</label>
                <select id="expense-driver" className="wz-form-input" required
                  value={formData.driverId || (formData.driver ? "existing" : "")}
                  onChange={(event) => setFormData({ ...formData, driverId: event.target.value === "existing" ? "" : event.target.value,
                    driver: event.target.value === "existing" ? editingExpense?.driver || "" : "" })}>
                  <option value="" disabled>Select driver</option>
                  {formData.driver && !expenseDrivers.some((driver) => (driver._id || driver.id) === formData.driverId) &&
                    <option value={formData.driverId || "existing"}>{formData.driver} (existing)</option>}
                  {expenseDrivers.map((driver) => (
                    <option key={driver._id || driver.id} value={driver._id || driver.id}>
                      {driver.name}
                    </option>
                  ))}
                </select>
                {driverLoadMessage && <p role="status">{driverLoadMessage}</p>}
              </div>}

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: "700", color: "#475569", marginBottom: "6px" }}>
                    Total amount (₱) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={formData.amount}
                    onChange={(e) => setFormData({ ...formData, amount: e.target.value })}
                    style={{
                      width: "100%",
                      padding: "9px 12px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      fontSize: "0.85rem",
                      outline: "none",
                    }}
                  />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: "700", color: "#475569", marginBottom: "6px" }}>
                    Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={formData.date}
                    onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                    style={{
                      width: "100%",
                      padding: "9px 12px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      fontSize: "0.85rem",
                      outline: "none",
                    }}
                  />
                </div>

              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "10px" }}>
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  style={{
                    padding: "9px 16px",
                    borderRadius: "8px",
                    border: "1px solid #e2e8f0",
                    background: "transparent",
                    color: "#64748b",
                    fontWeight: "600",
                    fontSize: "0.85rem",
                    cursor: "pointer",
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={expenseSaving}
                  style={{
                    padding: "9px 18px",
                    borderRadius: "8px",
                    border: "none",
                    background: "var(--wz-primary-red)",
                    color: "#ffffff",
                    fontWeight: "700",
                    fontSize: "0.85rem",
                    cursor: "pointer",
                  }}
                >
                  {expenseSaving ? "Saving…" : editingExpense ? "Save Changes" : "Add Expense"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

