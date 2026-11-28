import React, { useMemo, useState } from "react";

const ranges = [
  { id: "month", label: "This month" },
  { id: "year", label: "This year" },
  { id: "last-year", label: "Last year" },
  { id: "five-years", label: "Last 5 years" },
];
const baseTicks = [0, 5000, 10000, 15000, 20000, 30000, 50000];
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const peso = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", maximumFractionDigits: 2 });
const compact = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP", notation: "compact", maximumFractionDigits: 1 });
const series = [
  { key: "income", label: "Income", color: "var(--chart-blue)" },
  { key: "expenses", label: "Expenses", color: "var(--chart-teal)" },
];

function groupCashFlow(income, expenses, today, range) {
  const [year, month, day] = today.split("-").map(Number);
  const selectedYear = range === "last-year" ? year - 1 : year;
  let labels = months.slice(0, range === "year" ? month : 12);
  if (range === "month") labels = Array.from({ length: Math.ceil(day / 7) }, (_, index) => `Week ${index + 1}`);
  if (range === "five-years") labels = Array.from({ length: 5 }, (_, index) => String(year - 4 + index));
  const rows = labels.map((label) => ({ label, income: income && 0, expenses: expenses && 0 }));

  for (const [key, entries] of [["income", income], ["expenses", expenses]]) {
    for (const { date, amount } of entries ?? []) {
      if (date > today) continue;
      const [entryYear, entryMonth, entryDay] = date.split("-").map(Number);
      let index;
      if (range === "month") {
        if (entryYear !== year || entryMonth !== month) continue;
        index = Math.floor((entryDay - 1) / 7);
      } else if (range === "five-years") {
        index = entryYear - year + 4;
      } else {
        if (entryYear !== selectedYear) continue;
        index = entryMonth - 1;
      }
      if (rows[index]) rows[index][key] += amount;
    }
  }
  return rows;
}

function niceStep(value) {
  const magnitude = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 2.5, 5, 10].map((factor) => factor * magnitude).find((step) => step >= value);
}

function axisTicks(rows) {
  const values = rows.flatMap(({ income, expenses }) => [income ?? 0, expenses ?? 0]);
  const max = Math.max(0, ...values);
  const min = Math.min(0, ...values);
  const positive = max <= 50000 ? baseTicks : (() => {
    const step = niceStep(max / 5);
    return Array.from({ length: Math.ceil(max / step) + 1 }, (_, index) => index * step);
  })();
  if (min >= 0) return positive;
  const step = niceStep(Math.max(5000, -min / 3));
  const negative = Array.from({ length: Math.ceil(-min / step) }, (_, index) => -(index + 1) * step);
  return [...negative.reverse(), ...positive];
}

export default function AdminCashFlowChart({ income, expenses, today, loading }) {
  const [range, setRange] = useState("year");
  const [selectedIndex, setSelectedIndex] = useState(null);
  const [previewIndex, setPreviewIndex] = useState(null);
  const rows = useMemo(() => groupCashFlow(income, expenses, today, range), [income, expenses, today, range]);
  const ticks = axisTicks(rows);
  const min = ticks[0];
  const max = ticks.at(-1);
  const year = Number(today.slice(0, 4));
  const rangeDescription = {
    month: "Weeks begin on the 1st, 8th, 15th, 22nd, and 29th",
    year: `${year} year to date`,
    "last-year": String(year - 1),
    "five-years": `${year - 4}–${year} · current year to date`,
  }[range];
  const x = (index) => rows.length === 1 ? 326 : 59 + index * 534 / (rows.length - 1);
  const y = (value) => 14 + (max - value) / (max - min) * 154;
  const activeIndex = previewIndex ?? selectedIndex;
  const activeRow = rows[activeIndex];
  const tooltipX = activeRow ? (x(activeIndex) < 410 ? x(activeIndex) + 10 : x(activeIndex) - 190) : 0;

  return (
    <section className="admin-chart admin-cash-flow-card" aria-labelledby="cash-flow-heading">
      <div className="admin-overview-heading">
        <div><h2 id="cash-flow-heading">Income and expenses</h2><p>{rangeDescription}</p></div>
        <div className="admin-cash-flow-controls">
          <div className="admin-cash-flow-key">
            {series.map(({ key, label, color }) => <span key={key}>
              <i aria-hidden="true" data-series={key} style={{ color }} />
              {label}{(key === "income" ? !income : !expenses) && " unavailable"}
            </span>)}
          </div>
          <select className="admin-cash-flow-range" aria-label="Income and expenses date range" value={range} onChange={(event) => {
            setRange(event.target.value);
            setSelectedIndex(null);
            setPreviewIndex(null);
          }}>
            {ranges.map(({ id, label }) => <option value={id} key={id}>{label}</option>)}
          </select>
        </div>
      </div>
      {income || expenses ? (
        <>
          <div className="admin-cash-flow-scroll" role="region" aria-label="Cash flow line chart" tabIndex={0}>
            <svg className="admin-cash-flow-plot" viewBox="0 0 620 193" role="group" aria-label="Income and expense trends in Philippine pesos" onPointerLeave={() => setPreviewIndex(null)}>
              {ticks.map((tick) => <g key={tick}>
                <line className={tick === 0 ? "admin-cash-flow-zero" : undefined} x1="55" x2="597" y1={y(tick)} y2={y(tick)} />
                <text x="47" y={y(tick) + 4} textAnchor="end">{compact.format(tick)}</text>
              </g>)}
              {activeRow && <line className="admin-cash-flow-crosshair" x1={x(activeIndex)} x2={x(activeIndex)} y1="9" y2="169" />}
              {series.filter(({ key }) => key === "income" ? income : expenses).map(({ key, color }) => {
                const points = rows.map((row, index) => `${x(index)},${y(row[key])}`).join(" ");
                return (
                  <g key={key} fill={color} stroke={color} data-series={key}>
                    {key === "income" && <polygon className="admin-cash-flow-area" points={`${x(0)},${y(0)} ${points} ${x(rows.length - 1)},${y(0)}`} />}
                    <polyline fill="none" points={points} />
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
          <details className="admin-cash-flow-details">
            <summary>View chart values</summary>
            <table className="admin-ops-table">
              <thead><tr><th>Period</th><th>Income</th><th>Expenses</th></tr></thead>
              <tbody>{rows.map((row) => <tr key={row.label}><th scope="row">{row.label}</th><td>{row.income == null ? "—" : peso.format(row.income)}</td><td>{row.expenses == null ? "—" : peso.format(row.expenses)}</td></tr>)}</tbody>
            </table>
          </details>
        </>
      ) : <p className="admin-chart-empty">{loading ? "Loading financial data…" : "Financial data is unavailable."}</p>}
      {expenses && <p className="admin-cash-flow-note">Expense records are stored in this browser.</p>}
    </section>
  );
}
