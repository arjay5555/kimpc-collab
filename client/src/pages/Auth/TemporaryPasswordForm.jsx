import React, { useState } from "react";
import { Link } from "react-router-dom";

export default function TemporaryPasswordForm({ session, onComplete }) {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const newPassword = password.trim();
    if (newPassword.length < 8 || new TextEncoder().encode(newPassword).length > 72) {
      setError("Use 8 to 72 characters.");
      return;
    }
    if (!/[A-Za-z]/.test(newPassword) || !/\d/.test(newPassword)) {
      setError("Include at least one letter and one number.");
      return;
    }
    if (newPassword !== confirmation.trim()) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const result = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + session.token },
        body: JSON.stringify({ currentPassword: session.password, newPassword, confirmPassword: confirmation.trim() }),
      });
      const data = await result.json();
      if (!result.ok) {
        setError(result.status === 401 ? "This password change session has expired. Request another password reset." : data.error);
        return;
      }
      onComplete();
    } catch {
      setError("Could not save your password. Check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="coop-login-page coop-premium" style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 16 }}>
      <main className="coop-login-card" style={{ width: "min(100%, 440px)" }}>
        <h1 className="coop-login-headline">Set a new password</h1>
        <p className="coop-auth-subtext">Choose a new password before opening your account.</p>
        <form className="coop-login-form" onSubmit={submit}>
          <label className="coop-field-label" htmlFor="forced-new-password">New password</label>
          <input id="forced-new-password" className="coop-pill-input" type="password" autoComplete="new-password"
            value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} required />
          <label className="coop-field-label" htmlFor="forced-confirm-password">Confirm new password</label>
          <input id="forced-confirm-password" className="coop-pill-input" type="password" autoComplete="new-password"
            value={confirmation} onChange={(event) => setConfirmation(event.target.value)} minLength={8} required />
          {error && <p role="alert">{error}</p>}
          <button className="btn-coop-harvest" type="submit" disabled={submitting}>{submitting ? "Saving…" : "Save new password"}</button>
          <Link to="/forgot-password">Request a reset link</Link>
        </form>
      </main>
    </div>
  );
}
