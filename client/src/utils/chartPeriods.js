export const CHART_PERIODS = [
  { value: "month", label: "This Month" },
  { value: "eight-months", label: "Last 8 Months" },
  { value: "six-months", label: "Last 6 Months" },
  { value: "year", label: "This Year" },
  { value: "eight-years", label: "Last 8 Years" },
];

const monthName = new Intl.DateTimeFormat("en", { month: "short" });

export function chartPeriod(period, now = new Date()) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const monthCount = period === "eight-months" ? 8 : period === "six-months" ? 6 : month + 1;
  const firstMonth = year * 12 + month - monthCount + 1;
  const weekly = period === "month";
  const yearly = period === "eight-years";
  const count = weekly ? Math.ceil(new Date(year, month + 1, 0).getDate() / 7) : yearly ? 8 : monthCount;
  const labels = Array.from({ length: count }, (_, i) => {
    if (weekly) return `Week ${i + 1}`;
    if (yearly) return String(year - 7 + i);
    return monthName.format(new Date(year, month - monthCount + 1 + i, 1));
  });
  const indexOf = (date) => {
    if (!date || !Number.isFinite(date.getTime()) || date > now) return -1;
    const entryYear = date.getFullYear();
    const entryMonth = date.getMonth();
    if (weekly) return entryYear === year && entryMonth === month ? Math.floor((date.getDate() - 1) / 7) : -1;
    const index = yearly ? entryYear - year + 7 : entryYear * 12 + entryMonth - firstMonth;
    return index >= 0 && index < count ? index : -1;
  };
  return { labels, indexOf };
}
