import React, { useMemo, useState } from "react";
import { CHART_PERIODS } from "../../utils/chartPeriods";
import { cashFlowScale } from "../../utils/cashFlowScale";

const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const peso = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", notation: "compact", maximumFractionDigits: 1 });
const series = [
  { key: "income", label: "Income", color: "var(--cash-income)" },
  { key: "expenses", label: "Expenses", color: "var(--cash-expenses)" },
];

function groupCashFlow(income, expenses, today, range) {
  const [year, month] = today.split("-").map(Number);
  const monthsBack = range === "eight-months" ? 8 : range === "six-months" ? 6 : month;
  const firstMonth = year * 12 + month - monthsBack;
  let labels = Array.from({ length: monthsBack }, (_, index) => months[(firstMonth + index) % 12]);
  if (range === "month") {
    const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
    labels = Array.from({ length: Math.ceil(days / 7) }, (_, index) => "Week " + (index + 1));
  }
  if (range === "eight-years") labels = Array.from({ length: 8 }, (_, index) => String(year - 7 + index));
  const rows = labels.map((label) => ({ label, income: income && 0, expenses: expenses && 0 }));

  for (const [key, entries] of [["income", income], ["expenses", expenses]]) {
    for (const { date, amount } of entries ?? []) {
      if (date > today) continue;
      const [entryYear, entryMonth, entryDay] = date.split("-").map(Number);
      let index;
      if (range === "month") {
        if (entryYear !== year || entryMonth !== month) continue;
        index = Math.floor((entryDay - 1) / 7);
      } else if (range === "eight-years") {
        index = entryYear - year + 7;
      } else {
        index = entryYear * 12 + entryMonth - 1 - firstMonth;
      }
      if (rows[index]) rows[index][key] += amount;
    }
  }
  return rows;
}

