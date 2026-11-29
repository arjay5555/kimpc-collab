import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./report-paper-preview.css";

const sizes = { LETTER: "Letter", A4: "A4", LEGAL: "Legal" };
// Paper dimensions in inches (portrait).
const dimensions = { LETTER: [8.5, 11], A4: [8.27, 11.69], LEGAL: [8.5, 14] };
const DPI = 96;
const MARGIN = 0.5 * DPI;

export function ReportPaperSize({ value, onChange }) {
  return (
    <label className="wz-paper-size">
      Paper size
      <select className="wz-rpt-control" value={value} onChange={(event) => onChange(event.target.value)}>
        {Object.entries(sizes).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </label>
  );
}

export function ReportViewToggle({ value, onChange }) {
  return (
    <div className="wz-paper-view-toggle" role="group" aria-label="Report view">
      {[["table", "Table"], ["paper", "Paper"]].map(([id, label]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>{label}</button>
      ))}
    </div>
  );
}

function generatedNow() {
  return new Date().toLocaleString("en-PH", {
    timeZone: "Asia/Manila", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

function Letterhead({ title, scope }) {
  return (
    <header className="wz-sheet-head">
      <img src="/api/public/system-logo" alt="" />
      <div>
        <strong>KALILANGAN IRRIGATORS MULTI-PURPOSE COOPERATIVE</strong>
        <span>Kimagting, Ninoy Aquino, Kalilangan, Bukidnon</span>
        <h3>{title.replace(/^KIMPC\s+/i, "").toUpperCase()}</h3>
        {scope.map((line) => <p key={line}>{line}</p>)}
      </div>
    </header>
  );
}

function Summary({ totals }) {
  if (!totals?.length) return null;
  return (
    <section className="wz-sheet-summary" aria-label="Summary">
      {totals.map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}
    </section>
  );
}

function Signatures({ preparedBy, preparedRole }) {
  return (
    <section className="wz-sheet-sign">
      <div><span>Prepared by:</span><b>{preparedBy || " "}</b><small>{preparedRole}</small></div>
      <div><span>Checked by:</span><b> </b><small>Bookkeeper / Treasurer</small></div>
      <div><span>Noted by:</span><b> </b><small>General Manager / Chairperson</small></div>
    </section>
  );
}

function Footer({ page, total, generatedAt, preparedBy }) {
  return (
    <footer className="wz-sheet-foot">
      <span>Generated: {generatedAt}{preparedBy ? ` | By: ${preparedBy}` : ""}</span>
      <span>Page {page} of {total}</span>
      <span>KIMPC Machinery Rental System</span>
    </footer>
  );
}

function Table({ headers, rows, align, rowRefs }) {
  return (
    <table className="wz-sheet-table">
      <thead><tr>{headers.map((label, i) => <th key={label} className={align[i]}>{label}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => (
        <tr key={index} ref={rowRefs ? (node) => { rowRefs.current[index] = node; } : undefined}>
          {row.map((value, i) => <td key={i} className={align[i]}>{value === "" || value == null ? "—" : value}</td>)}
        </tr>
      ))}</tbody>
    </table>
  );
}

/**
 * Renders a report as real printable sheets (Letter, A4 or Legal) with a
 * letterhead, summary, page footer and signature block. `rows` must already
 * be formatted strings; `numeric[i]` right-aligns column i.
 */
export default function ReportPaperView({
  title, scope = [], headers, rows, totals, numeric = [], paperSize, orientation: requestedOrientation,
  onOrientationChange, preparedBy, preparedRole, emptyText = "No matching records.",
}) {
  const orientation = requestedOrientation || (headers.length > 6 ? "landscape" : "portrait");
  const [portraitW, portraitH] = dimensions[paperSize] || dimensions.A4;
  const [widthIn, heightIn] = orientation === "landscape" ? [portraitH, portraitW] : [portraitW, portraitH];
  const width = widthIn * DPI;
  const height = heightIn * DPI;
  const align = headers.map((_, i) => (numeric[i] ? "num" : ""));

  const stage = useRef(null);
  const measure = useRef({});
  const rowRefs = useRef([]);
  const [pages, setPages] = useState([[0, rows.length]]);
  const [zoom, setZoom] = useState(1);
  const [printing, setPrinting] = useState(false);
  const [generatedAt] = useState(generatedNow);

  // Split rows into pages using the real rendered height of every row.
  useLayoutEffect(() => {
    const m = measure.current;
    if (!m.head || !m.foot) return;
    const h = (node) => node?.getBoundingClientRect().height || 0;
    const body = height - MARGIN * 2 - h(m.head) - h(m.foot) - 24;
    const thead = h(m.thead);
    const sign = h(m.sign) + 16;
    const next = [];
    let start = 0;
    let used = h(m.summary) + thead;
    for (let i = 0; i < rows.length; i++) {
      const rowHeight = h(rowRefs.current[i]);
      if (used + rowHeight > body && i > start) {
        next.push([start, i]);
        start = i;
        used = thead;
      }
      used += rowHeight;
    }
    next.push([start, rows.length]);
    if (used + sign > body) next.push([rows.length, rows.length]);
    setPages((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
  });

  useEffect(() => {
    const node = stage.current;
    if (!node) return undefined;
    const fit = () => setZoom(Math.min(1, (node.clientWidth - 32) / width));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => observer.disconnect();
  }, [width]);

  useEffect(() => {
    if (!printing) return undefined;
    const done = () => setPrinting(false);
    window.addEventListener("afterprint", done);
    const timer = setTimeout(() => window.print(), 50);
    return () => { clearTimeout(timer); window.removeEventListener("afterprint", done); };
  }, [printing]);

  const sheets = (
    <div className="wz-sheets" style={printing ? undefined : { zoom }}>
      {pages.map(([from, to], index) => {
        const first = index === 0;
        const last = index === pages.length - 1;
        return (
          <article key={index} className="wz-sheet" style={{ width, height, padding: MARGIN }}
            aria-label={`Page ${index + 1} of ${pages.length}`}>
            <Letterhead title={title} scope={scope} />
            <div className="wz-sheet-body">
              {first && <Summary totals={totals} />}
              {first && !rows.length && <p className="wz-sheet-empty">{emptyText}</p>}
              {to > from && <Table headers={headers} rows={rows.slice(from, to)} align={align} />}
              {last && <Signatures preparedBy={preparedBy} preparedRole={preparedRole} />}
            </div>
            <Footer page={index + 1} total={pages.length} generatedAt={generatedAt} preparedBy={preparedBy} />
          </article>
        );
      })}
    </div>
  );

  return (
    <section className="wz-paper-view" aria-label="Report paper preview">
      <style>{`@media print { @page { size: ${widthIn}in ${heightIn}in; margin: 0; } }`}</style>
      <div className="wz-paper-toolbar">
        <span>{sizes[paperSize]} · {orientation === "landscape" ? "Landscape" : "Portrait"} · {pages.length} {pages.length === 1 ? "page" : "pages"}</span>
        <div>
          {onOrientationChange && (
            <label className="wz-paper-size">Orientation
              <select className="wz-rpt-control" value={orientation} onChange={(event) => onOrientationChange(event.target.value)}>
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            </label>
          )}
          <button type="button" className="wz-rpt-export-btn" onClick={() => setPrinting(true)}>Print</button>
        </div>
      </div>
      <div className="wz-paper-stage" ref={stage}>{!printing && sheets}</div>

      {/* Hidden copy used only to measure row heights at the real paper width. */}
      <div className="wz-sheet wz-sheet-measure" aria-hidden="true" style={{ width, padding: MARGIN }}>
        <div ref={(node) => { measure.current.head = node; }}><Letterhead title={title} scope={scope} /></div>
        <div ref={(node) => { measure.current.summary = node; }}><Summary totals={totals} /></div>
        <table className="wz-sheet-table">
          <thead ref={(node) => { measure.current.thead = node; }}><tr>{headers.map((label, i) => <th key={label} className={align[i]}>{label}</th>)}</tr></thead>
        </table>
        <Table headers={headers} rows={rows} align={align} rowRefs={rowRefs} />
        <div ref={(node) => { measure.current.sign = node; }}><Signatures preparedBy={preparedBy} preparedRole={preparedRole} /></div>
        <div ref={(node) => { measure.current.foot = node; }}><Footer page={1} total={1} generatedAt={generatedAt} preparedBy={preparedBy} /></div>
      </div>

      {printing && createPortal(<div className="wz-paper-print">{sheets}</div>, document.body)}
    </section>
  );
}
