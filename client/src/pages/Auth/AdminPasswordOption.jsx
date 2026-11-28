import React from "react";
import "./admin-password-option.css";

export default function AdminPasswordOption({ checked, disabled, onChange }) {
  return (
    <label className="coop-admin-password-option">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span>Yes, I want an administrator to give me a one-time password.</span>
    </label>
  );
}