export default function AdminCashFlowChart({ income, expenses, today, loading }) {
  const [range, setRange] = useState("year");
  const [selectedIndex, setSelectedIndex] = useState(null);
  const [previewIndex, setPreviewIndex] = useState(null);
  const rows = useMemo(() => groupCashFlow(income, expenses, today, range), [income, expenses, today, range]);
  const values = rows.flatMap((row) => [row.income ?? 0, row.expenses ?? 0]);
  const { ticks, min, max } = cashFlowScale(Math.max(0, ...values), Math.min(0, ...values));
  const x = (index) => rows.length === 1 ? 326 : 59 + index * 534 / (rows.length - 1);
  const y = (value) => 14 + (max - value) / (max - min) * 154;
  const activeIndex = previewIndex ?? selectedIndex;
  const activeRow = rows[activeIndex];
  const tooltipX = activeRow ? (x(activeIndex) < 410 ? x(activeIndex) + 10 : x(activeIndex) - 190) : 0;

  return (
    <section className="admin-chart admin-cash-flow-card" aria-labelledby="cash-flow-heading">
      <div className="admin-overview-heading">
        <h2 id="cash-flow-heading">Income and expenses</h2>
        <div className="admin-cash-flow-controls">
          <select className="admin-cash-flow-range" aria-label="Income and expenses date range" value={range} onChange={(event) => {
            setRange(event.target.value);
            setSelectedIndex(null);
            setPreviewIndex(null);
          }}>
            {CHART_PERIODS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
      </div>
          <div className="admin-cash-flow-key">
            {series.map(({ key, label, color }) => <span key={key}>
              <i aria-hidden="true" data-series={key} style={{ color }} />
              {label}{(key === "income" ? !income : !expenses) && " unavailable"}
            </span>)}
          </div>
      {income || expenses ? (
        <>
          <div className="admin-cash-flow-scroll" role="region" aria-label="Cash flow line chart" tabIndex={0}>
            <svg className="admin-cash-flow-plot" viewBox="0 0 620 193" role="group" aria-label="Income and expense trends in Philippine pesos" onPointerLeave={() => setPreviewIndex(null)}>
              <defs>
                <linearGradient id="admin-cash-income-fill" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="var(--cash-income)" stopOpacity=".22" />
                  <stop offset="100%" stopColor="var(--cash-income)" stopOpacity="0" />
                </linearGradient>
              </defs>
              {ticks.map((tick) => <g key={tick}>
                <line className={tick === 0 ? "admin-cash-flow-zero" : undefined} x1="55" x2="597" y1={y(tick)} y2={y(tick)} />
                <text x="47" y={y(tick) + 4} textAnchor="end">{compact.format(tick)}</text>
              </g>)}
              <line className="admin-cash-flow-zero" x1="55" x2="597" y1={y(0)} y2={y(0)} />
              <text x="47" y={y(0) + 4} textAnchor="end">{compact.format(0)}</text>
              {activeRow && <line className="admin-cash-flow-crosshair" x1={x(activeIndex)} x2={x(activeIndex)} y1="9" y2="169" />}
              {series.filter(({ key }) => key === "income" ? income : expenses).map(({ key, color }) => {
                const path = rows.map((row, index) => {
                  if (index === 0) return `M ${x(0)} ${y(row[key])}`;
                  if (key === "expenses") return `L ${x(index)} ${y(row[key])}`;
                  const middle = (x(index - 1) + x(index)) / 2;
                  return `C ${middle} ${y(rows[index - 1][key])}, ${middle} ${y(row[key])}, ${x(index)} ${y(row[key])}`;
                }).join(" ");
                return (
                  <g key={key} fill={color} stroke={color} data-series={key}>
                    {key === "income" && <path className="admin-cash-flow-area" fill="url(#admin-cash-income-fill)" d={`${path} L ${x(rows.length - 1)} ${y(0)} L ${x(0)} ${y(0)} Z`} />}
                    <path className="admin-cash-flow-series-line" fill="none" d={path} />
                    {rows.map((row, index) => <circle key={row.label} cx={x(index)} cy={y(row[key])} r={activeIndex === index ? 5 : 2.7} />)}
                  </g>
                );
              })}
              {rows.map((row, index) => {
                const left = index === 0 ? 49 : (x(index - 1) + x(index)) / 2;
                const right = index === rows.length - 1 ? 612 : (x(index) + x(index + 1)) / 2;
                const toggle = () => setSelectedIndex((previous) => previous === index ? null : index);
                return <g key={row.label} className="admin-cash-flow-point" role="button" tabIndex={0}
                  aria-pressed={selectedIndex === index}
                  aria-label={`${row.label}: ${series.map(({ key, label }) => `${label} ${row[key] == null ? "unavailable" : peso.format(row[key])}`).join(", ")}`}
                  onPointerEnter={() => setPreviewIndex(index)}
                  onFocus={() => setPreviewIndex(index)} onBlur={() => setPreviewIndex(null)}
                  onClick={toggle} onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      toggle();
                    }
                  }}>
                  <rect x={left} y="5" width={right - left} height="187" fill="transparent" />
                  <text x={x(index)} y="187" textAnchor="middle" data-active={activeIndex === index}>{row.label}</text>
                </g>;
              })}
              {activeRow && <g className="admin-cash-flow-tooltip" transform={`translate(${tooltipX}, 22)`} aria-hidden="true">
                <rect width="180" height="64" rx="8" />
                <text x="12" y="17">{activeRow.label}</text>
                {series.map(({ key, label, color }, index) => <g key={key}>
                  <circle cx="15" cy={33 + index * 16} r="3" fill={color} />
                  <text x="23" y={37 + index * 16}>{label}</text>
                  <text x="168" y={37 + index * 16} textAnchor="end">{activeRow[key] == null ? "—" : peso.format(activeRow[key])}</text>
                </g>)}
              </g>}
            </svg>
          </div>
        </>
      ) : <p className="admin-chart-empty">{loading ? "Loading financial data…" : "Financial data is unavailable."}</p>}
      {expenses && <p className="admin-cash-flow-note">Expense records are stored in this browser.</p>}
    </section>
  );
}
