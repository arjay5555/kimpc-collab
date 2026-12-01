import React, { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { api } from "../../services/api";
import "../../styles/login-premium.css";

export default function ActivateAccount() {
  const { hash } = useLocation();
  const token = new URLSearchParams(hash.slice(1)).get("token");
  const [email, setEmail] = useState("");
  const [feedback, setFeedback] = useState({});
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const awaitingConfirmation = token && !confirmed && !feedback.error;

  async function submit(event) {
    event.preventDefault();
    const path = awaitingConfirmation ? "/account-activations" : "/account-activation-emails";
    setBusy(true);
    const result = await api(path, { method: "POST", body: awaitingConfirmation ? { token } : { email } });
    setBusy(false);
    if (!result.ok) {
      setFeedback({ error: result.data?.error || "Could not process your request. Try again." });
      return;
    }
    if (awaitingConfirmation) {
      setConfirmed(true);
      setFeedback({ message: result.data.active
        ? "Your email is confirmed and your account is active. You can now sign in."
        : "Your email is confirmed. An administrator must approve your account before you can sign in." });
    } else {
      setFeedback({ message: result.data.message, resend: true });
    }
  }

  return (
    <div className="coop-login-page coop-premium" style={{ minHeight: "100dvh", display: "grid", placeItems: "center", padding: 16 }}>
      <main className="coop-login-card" style={{ width: "min(100%, 460px)" }}>
        <h1 className="coop-login-headline">Activate your account</h1>
        {feedback.error && <p role="alert" className="form-feedback error">{feedback.error}</p>}
        {feedback.message && <p role="status" className="coop-auth-subtext">{feedback.message}</p>}
        {!confirmed && !feedback.resend && (
          <form className="coop-login-form" onSubmit={submit}>
            {awaitingConfirmation ? (
              <p className="coop-auth-subtext">Confirm your email address to continue.</p>
            ) : (
              <label className="coop-field-label" htmlFor="activation-email">Registered email
                <input id="activation-email" className="coop-pill-input" type="email" autoComplete="email"
                  value={email} onChange={(event) => setEmail(event.target.value)} required />
              </label>
            )}
            <button className="btn-coop-harvest" type="submit" disabled={busy}>
              {busy ? "Please wait…" : awaitingConfirmation ? "Confirm email" : "Send activation email"}
            </button>
          </form>
        )}
        <p className="coop-card-footer"><Link className="coop-join-link" to="/login">Return to sign in</Link></p>
      </main>
    </div>
  );
}
