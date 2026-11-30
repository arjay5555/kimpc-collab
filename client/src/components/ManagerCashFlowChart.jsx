import { useId, useMemo, useState } from "react";
import { CHART_PERIODS } from "../utils/chartPeriods";
import { cashFlowScale } from "../utils/cashFlowScale";
import { listCashMovements, toValidDate } from "../utils/paymentSummary";

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function formatPeso(value) {
  const n = Math.round((Number(value) || 0) * 100) / 100;
  return `₱${n.toLocaleString()}`;
}

function formatPesoShort(val) {
  if (val >= 1000000) return `₱${Math.round((val / 1000000) * 10) / 10}M`;
  if (val >= 1000) return `₱${Math.round((val / 1000) * 10) / 10}K`;
  return `₱${Math.round(val)}`;
}

export default function ManagerCashFlowChart({ liveApps, expenses, loadingStats = false }) {
  const incomeGradientId = useId();
  const [earningsMonths, setEarningsMonths] = useState("year");
  const [activeCashPoint, setActiveCashPoint] = useState(null);

  // ---------- Earnings Summary (net collected per month) ----------
  const earnings = useMemo(() => {
    const count = earningsMonths === "six-months" ? 6 : 8;
    const now = new Date();
    const buckets = [];
    const year = now.getFullYear();
    const month = now.getMonth();
    const week = (date) => Math.floor((date.getDate() - 1) / 7) + 1;
    const keyFor = (date) => {
      if (earningsMonths === "eight-years") return String(date.getFullYear());
      const key = date.getFullYear() + "-" + date.getMonth();
      return earningsMonths === "month" ? key + "-" + week(date) : key;
    };
    const addBucket = (date, label) => {
      const monthLabel = MONTH_LABELS[date.getMonth()] + " " + date.getFullYear();
      const period = earningsMonths === "eight-years" ? label
        : earningsMonths === "month" ? monthLabel + " · " + label : monthLabel;
      buckets.push({ key: keyFor(date), label, period, total: 0, expense: 0 });
    };

    if (earningsMonths === "eight-years") {
      for (let y = year - 7; y <= year; y += 1) addBucket(new Date(y, 0, 1), String(y));
    } else if (earningsMonths === "month") {
      const days = new Date(year, month + 1, 0).getDate();
      for (let day = 1; day <= days; day += 7) {
        const date = new Date(year, month, day);
        addBucket(date, "Week " + week(date));
      }
    } else {
      const months = earningsMonths === "year" ? month + 1 : count;
      for (let i = months - 1; i >= 0; i -= 1) {
        const date = new Date(year, month - i, 1);
        addBucket(date, MONTH_LABELS[date.getMonth()]);
      }
    }
    listCashMovements(liveApps).forEach((mv) => {
      const d = toValidDate(mv.date);
      if (!d) return;
      const b = buckets.find((x) => x.key === keyFor(d));
      if (b) b.total += mv.amount;
    });
    for (const expense of expenses) {
      if (expense.voidedAt) continue;
      const date = toValidDate(expense.date);
      if (!date) continue;
      const bucket = buckets.find((b) => b.key === keyFor(date));
      if (bucket) bucket.expense = (bucket.expense || 0) + (Number(expense.amount) || 0);
    }
    buckets.forEach((b) => {
      b.total = Math.max(0, Math.round(b.total * 100) / 100);
    });
    const peak = Math.max(0, ...buckets.map((b) => Math.max(b.total, b.expense)));
    return { buckets, ...cashFlowScale(peak) };
  }, [liveApps, expenses, earningsMonths]);

  // Earnings chart geometry
  const eW = 540;
  const eTop = 20;
  const eBottom = 175;
  const eLeft = 50;
  const eRight = 515;
  const ePoints = earnings.buckets.map((b, i) => {
    const n = earnings.buckets.length;
    const x = n > 1 ? eLeft + (i * (eRight - eLeft)) / (n - 1) : (eLeft + eRight) / 2;
    const y = eBottom - (b.total / earnings.max) * (eBottom - eTop);
    return { ...b, x, y };
  });
  const eLine = ePoints.map((point, index) => {
    if (index === 0) return `M ${point.x} ${point.y}`;
    const previous = ePoints[index - 1];
    const midpoint = (previous.x + point.x) / 2;
    return `C ${midpoint} ${previous.y}, ${midpoint} ${point.y}, ${point.x} ${point.y}`;
  }).join(" ");
  const eArea =
    ePoints.length > 0 ? `${eLine} L ${ePoints[ePoints.length - 1].x} ${eBottom} L ${ePoints[0].x} ${eBottom} Z` : "";
  const expensePoints = ePoints.map((point) => ({
    ...point,
    y: eBottom - ((point.expense || 0) / earnings.max) * (eBottom - eTop),
  }));
  const expenseLine = expensePoints.map(({ x, y }, index) => (index ? "L " : "M ") + x + " " + y).join(" ");
  const hasExpenses = expensePoints.some((point) => point.expense > 0);
  const hasEarnings = ePoints.some((p) => p.total > 0);
  const cashPoint = ePoints[activeCashPoint];

  return (
    <div className="wz-card wz-manager-earnings">
      <div className="wz-card-header">
        <h2 className="wz-card-title">Income and expenses</h2>
        <select
          className="wz-dropdown-select"
          value={earningsMonths}
          onChange={(e) => {
            setActiveCashPoint(null);
            setEarningsMonths(e.target.value);
          }}
          aria-label="Income and expenses period"
        >
          {CHART_PERIODS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>

      <div className="wz-manager-cash-legend">
        <span>Income</span><span>Expenses</span>
      </div>
      <div className="wz-manager-earnings-chart" onPointerLeave={() => setActiveCashPoint(null)}>
        <svg width="100%" height="100%" viewBox={`0 0 ${eW} 200`} preserveAspectRatio="none" aria-hidden="true">
          {cashPoint && <line x1={cashPoint.x} x2={cashPoint.x} y1={eTop} y2={eBottom} stroke="var(--mgr-muted)" strokeDasharray="3 4" opacity=".55" />}
          <defs>
            <linearGradient id={incomeGradientId} x1="0%" y1="0%" x2="0%" y2="100%">
              <stop offset="0%" stopColor="var(--mgr-chart-accent)" stopOpacity="0.22" />
              <stop offset="100%" stopColor="var(--mgr-chart-accent)" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {earnings.ticks.map((val) => {
            const y = eBottom - (val / earnings.max) * (eBottom - eTop);
            return (
              <g key={val}>
                <line x1="45" y1={y} x2="520" y2={y} stroke="var(--mgr-grid)" strokeWidth="1" />
                <text x="40" y={y + 4} textAnchor="end" fill="var(--mgr-muted)" fontSize="11" fontWeight="500">
                  {formatPesoShort(val)}
                </text>
              </g>
            );
          })}
          <line x1="45" y1={eBottom} x2="520" y2={eBottom} stroke="var(--mgr-border)" />
          <text x="40" y={eBottom + 4} textAnchor="end" fill="var(--mgr-muted)" fontSize="11" fontWeight="500">₱0</text>

          {hasEarnings && (
            <>
              <path d={eArea} fill={`url(#${incomeGradientId})`} />
              <path d={eLine} fill="none" stroke="var(--mgr-chart-accent)" strokeWidth="2.8" strokeLinejoin="round" />
            </>
          )}

          {ePoints.map((p) => (
            <circle key={`${p.key}`} cx={p.x} cy={p.y} r="3" fill="var(--mgr-chart-accent)">
              <title>{`${p.label} income: ${formatPeso(p.total)}`}</title>
            </circle>
          ))}

          {hasExpenses && (
            <g className="wz-manager-expense-series">
              <path d={expenseLine} fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinejoin="round" />
              {expensePoints.map((point) => (
                <circle key={point.key} cx={point.x} cy={point.y} r="3" fill="currentColor">
                  <title>{point.label} expenses: {formatPeso(point.expense || 0)}</title>
                </circle>
              ))}
            </g>
          )}

          {!hasEarnings && !hasExpenses && !loadingStats && (
            <text x={eW / 2} y="100" textAnchor="middle" fill="var(--mgr-muted)" fontSize="13" fontWeight="600">
              No income or expenses in this period
            </text>
          )}

          {ePoints.map((p) => (
            <text key={`lbl-${p.key}`} x={p.x} y="194" fill="var(--mgr-muted)" fontSize="11" textAnchor="middle">
              {p.label}
            </text>
          ))}
        </svg>
        {!loadingStats && (
          <div className="wz-manager-cash-targets">
            {ePoints.map((point, index) => (
              <button
                key={point.key}
                type="button"
                aria-label={`${point.period}, income ${formatPeso(point.total)}, expenses ${formatPeso(point.expense)}`}
                onPointerEnter={() => setActiveCashPoint(index)}
                onFocus={() => setActiveCashPoint(index)}
                onBlur={() => setActiveCashPoint(null)}
                onClick={() => setActiveCashPoint(index)}
                onKeyDown={(event) => { if (event.key === "Escape") setActiveCashPoint(null); }}
              />
            ))}
          </div>
        )}
        {cashPoint && (
          <div className="wz-manager-cash-tooltip" aria-hidden="true"
            style={{ left: `clamp(0px, ${(cashPoint.x / eW) * 100}% - 76px, 100% - 152px)` }}>
            <strong>{cashPoint.period}</strong>
            <span>Income <b>{formatPeso(cashPoint.total)}</b></span>
            <span>Expenses <b>{formatPeso(cashPoint.expense)}</b></span>
          </div>
        )}
      </div>
    </div>
  );
}
