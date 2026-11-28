import React, { useState, useMemo, useEffect } from "react";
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

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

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

function monthKeyOf(value) {
  const d = toValidDate(value);
  return d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}` : "";
}

function niceChartMax(value) {
  if (!Number.isFinite(value) || value <= 0) return 1000;
  const magnitude = Math.pow(10, Math.floor(Math.log10(value)));
  const steps = [1, 2, 2.5, 5, 10];
  for (const step of steps) {
    if (value <= step * magnitude) return step * magnitude;
  }
  return 10 * magnitude;
}

function formatPesoShort(val) {
  if (val >= 1000000) return `₱${Math.round((val / 1000000) * 10) / 10}M`;
  if (val >= 1000) return `₱${Math.round((val / 1000) * 10) / 10}K`;
  return `₱${Math.round(val)}`;
}

export default function Expenses() {
  const { user } = useAuth();
  const navigate = useNavigate();

  // Navigation sub-menu toggle
  const [financialsOpen, setFinancialsOpen] = useState(true);

  // Transactions state with localStorage persistence
  const [transactions, setTransactions] = useState(() => readStoredExpenses() ?? []);
  const [reportUnits, setReportUnits] = useState([]);
  useEffect(() => {
    let active = true;
    api("/machinery-units").then(({ ok, data }) => {
      if (active && ok && Array.isArray(data?.data)) setReportUnits(data.data);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(transactions));
    } catch (e) {}
  }, [transactions]);

  // Live booking payment data (same canonical definitions as Financials > Payments)
  const [liveApplications, setLiveApplications] = useState([]);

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
    return transactions.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  }, [transactions]);

  // Real values only - no demo fallbacks. Balance may legitimately be negative.
  const displayIncome = liveIncome;
  const displayExpense = totalExpenseSum;
  const displayBalance = Math.round((displayIncome - displayExpense) * 100) / 100;

  const [selectedIds, setSelectedIds] = useState([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [dateRangeFilter, setDateRangeFilter] = useState("All Time");
  const [sortBy, setSortBy] = useState("date_desc");
  const adminPagination = user?.role === "admin";
  const [preferredPageSize, setPageSize] = useState(() => {
    const saved = localStorage.getItem("kimpc_manager_pageSize");
    return saved ? Number(saved) : 8;
  });
  const pageSize = adminPagination ? ADMIN_PAGE_SIZE : preferredPageSize;
  const [requestedPage, setCurrentPage] = useState(1);

  // Cashflow chart: selected year & hovered month (defaults to current month)
  const [cashflowYearMode, setCashflowYearMode] = useState("This Year");
  const [hoveredMonthIndex, setHoveredMonthIndex] = useState(() => new Date().getMonth());

  // Add / Edit Modal
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState(null);
  const [formData, setFormData] = useState({
    title: "",
    category: "Machinery Maintenance",
    quantity: 1,
    amount: 100,
    date: new Date().toISOString().slice(0, 10),
    status: "Completed",
  });

  const handleLogout = () => {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    navigate("/login");
  };

  // Filtered transactions
  const filteredTransactions = useMemo(() => {
    let result = transactions.filter((t) => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        t.title.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.id.toLowerCase().includes(q);

      const matchesStatus =
        statusFilter === "All" || t.status.toLowerCase() === statusFilter.toLowerCase();

      let matchesPeriod = true;
      if (dateRangeFilter === "This Month" || dateRangeFilter === "Last Month") {
        const now = new Date();
        const ref =
          dateRangeFilter === "This Month" ? now : new Date(now.getFullYear(), now.getMonth() - 1, 1);
        const wantKey = `${ref.getFullYear()}-${String(ref.getMonth() + 1).padStart(2, "0")}`;
        matchesPeriod = monthKeyOf(t.date) === wantKey;
      } else if (dateRangeFilter === "This Year") {
        const d = toValidDate(t.date);
        matchesPeriod = Boolean(d) && d.getFullYear() === new Date().getFullYear();
      }

      return matchesSearch && matchesStatus && matchesPeriod;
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
  }, [transactions, searchQuery, statusFilter, dateRangeFilter, sortBy]);

  const currentPage = adminPagination ? Math.min(requestedPage, Math.max(1, Math.ceil(filteredTransactions.length / pageSize))) : requestedPage;
  const totalPages = Math.ceil(filteredTransactions.length / pageSize) || 1;
  const paginatedTransactions = useMemo(() => {
    return filteredTransactions.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  }, [filteredTransactions, currentPage, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter, dateRangeFilter, sortBy]);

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

  // Modal actions
  const openCreateModal = () => {
    setEditingExpense(null);
    setFormData({
      title: "",
      category: "Machinery Maintenance",
      quantity: 1,
      amount: 150,
      date: new Date().toISOString().slice(0, 10),
      status: "Completed",
    });
    setIsModalOpen(true);
  };

  const openEditModal = (item) => {
    setEditingExpense(item);
    setFormData({
      title: item.title,
      category: item.category,
      quantity: item.quantity,
      amount: item.amount,
      date: item.date,
      status: item.status,
      unitId: item.unitId || "",
      driver: item.driver || "",
    });
    setIsModalOpen(true);
  };

  const handleDelete = (id) => {
    if (window.confirm("Are you sure you want to delete this expense record?")) {
      setTransactions((prev) => prev.filter((t) => t.id !== id));
      setSelectedIds((prev) => prev.filter((item) => item !== id));
    }
  };

  const handleSaveModal = (e) => {
    e.preventDefault();
    const colorMap = CATEGORY_COLORS;

    if (editingExpense) {
      setTransactions((prev) =>
        prev.map((t) =>
          t.id === editingExpense.id
            ? {
                ...t,
                title: formData.title,
                category: formData.category,
                categoryColor: colorMap[formData.category] || "#64748b",
                quantity: Number(formData.quantity) || 1,
                amount: Number(formData.amount) || 0,
                date: formData.date,
                status: formData.status,
                unitId: formData.unitId || "",
                driver: formData.category === "Driver pay" ? (formData.driver || "").trim() : "",
              }
            : t
        )
      );
    } else {
      const newExp = {
        id: `EXP-${100 + transactions.length + 1}`,
        title: formData.title,
        category: formData.category,
        categoryColor: colorMap[formData.category] || "#64748b",
        quantity: Number(formData.quantity) || 1,
        amount: Number(formData.amount) || 0,
        date: formData.date,
        status: formData.status,
        unitId: formData.unitId || "",
        driver: formData.category === "Driver pay" ? (formData.driver || "").trim() : "",
      };
      setTransactions((prev) => [newExp, ...prev]);
    }
    setIsModalOpen(false);
  };

  // Expense breakdown donut: computed from the records matching the active filters/period
  const expenseBreakdown = useMemo(() => {
    const totals = new Map();
    filteredTransactions.forEach((t) => {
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

  // Monthly cashflow for the selected year from real payments/refunds and expense records
  const cashflowYear = new Date().getFullYear() - (cashflowYearMode === "Last Year" ? 1 : 0);
  const MONTHS_DATA = useMemo(() => {
    const rows = MONTH_LABELS.map((month) => ({ month, income: 0, expense: 0 }));
    listCashMovements(liveApplications).forEach((m) => {
      const d = toValidDate(m.date);
      if (!d || d.getFullYear() !== cashflowYear) return;
      rows[d.getMonth()].income += m.amount;
    });
    transactions.forEach((t) => {
      const d = toValidDate(t.date);
      if (!d || d.getFullYear() !== cashflowYear) return;
      rows[d.getMonth()].expense += Number(t.amount) || 0;
    });
    return rows.map((r) => ({
      ...r,
      income: Math.max(0, Math.round(r.income * 100) / 100),
      expense: Math.round(r.expense * 100) / 100,
    }));
  }, [liveApplications, transactions, cashflowYear]);

  // Tooltip details for hover point
  const currentHovered = MONTHS_DATA[hoveredMonthIndex] || MONTHS_DATA[0];

  // SVG dimensions for cashflow chart
  const svgWidth = 650;
  const svgHeight = 155;
  const maxVal = niceChartMax(Math.max(...MONTHS_DATA.map((d) => Math.max(d.income, d.expense)), 0));
  const yTicks = [1, 0.75, 0.5, 0.25, 0].map((f) => Math.round(maxVal * f));

  const pointsIncome = MONTHS_DATA.map((d, i) => {
    const x = 50 + i * ((svgWidth - 70) / (MONTHS_DATA.length - 1));
    const y = svgHeight - 26 - (d.income / maxVal) * (svgHeight - 48);
    return { x, y, ...d };
  });

  const pointsExpense = MONTHS_DATA.map((d, i) => {
    const x = 50 + i * ((svgWidth - 70) / (MONTHS_DATA.length - 1));
    const y = svgHeight - 26 - (d.expense / maxVal) * (svgHeight - 48);
    return { x, y, ...d };
  });

  // Build SVG path
  const buildSmoothPath = (pts) => {
    if (pts.length === 0) return "";
    let path = `M ${pts[0].x} ${pts[0].y}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i === 0 ? 0 : i - 1];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + 2] || p2;
      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = p1.y + (p2.y - p0.y) / 6;
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = p2.y - (p3.y - p1.y) / 6;
      path += ` C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${p2.x} ${p2.y}`;
    }
    return path;
  };

  const incomePath = buildSmoothPath(pointsIncome);
  const expensePath = buildSmoothPath(pointsExpense);
  const expenseAreaPath = `${expensePath} L ${pointsExpense[pointsExpense.length - 1].x} ${svgHeight - 26} L ${pointsExpense[0].x} ${svgHeight - 26} Z`;

  const activeIncomePt = pointsIncome[hoveredMonthIndex];
  const activeExpensePt = pointsExpense[hoveredMonthIndex];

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
              <div className="wz-cashflow-card">
                <div className="wz-cashflow-header">
                  <div style={{ display: "flex", alignItems: "center", gap: "24px" }}>
                    <span className="wz-cashflow-title">Cashflow</span>
                    <div className="wz-cashflow-legend">
                      <span className="wz-legend-income">Income</span>
                      <span className="wz-legend-expense">Expense</span>
                    </div>
                  </div>

                  <select
                    value={cashflowYearMode}
                    onChange={(e) => setCashflowYearMode(e.target.value)}
                    aria-label="Cashflow year"
                    style={{
                      background: "#f8fafc",
                      border: "1px solid #e2e8f0",
                      borderRadius: "8px",
                      padding: "6px 12px",
                      fontSize: "0.8rem",
                      fontWeight: "600",
                      color: "#475569",
                      outline: "none",
                      cursor: "pointer",
                    }}
                  >
                    <option value="This Year">This Year</option>
                    <option value="Last Year">Last Year</option>
                  </select>
                </div>

                {/* SVG Spline Cashflow Chart */}
                <div style={{ width: "100%", overflowX: "auto" }}>
                  <svg
                    viewBox={`0 0 ${svgWidth} ${svgHeight}`}
                    style={{ width: "100%", height: "auto", display: "block" }}
                  >
                    <defs>
                      <linearGradient id="expenseGradient" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#ff3b5c" stopOpacity="0.22" />
                        <stop offset="100%" stopColor="#ff3b5c" stopOpacity="0.0" />
                      </linearGradient>
                    </defs>

                    {/* Y-axis grid lines & labels */}
                    {yTicks.map((val) => {
                      const y = svgHeight - 26 - (val / maxVal) * (svgHeight - 48);
                      return (
                        <g key={val}>
                          <line
                            x1="45"
                            y1={y}
                            x2={svgWidth - 10}
                            y2={y}
                            stroke="#f1f5f9"
                            strokeWidth="1"
                            strokeDasharray={val === 0 ? "none" : "3,3"}
                          />
                          <text
                            x="40"
                            y={y + 4}
                            textAnchor="end"
                            fill="#94a3b8"
                            fontSize="9"
                            fontWeight="500"
                          >
                            {val === 0 ? "₱0" : formatPesoShort(val)}
                          </text>
                        </g>
                      );
                    })}

                    {/* X-axis Month Labels */}
                    {MONTHS_DATA.map((d, i) => {
                      const x = 50 + i * ((svgWidth - 70) / (MONTHS_DATA.length - 1));
                      return (
                        <text
                          key={d.month}
                          x={x}
                          y={svgHeight - 8}
                          textAnchor="middle"
                          fill="#94a3b8"
                          fontSize="9"
                          fontWeight="500"
                        >
                          {d.month}
                        </text>
                      );
                    })}

                    {/* Expense Area Gradient Fill */}
                    <path d={expenseAreaPath} fill="url(#expenseGradient)" />

                    {/* Spline Lines */}
                    <path
                      d={expensePath}
                      fill="none"
                      stroke="#ff3b5c"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                    />
                    <path
                      d={incomePath}
                      fill="none"
                      stroke="#182538"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                    />

                    {/* Vertical dashed line for hovered month */}
                    {activeIncomePt && (
                      <line
                        x1={activeIncomePt.x}
                        y1={activeIncomePt.y}
                        x2={activeIncomePt.x}
                        y2={svgHeight - 26}
                        stroke="#cbd5e1"
                        strokeWidth="1.5"
                        strokeDasharray="4,4"
                      />
                    )}

                    {/* Interactive Points & Hit Areas */}
                    {pointsIncome.map((pt, i) => (
                      <g key={i}>
                        {/* Invisible larger hover target */}
                        <circle
                          cx={pt.x}
                          cy={(pt.y + pointsExpense[i].y) / 2}
                          r="18"
                          fill="transparent"
                          style={{ cursor: "pointer" }}
                          onMouseEnter={() => setHoveredMonthIndex(i)}
                        />
                        {/* Visible circles if hovered */}
                        {hoveredMonthIndex === i && (
                          <>
                            <circle cx={pt.x} cy={pt.y} r="5" fill="#182538" stroke="#ffffff" strokeWidth="2" />
                            <circle cx={pointsExpense[i].x} cy={pointsExpense[i].y} r="5" fill="#ff3b5c" stroke="#ffffff" strokeWidth="2" />
                          </>
                        )}
                      </g>
                    ))}

                    {/* Hovered month callout tooltip */}
                    {activeIncomePt && (
                      <g
                        transform={`translate(${Math.min(
                          Math.max(activeIncomePt.x - 65, 45),
                          svgWidth - 145
                        )}, ${Math.max(activeIncomePt.y - 58, 4)})`}
                      >
                        <rect
                          width="130"
                          height="56"
                          rx="8"
                          fill="#ffffff"
                          stroke="#e2e8f0"
                          strokeWidth="1"
                          filter="drop-shadow(0 4px 6px rgba(0,0,0,0.06))"
                        />
                        <text x="12" y="18" fill="#64748b" fontSize="10" fontWeight="700">
                          {currentHovered.month} {cashflowYear}
                        </text>
                        {/* Income row */}
                        <circle cx="16" cy="30" r="3" fill="#182538" />
                        <text x="25" y="33" fill="#64748b" fontSize="9.5" fontWeight="500">
                          Income:
                        </text>
                        <text x="118" y="33" textAnchor="end" fill="#0f172a" fontSize="9.5" fontWeight="800">
                          ₱{currentHovered.income.toLocaleString()}
                        </text>
                        {/* Expense row */}
                        <circle cx="16" cy="44" r="3" fill="#ff3b5c" />
                        <text x="25" y="47" fill="#64748b" fontSize="9.5" fontWeight="500">
                          Expense:
                        </text>
                        <text x="118" y="47" textAnchor="end" fill="#ff3b5c" fontSize="9.5" fontWeight="800">
                          ₱{currentHovered.expense.toLocaleString()}
                        </text>
                      </g>
                    )}
                  </svg>
                </div>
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
                  <option value="All Time">All Time</option>
                  <option value="This Month">This Month</option>
                  <option value="Last Month">Last Month</option>
                  <option value="This Year">This Year</option>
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
                      id: "status",
                      label: "Status",
                      value: statusFilter,
                      defaultValue: "All",
                      onChange: setStatusFilter,
                      options: [
                        { value: "All", label: "All Statuses" },
                        { value: "Completed", label: "Completed" },
                        { value: "Pending", label: "Pending" },
                      ],
                    },
                    {
                      id: "dateRange",
                      label: "Date Range",
                      value: dateRangeFilter,
                      defaultValue: "All Time",
                      onChange: setDateRangeFilter,
                      options: [
                        { value: "All Time", label: "All Time" },
                        { value: "This Month", label: "This Month" },
                        { value: "Last Month", label: "Last Month" },
                        { value: "This Year", label: "This Year" },
                      ],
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
                <button
                  onClick={openCreateModal}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                    background: "#182538",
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
                    <th>Expenses ↕</th>
                    <th>Category ↕</th>
                    <th style={{ textAlign: "center" }}>Quantity ↕</th>
                    <th>Amount ↕</th>
                    <th>Date ↕</th>
                    <th>Status ↕</th>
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
                          <td style={{ textAlign: "center", fontWeight: "600", color: "#475569" }}>
                            {item.quantity}
                          </td>
                          <td style={{ fontWeight: "800", color: "#0f172a" }}>
                            ₱{item.amount.toLocaleString()}
                          </td>
                          <td style={{ color: "#64748b" }}>{item.date}</td>
                          <td>
                            {item.status === "Completed" ? (
                              <span className="wz-badge-trans-completed">Completed</span>
                            ) : (
                              <span className="wz-badge-trans-pending">Pending</span>
                            )}
                          </td>
                          <td style={{ textAlign: "center", whiteSpace: "nowrap" }}>
                            <button
                              className="wz-fin-action-btn"
                              onClick={() => openEditModal(item)}
                              title="Edit item"
                            >
                              Edit
                            </button>
                            <button
                              className="wz-fin-action-btn delete"
                              onClick={() => handleDelete(item.id)}
                              title="Delete item"
                            >
                              Delete
                            </button>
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
                  <option value="Machinery Maintenance">Machinery Maintenance</option>
                  <option value="Staff Salaries">Staff Salaries</option>
                  <option value="Labor">Labor</option>
                  <option value="Driver pay">Driver pay</option>
                  <option value="Fuel">Fuel</option>
                  <option value="Insurance">Insurance</option>
                  <option value="Office Supplies">Office Supplies</option>
                  <option value="Marketing">Marketing</option>
                </select>
              </div>

              <div className="wz-form-group">
                <label className="wz-form-label" htmlFor="expense-unit">Machinery (optional)</label>
                <select id="expense-unit" className="wz-form-input" value={formData.unitId || ""} onChange={(e) => setFormData({ ...formData, unitId: e.target.value })}>
                  <option value="">Unassigned</option>
                  {formData.unitId && !reportUnits.some(({ unitId }) => unitId === formData.unitId) && <option value={formData.unitId}>{formData.unitId}</option>}
                  {reportUnits.map(({ unitId, name }) => <option key={unitId} value={unitId}>{unitId} · {name}</option>)}
                </select>
              </div>
              {formData.category === "Driver pay" && <div className="wz-form-group">
                <label className="wz-form-label" htmlFor="expense-driver">Driver name</label>
                <input id="expense-driver" className="wz-form-input" maxLength={120} value={formData.driver || ""}
                  onChange={(e) => setFormData({ ...formData, driver: e.target.value })} />
              </div>}

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "14px" }}>
                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: "700", color: "#475569", marginBottom: "6px" }}>
                    Quantity *
                  </label>
                  <input
                    type="number"
                    min="1"
                    required
                    value={formData.quantity}
                    onChange={(e) => setFormData({ ...formData, quantity: e.target.value })}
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
                    Amount (₱) *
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

                <div>
                  <label style={{ display: "block", fontSize: "0.8rem", fontWeight: "700", color: "#475569", marginBottom: "6px" }}>
                    Status *
                  </label>
                  <select
                    value={formData.status}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                    style={{
                      width: "100%",
                      padding: "9px 12px",
                      borderRadius: "8px",
                      border: "1px solid #cbd5e1",
                      fontSize: "0.85rem",
                      outline: "none",
                    }}
                  >
                    <option value="Completed">Completed</option>
                    <option value="Pending">Pending</option>
                  </select>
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
                  style={{
                    padding: "9px 18px",
                    borderRadius: "8px",
                    border: "none",
                    background: "#ff3b5c",
                    color: "#ffffff",
                    fontWeight: "700",
                    fontSize: "0.85rem",
                    cursor: "pointer",
                  }}
                >
                  {editingExpense ? "Save Changes" : "Add Expense"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

