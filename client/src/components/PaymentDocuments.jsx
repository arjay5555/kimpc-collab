import React, { useState } from "react";
import { getAuthToken } from "../services/api";

export default function PaymentDocuments({ bookingId, history = [] }) {
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const receipts = history.filter((row) => row._id && row.receiptNo && !row.isVoided);
  async function download() {
    setLoading(true);
    setError("");
    try {
      const query = selected ? "payment=" + encodeURIComponent(selected) : "type=invoice";
      const response = await fetch(`/api/applications/${encodeURIComponent(bookingId)}/payment-document?${query}`, {
        headers: { Authorization: "Bearer " + getAuthToken() },
      });
      if (!response.ok || !response.headers.get("Content-Type")?.includes("application/pdf")) throw new Error();
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = selected ? "payment-receipt.pdf" : "rental-invoice.pdf";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError("Could not download this document.");
    } finally {
      setLoading(false);
    }
  }
  return (
    <div className="wz-system-settings-actions">
      <label>Document <select value={selected} onChange={(event) => setSelected(event.target.value)}>
        <option value="">Rental invoice</option>
        {receipts.map((row) => <option key={row._id} value={row._id}>Receipt {row.receiptNo}</option>)}
      </select></label>
      <button type="button" className="wz-btn wz-btn-outline" disabled={loading} onClick={download}>
        {loading ? "Downloading…" : "Download PDF"}
      </button>
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
