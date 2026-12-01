import { getAuthToken } from "../services/api";

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadReportCsv({ title, scope, headers, rows, totals, sections }) {
  const cell = (value) => {
    if (typeof value === "number") return String(value);
    const text = String(value ?? "");
    const safe = /^[\s]*[=+\-@]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const tables = sections || [{ headers, rows }];
  const lines = [[title], ...scope.map((line) => [line]), [],
    ...tables.flatMap((table) => [...(table.title ? [[table.title]] : []), table.headers, ...table.rows, []]),
    ...(totals?.length ? [["Summary", "Amount (PHP)"], ...totals] : [])];
  const csv = lines.map((row) => row.map(cell).join(",")).join("\r\n");
  download(new Blob(["\ufeff", csv], { type: "text/csv;charset=utf-8" }), `${title}.csv`);
}

export async function downloadReportPdf(report, preview = false) {
  const response = await fetch("/api/admin/reports/pdf-exports", {
    method: "POST",
    headers: { Authorization: "Bearer " + getAuthToken(), "Content-Type": "application/json" },
    body: JSON.stringify(report),
  });
  if (!response.ok || !response.headers.get("Content-Type")?.includes("application/pdf")) {
    const error = await response.json().catch(() => null);
    throw new Error(error?.error || "Could not download the PDF.");
  }
  const pdf = await response.blob();
  if (preview) return pdf;
  download(pdf, `${report.title}.pdf`);
}
