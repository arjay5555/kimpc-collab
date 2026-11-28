import React, { useEffect, useState } from "react";
import { api } from "../../services/api";

const sections = [
  ["Payment methods", [["cashEnabled", "Accept cash"], ["managerRecording", "Allow managers to record payments manually"]]],
  ["Payment rules", [["fullPayment", "Require full payment"], ["partialPayments", "Allow installments after down payment"],
    ["downPaymentType", "Down payment type", { percent: "Percentage", fixed: "Fixed amount (PHP)" }],
    ["downPayment", "Minimum down payment"], ["dueDaysBefore", "Days before rental start that payment is due", 365, 1],
    ["latePaymentFee", "One-time late payment fee (PHP)"], ["securityDeposit", "Security deposit (PHP)"]]],
  ["Refunds", [["refundsEnabled", "Allow refunds"], ["adminRefundApproval", "Require an admin to approve and record refunds"],
    ["cancellationFee", "Default cancellation fee (PHP)"], ["refundPolicy", "Refund policy", "textarea"]]],
  ["Receipts and invoices", [["receiptPrefix", "Receipt number prefix", "prefix"], ["autoReceipt", "Generate a receipt when a payment is recorded"],
    ["businessName", "Business name", "text"], ["contact", "Business contact details", "textarea"],
    ["receiptFooter", "Receipt footer", "textarea"], ["terms", "Payment terms", "textarea"]]],
  ["Currency and tax", [["taxRate", "Tax rate (%)", 100], ["taxInclusive", "Rental prices already include tax"],
    ["rounding", "Round rental charges to", { cent: "Nearest centavo", peso: "Nearest peso" }]]],
  ["Payment notifications", [["confirmationAlerts", "Payment confirmations"], ["dueAlerts", "Payment due reminders"],
    ["overdueAlerts", "Overdue payment reminders"], ["refundAlerts", "Refund status updates"]]],
];

export default function PaymentSettings() {
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    api("/admin/payment-settings", { skipCache: true }).then(({ ok, data }) => {
      if (!active) return;
      if (ok && typeof data?.cashEnabled === "boolean") { setDraft(data); setSaved(data); }
      else setFeedback({ error: true, text: data?.error || "Could not load payment settings." });
    });
    return () => { active = false; };
  }, [attempt]);
  const dirty = Boolean(saved && Object.keys(saved).some((key) => saved[key] !== draft[key]));
  const update = (key, value) => setDraft((current) => ({ ...current, [key]: value }));

  async function save(event) {
    event.preventDefault();
    if (!dirty || saving) return;
    if (draft.downPaymentType === "percent" && Number(draft.downPayment) > 100) {
      return setFeedback({ error: true, text: "The down payment percentage must be 100 or less." });
    }
    if (!window.confirm("Apply these payment rules to the rental system?")) return;
    setSaving(true);
    const body = Object.fromEntries(Object.entries(draft).map(([key, value]) => [
      key, typeof saved[key] === "number" ? Number(value) : value,
    ]));
    const { ok, data } = await api("/admin/payment-settings", { method: "PUT", body });
    if (ok) { setSaved(data); setDraft(data); }
    setFeedback({ error: !ok, text: ok ? "Payment settings saved." : data?.error || "Could not save payment settings." });
    setSaving(false);
  }

  if (!draft) return feedback ? (
    <section className="wz-org-settings"><p role="alert">{feedback.text}</p>
      <button type="button" className="wz-org-secondary" onClick={() => { setFeedback(null); setAttempt(attempt + 1); }}>Try again</button>
    </section>
  ) : <section className="wz-org-settings">
    <div className="wz-org-section"><p role="status">Loading payment settings…</p></div>
  </section>;

  return (
    <form className="wz-org-settings" onSubmit={save}>
      {sections.map(([heading, fields]) => (
        <section className="wz-org-section" key={heading}>
          <header><h2>{heading}</h2>
            {heading === "Payment methods" && <p>Cash is the default method for manual payments.</p>}
            {heading === "Payment rules" && <p>A rental is fully paid when the recorded balance reaches zero. Tax, due dates and fees are saved with new bookings.</p>}
            {heading === "Currency and tax" && <p>All amounts use Philippine Peso (PHP).</p>}
            {heading === "Receipts and invoices" && <p>Numbers use the prefix, year, booking ID, and payment sequence.</p>}
          </header>
          <fieldset className="wz-org-fields" aria-label={heading} disabled={saving}>
            {fields.map(([key, label, type, step]) => {
              const value = draft[key];
              const id = "payment-setting-" + key;
              if (typeof value === "boolean") return <label key={key} className="wz-admin-preference">
                <strong>{label}</strong><input type="checkbox" checked={value} onChange={(event) => update(key, event.target.checked)} />
              </label>;
              const props = { id, className: "wz-form-input", value, onChange: (event) => update(key, event.target.value) };
              return <div key={key} className="wz-form-group">
                <label className="wz-form-label" htmlFor={id}>{label}</label>
                {type === "textarea" ? <textarea {...props} rows={3} maxLength={2000} /> :
                  type && typeof type === "object" ? <select {...props}>{Object.entries(type).map(([code, text]) =>
                    <option key={code} value={code}>{text}</option>)}</select> :
                  typeof saved[key] === "number" ? <input {...props} type="number" required min="0" max={type ?? 10000000} step={step ?? ".01"} /> :
                  <input {...props} required={type === "prefix"} maxLength={type === "prefix" ? 12 : 2000} pattern={type === "prefix" ? "[A-Za-z0-9\\-]{1,12}" : undefined} />}
              </div>;
            })}
          </fieldset>
        </section>
      ))}
      <div className="wz-org-actions">
        <p role={feedback?.error ? "alert" : "status"}>{feedback?.text || (dirty ? "You have unsaved changes." : "Payment settings are up to date.")}</p>
        <div>
          <button type="button" className="wz-org-secondary" disabled={!dirty || saving} onClick={() => { setDraft(saved); setFeedback(null); }}>Reset changes</button>
          <button type="submit" className="wz-btn-submit" disabled={!dirty || saving}>{saving ? "Saving…" : "Save changes"}</button>
        </div>
      </div>
    </form>
  );
}
