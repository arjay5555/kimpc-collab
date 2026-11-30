import ReportPaperView, { ReportPaperSize, ReportViewToggle } from "../../components/ReportPaperPreview";
import { useAuth } from "../../context/AuthContext";
import React, { useEffect, useState } from "react";
import AdminTablePagination from "../../components/AdminTablePagination";
import { useAdminTablePage } from "../../utils/adminTablePagination";
import { readStoredExpenses } from "../../utils/expenseStorage";
import { api } from "../../services/api";
import { downloadReportCsv, downloadReportPdf } from "../../utils/adminReportExport";
import "./admin-report-details.css";

const pesos = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const money = (value) => pesos.format(value);
const sum = (rows) => rows.reduce((total, row) => total + Math.round(row.amount * 100), 0) / 100;
const costCategories = ["Driver pay", "Fuel", "Repair & maintenance", "Labor"];
const costColumns = [...costCategories, "Other expenses"];
const statuses = { all: "All accounts", active: "Active", inactive: "Inactive", declined: "Declined", pending: "Pending" };
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila", dateStyle: "short" }).format(new Date());
const categoryTotal = (rows, category) => sum(rows.filter((row) => category === "Other expenses"
  ? !costCategories.includes(row.category) : row.category === category));

function categoryOf(category) {
  if (category === "Machinery Maintenance") return "Repair & maintenance";
  if (category === "Staff Salaries") return "Labor";
  return category || "Other";
}

function reportRows(report, data, unit, start, end) {
  if (report === "accounts") return {
    headers: ["Name", "Cooperative ID", "Username", "Email", "Role", "Status"],
    rows: data.map((row) => [row.fullName, row.cooperativeId, row.username, row.email, row.role, statuses[row.status]]),
  };
  const byUnit = (row) => unit === "all" || row.unitId === unit;
  const unitLabel = (id) => data.units.find(({ unitId }) => unitId === id)?.name || id || "Unassigned";
  const payments = data.payments.filter(byUnit);
  const expenses = [...data.expenses, ...(readStoredExpenses() || [])
    .filter((row) => row.date >= start && row.date <= end && Number(row.amount) > 0)
    .map((row) => ({ ...row, amount: Number(row.amount), category: categoryOf(row.category), description: row.title, source: "Browser expense" }))]
    .filter(byUnit);
  const collected = sum(payments.filter(({ amount }) => amount > 0));
  const refunds = -sum(payments.filter(({ amount }) => amount < 0));
  const totals = [
    ...costColumns.map((category) => [category, categoryTotal(expenses, category)]),
    ["Total expenses", sum(expenses)], ["Payments received", collected], ["Refunds", refunds],
    ["Total income after refunds", collected - refunds], ["Net after expenses", collected - refunds - sum(expenses)],
  ];
  if (report === "income") return {
    headers: ["Date", "Machinery", "Booking", "Activity", "Amount (PHP)"],
    rows: payments.map((row) => [row.date, unitLabel(row.unitId), row.reference, row.amount < 0 ? "Refund" : "Payment", row.amount]),
    totals: totals.slice(costColumns.length + 1), currencyFrom: 4,
  };
  if (report === "expenses") return {
    headers: ["Date", "Category", "Machinery", "Driver", "Description", "Source", "Amount (PHP)"],
    rows: expenses.map((row) => [row.date, row.category, unitLabel(row.unitId), row.driver || "", row.description, row.source, row.amount]),
    totals: totals.slice(0, costColumns.length + 1), currencyFrom: 6,
  };
  if (report === "drivers") {
    const usage = data.usage.filter(byUnit);
    const wages = expenses.filter((row) => row.category === "Driver pay");
    const names = [...new Set([...usage.map((row) => row.operator), ...wages.map((row) => row.driver)].filter(Boolean))].sort();
    return {
      headers: ["Driver", "Usage records", "Runtime hours", "Driver pay (PHP)"],
      rows: [...names.map((name) => {
        const logs = usage.filter(({ operator }) => operator === name);
        return [name, logs.length, Math.round(logs.reduce((total, row) => total + row.runtimeHours, 0) * 100) / 100,
          sum(wages.filter(({ driver }) => driver === name))];
      }), ...(wages.some(({ driver }) => !driver) ? [["Unassigned", 0, 0, sum(wages.filter(({ driver }) => !driver))]] : [])],
      totals: [["Total driver pay", sum(wages)]], currencyFrom: 3,
    };
  }
  const groups = unit === "all" ? [...new Set([...data.units.map(({ unitId }) => unitId), ...[...expenses, ...payments].map((row) => row.unitId || "")])] : [unit];
  return {
    headers: ["Machinery", ...costColumns, "Total expenses", "Payments", "Refunds", "Total income", "Net"],
    rows: groups.map((id) => {
      const costs = expenses.filter((row) => (row.unitId || "") === id);
      const receipts = payments.filter((row) => (row.unitId || "") === id);
      return [unitLabel(id), ...costColumns.map((category) => categoryTotal(costs, category)),
        sum(costs), sum(receipts.filter(({ amount }) => amount > 0)), -sum(receipts.filter(({ amount }) => amount < 0)),
        sum(receipts), sum(receipts) - sum(costs)];
    }),
    totals, currencyFrom: 1,
  };
}

export default function AdminReportDetails({ report }) {
  const [paperSize, setPaperSize] = useState("A4");
  const [view, setView] = useState("paper");
  const [orientation, setOrientation] = useState(null);
  const { user } = useAuth();
  const [status, setStatus] = useState("all");
  const [start, setStart] = useState(() => today().slice(0, 8) + "01");
  const [end, setEnd] = useState(today);
  const [unit, setUnit] = useState("all");
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const accounts = report === "accounts";
  const valid = accounts || Boolean(start && end && start <= end);
  const url = accounts ? "/admin/reports/accounts?status=" + status :
    "/admin/reports/operations?" + new URLSearchParams({ start, end });
  useEffect(() => {
    if (!valid) return;
    let active = true;
    api(url, { skipCache: true }).then(({ ok, data }) => {
      if (active) setResult({ url, attempt, data: ok ? data : null, error: ok ? "" : data?.error || "Could not load this report." });
    });
    return () => { active = false; };
  }, [url, valid, attempt]);
  const current = valid && result?.url === url && result?.attempt === attempt ? result : null;
  const { rows, headers, totals, currencyFrom } = current?.data ? reportRows(report, current.data, unit, start, end) : { rows: [], headers: [] };
  const pagination = useAdminTablePage(rows, `${url}:${unit}:${report}`);
  const exportData = {
    title: `KIMPC ${report[0].toUpperCase() + report.slice(1)} Report`,
    scope: accounts ? [`Account status: ${statuses[status]}`] : [
      `Period: ${start} to ${end} (Philippine time)`,
      `Machinery: ${unit === "all" ? "All machinery" : current?.data?.units.find(({ unitId }) => unitId === unit)?.name || unit}`,
      ...(report === "income" ? [] : ["Includes manual expenses available in this browser."]),
    ],
    headers, rows, totals, currencyFrom, paperSize,
  };
  async function exportPdf() {
    setExporting(true);
    setExportError("");
    try { await downloadReportPdf(exportData); }
    catch (error) { setExportError(error.message); }
    finally { setExporting(false); }
  }
  return (
    <section className="wz-admin-report">
      <div className="wz-admin-report-filters">
        {accounts ? <label>Account status<select value={status} onChange={(event) => setStatus(event.target.value)}>
          {Object.entries(statuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label> : <>
          <label>From<input type="date" value={start} onChange={(event) => setStart(event.target.value)} /></label>
          <label>To<input type="date" value={end} onChange={(event) => setEnd(event.target.value)} /></label>
          <label>Machinery<select value={unit} onChange={(event) => setUnit(event.target.value)}>
            <option value="all">All machinery</option>
            {(current?.data?.units || result?.data?.units || []).map(({ unitId, name }) => <option key={unitId} value={unitId}>{unitId} · {name}</option>)}
          </select></label>
        </>}
        <div className="wz-admin-report-downloads">
          <ReportViewToggle value={view} onChange={setView} />
          <ReportPaperSize value={paperSize} onChange={setPaperSize} />
          <button type="button" className="wz-rpt-export-btn" disabled={!current?.data || exporting} onClick={exportPdf}>{exporting ? "Preparing PDF…" : "Download PDF"}</button>
          <button type="button" className="wz-rpt-export-btn" disabled={!current?.data} onClick={() => downloadReportCsv(exportData)}>Download CSV</button>
        </div>
      </div>
      {exportError && <p role="alert">{exportError}</p>}
      {!accounts && report !== "income" && <p className="wz-admin-report-note">Manual expenses are saved in this browser. Expenses without a machinery assignment appear only under All machinery. Maintenance logs and manually entered expenses are separate records.</p>}
      {totals && view === "table" && <dl className="wz-admin-report-totals">{totals.map(([label, amount]) => <div key={label}><dt>{label}</dt><dd>{money(amount)}</dd></div>)}</dl>}
      {!valid ? <p role="alert">Choose a valid date range.</p> :
        !current ? <p role="status">Loading report…</p> :
        current.error ? <p role="alert">{current.error} <button type="button" onClick={() => setAttempt(attempt + 1)}>Try again</button></p> :
        view === "paper" ? <ReportPaperView title={exportData.title} scope={exportData.scope} headers={headers}
          rows={rows.map((row) => row.map((value, i) => i >= currencyFrom ? money(value) : String(value ?? "")))}
          numeric={headers.map((_, i) => i >= currencyFrom)} totals={totals?.map(([label, amount]) => [label, money(amount)])}
          paperSize={paperSize} orientation={orientation} onOrientationChange={setOrientation}
          preparedBy={user?.fullName} preparedRole="System Administrator" /> :
        !rows.length ? <p>No matching records.</p> : <>
          <div className="wz-table-responsive">
            <table className="wz-table">
              <thead><tr>{headers.map((label) => <th key={label} scope="col">{label}</th>)}</tr></thead>
              <tbody>{pagination.rows.map((row, index) => <tr key={index}>
                {row.map((value, i) => <td key={i}>{i >= currencyFrom ? money(value) : value ?? "—"}</td>)}
              </tr>)}</tbody>
            </table>
          </div>
          <AdminTablePagination label="Report" {...pagination} />
        </>}
    </section>
  );
}
