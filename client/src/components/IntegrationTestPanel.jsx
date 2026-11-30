import React, { useEffect, useRef, useState } from "react";
import { api } from "../services/api";

/**
 * Default / Custom credentials panel with "Test & Save" for one integration.
 *
 * - Custom values only become active after the provider test passes; the server enforces this
 *   by binding activation to the exact tested values and the config version shown here.
 * - Editing any field during or after a test discards that result; a new test is required.
 * - Secret fields start blank. Leaving one blank reuses the saved custom secret on the server.
 */

const POLL_MS = 1500;
const INTERACTIVE_TIMEOUT_MS = 5 * 60 * 1000;

const STATUS_STYLE = {
  passed: { bg: "#f0fdf4", border: "#bbf7d0", color: "#15803d", label: "Passed" },
  failed: { bg: "#fef2f2", border: "#fecaca", color: "#b91c1c", label: "Failed" },
  incomplete: { bg: "#fffbeb", border: "#fde68a", color: "#b45309", label: "Incomplete" },
  pending: { bg: "#eff6ff", border: "#bfdbfe", color: "#1d4ed8", label: "Waiting for you" },
  discarded: { bg: "#f8fafc", border: "#e2e8f0", color: "#475569", label: "Discarded" },
  error: { bg: "#fef2f2", border: "#fecaca", color: "#b91c1c", label: "Error" },
};

const CATEGORY_LABEL = {
  invalid_format: "Invalid field format",
  rejected_credentials: "Credentials rejected",
  missing_permission: "Missing permission",
  callback_mismatch: "Callback URL mismatch",
  resource_unavailable: "Resource unavailable",
  timeout: "Timed out",
  network: "Network failure",
  cancelled: "Cancelled",
  provider_error: "Provider error",
};

function formatDate(value) {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleString();
}

function initialValues(state) {
  const out = {};
  for (const f of state?.fields || []) {
    out[f.name] = !f.secret && state.custom ? state.custom[f.name] || "" : "";
  }
  return out;
}

const btn = (variant, disabled) => ({
  padding: "7px 14px",
  borderRadius: "8px",
  fontSize: "0.8rem",
  fontWeight: 600,
  cursor: disabled ? "not-allowed" : "pointer",
  opacity: disabled ? 0.6 : 1,
  border: variant === "primary" ? "none" : "1px solid #cbd5e1",
  background: variant === "primary" ? "#0f172a" : variant === "danger" ? "#fff1f2" : "#ffffff",
  color: variant === "primary" ? "#ffffff" : variant === "danger" ? "#be123c" : "#334155",
});

export default function IntegrationTestPanel({ state, onStateChange, onReload, authorizeChange }) {
  const providerId = state?.provider;
  const [tab, setTab] = useState(state?.mode === "custom" ? "custom" : "default");
  const [values, setValues] = useState(() => initialValues(state));
  const [reveal, setReveal] = useState({});
  const [fieldErrors, setFieldErrors] = useState({});
  const [busy, setBusy] = useState(""); // "", "testing", "activating", "switching"
  const [outcome, setOutcome] = useState(null); // { status, message, category, checks, delivery, activated }
  const [recaptchaTest, setRecaptchaTest] = useState(null); // { testId, siteKey }

  const revRef = useRef(0);
  const activeTestRef = useRef(null); // { id, rev, values, expectedVersion, kind }
  const pollRef = useRef(null);
  const popupRef = useRef(null);
  const deadlineRef = useRef(0);
  const closedSeenRef = useRef(false);
  const recaptchaBoxRef = useRef(null);
  const mountedRef = useRef(true);

  // Refresh the form when the server state changes (e.g. after activation or reload).
  useEffect(() => {
    if (!activeTestRef.current) setValues(initialValues(state));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.version]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abandonTest("cancelled");
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stopWatching = () => {
    if (pollRef.current) clearInterval(pollRef.current);
    pollRef.current = null;
    if (popupRef.current && !popupRef.current.closed) {
      try {
        popupRef.current.close();
      } catch {
        // ignore
      }
    }
    popupRef.current = null;
  };

  // Tells the server to drop the pending test (it then records the outcome in the audit log).
  function abandonTest(reason) {
    const t = activeTestRef.current;
    activeTestRef.current = null;
    stopWatching();
    if (mountedRef.current) setRecaptchaTest(null);
    if (t) {
      api(`/admin/integrations/${providerId}/tests/${t.id}/cancel`, { method: "POST", body: { reason } }).catch(() => {});
    }
  }

  const finishWithResult = async (test) => {
    const t = activeTestRef.current;
    if (!t || t.id !== test.id) return;
    stopWatching();
    setRecaptchaTest(null);
    activeTestRef.current = null;

    if (t.rev !== revRef.current) {
      setOutcome({ status: "discarded", message: "The fields changed while the test was running, so its result was discarded. Run the test again." });
      setBusy("");
      return;
    }
    const result = test.result || {};
    if (test.status !== "passed") {
      setOutcome({ ...result, status: test.status });
      setBusy("");
      onReload?.();
      return;
    }

    setOutcome({ ...result, status: "passed" });
    setBusy("activating");
    const res = await authorizeChange(`/admin/integrations/${providerId}/activate`, { testId: test.id, values: t.values, expectedVersion: t.expectedVersion }, "Activate " + state.label + " tested credentials");
    if (!mountedRef.current) return;
    setBusy("");
    if (res.ok && res.data?.provider) {
      setOutcome({ ...result, status: "passed", activated: true });
      setValues(initialValues(res.data.provider));
      revRef.current += 1;
      onStateChange?.(res.data.provider);
    } else {
      setOutcome({
        ...result,
        status: "error",
        message: `${result.message || "Test passed."} Activation failed: ${res.data?.error || "unknown error"} The previous settings are still active.`,
      });
      onReload?.();
    }
  };

  const pollOnce = async () => {
    const t = activeTestRef.current;
    if (!t) return;
    const res = await api(`/admin/integrations/${providerId}/tests/${t.id}`, { skipCache: true });
    if (!activeTestRef.current || activeTestRef.current.id !== t.id) return;
    if (!res.ok) {
      if (res.status === 404) {
        activeTestRef.current = null;
        stopWatching();
        setBusy("");
        setOutcome({ status: "incomplete", message: "The test expired before it finished. Verification is incomplete; the current settings were kept." });
      }
      return;
    }
    const test = res.data.test;
    if (test.status !== "pending" && test.status !== "running") {
      finishWithResult(test);
      return;
    }
    if (Date.now() > deadlineRef.current) {
      abandonTest("timeout");
      setBusy("");
      setOutcome({ status: "incomplete", category: "timeout", message: "The interactive test was not completed in time. Verification is incomplete; the current settings were kept." });
      return;
    }
    if (t.kind === "oauth" && popupRef.current?.closed && test.status === "pending") {
      // Give the callback one more poll to land before treating the closed window as a cancel.
      if (closedSeenRef.current) {
        abandonTest("cancelled");
        setBusy("");
        setOutcome({
          status: "incomplete",
          category: "cancelled",
          message: "The Google window was closed before the test finished. If Google showed \"redirect_uri_mismatch\", add the callback URL below to the OAuth client's Authorized redirect URIs. Verification is incomplete; the current settings were kept.",
        });
      }
      closedSeenRef.current = true;
    }
  };

  // The callback page also notifies us directly; poll right away when it does.
  useEffect(() => {
    const onMessage = (event) => {
      if (event.data?.type === "kimpc-integration-test" && event.data.testId === activeTestRef.current?.id) pollOnce();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerId]);

  // Render the reCAPTCHA checkbox with the proposed Site Key.
  useEffect(() => {
    if (!recaptchaTest) return undefined;
    let widgetTimer = null;
    let cancelled = false;
    const render = () => {
      const el = recaptchaBoxRef.current;
      if (cancelled || !el) return;
      if (!window.grecaptcha?.render) {
        widgetTimer = setTimeout(render, 250);
        return;
      }
      el.innerHTML = "";
      const host = document.createElement("div");
      el.appendChild(host);
      try {
        window.grecaptcha.render(host, {
          sitekey: recaptchaTest.siteKey,
          callback: async (token) => {
            const t = activeTestRef.current;
            if (!t || t.id !== recaptchaTest.testId) return;
            const res = await api(`/admin/integrations/${providerId}/tests/${t.id}/recaptcha`, { method: "POST", body: { token } });
            if (res.ok && res.data?.test) finishWithResult(res.data.test);
            else {
              activeTestRef.current = null;
              setRecaptchaTest(null);
              setBusy("");
              setOutcome({ status: "error", message: res.data?.error || "The reCAPTCHA response could not be verified." });
            }
          },
          "expired-callback": () => setOutcome({ status: "pending", message: "The reCAPTCHA response expired. Tick the checkbox again." }),
          "error-callback": () => {
            abandonTest("cancelled");
            setBusy("");
            setOutcome({
              status: "incomplete",
              category: "network",
              message: "reCAPTCHA could not load with this Site Key. Check the key and that this domain is in its allowed domains. Verification is incomplete.",
            });
          },
        });
      } catch (err) {
        abandonTest("cancelled");
        setBusy("");
        setOutcome({ status: "incomplete", message: `reCAPTCHA could not render: ${err.message}. Verification is incomplete.` });
      }
    };
    render();
    return () => {
      cancelled = true;
      if (widgetTimer) clearTimeout(widgetTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recaptchaTest]);

  if (state?.loadError && !state.fields) {
    return (
      <div role="alert" style={{ padding: "18px 24px", fontSize: "0.82rem", color: "#b91c1c" }}>
        {state.loadError}{" "}
        <button type="button" onClick={() => onReload?.()} style={btn("secondary", false)}>
          Retry
        </button>
      </div>
    );
  }

  if (!state || !state.fields) {
    return <div style={{ padding: "18px 24px", fontSize: "0.82rem", color: "#64748b" }}>Loading integration settings…</div>;
  }

  const onFieldChange = (name, value) => {
    revRef.current += 1;
    setValues((p) => ({ ...p, [name]: value }));
    setFieldErrors((p) => ({ ...p, [name]: undefined }));
    if (activeTestRef.current) {
      abandonTest("changed");
      setBusy("");
      setOutcome({ status: "discarded", message: "You edited the settings during the test, so it was stopped. Run Test & Save again." });
    } else if (outcome && !outcome.activated) {
      setOutcome(null); // a result only applies to the values that were tested
    }
  };

  const testAndSave = async () => {
    if (busy) return;
    setBusy("testing");
    setFieldErrors({});
    setOutcome(null);
    const snapshot = { ...values };
    const rev = revRef.current;
    const expectedVersion = state.version;

    // Open the Google window inside the click handler so popup blockers allow it.
    let popup = null;
    if (state.testKind === "oauth") {
      popup = window.open("", `kimpc-oauth-test-${providerId}`, "width=520,height=680");
      if (popup) popup.document.write("<p style='font-family:sans-serif'>Starting Google test…</p>");
    }

    const res = await api(`/admin/integrations/${providerId}/tests`, { method: "POST", body: { values: snapshot, expectedVersion } });
    if (!mountedRef.current) return;
    if (!res.ok) {
      if (popup) popup.close();
      setBusy("");
      if (res.data?.fieldErrors) setFieldErrors(res.data.fieldErrors);
      setOutcome({ status: res.status === 400 ? "failed" : "error", category: res.data?.code === "INVALID_FORMAT" ? "invalid_format" : undefined, message: res.data?.error || "The test could not be started." });
      if (res.status === 409) onReload?.();
      return;
    }
    const test = res.data.test;
    if (rev !== revRef.current) {
      if (popup) popup.close();
      api(`/admin/integrations/${providerId}/tests/${test.id}/cancel`, { method: "POST", body: { reason: "changed" } }).catch(() => {});
      setBusy("");
      setOutcome({ status: "discarded", message: "The fields changed while the test was starting. Run the test again." });
      return;
    }
    activeTestRef.current = { id: test.id, rev, values: snapshot, expectedVersion, kind: state.testKind };

    if (test.status !== "pending") {
      finishWithResult(test);
      return;
    }

    deadlineRef.current = Date.now() + INTERACTIVE_TIMEOUT_MS;
    if (res.data.action?.type === "oauth") {
      if (!popup || popup.closed) {
        abandonTest("cancelled");
        setBusy("");
        setOutcome({ status: "incomplete", category: "cancelled", message: "The browser blocked the Google window. Allow pop-ups for this site and try again." });
        return;
      }
      popup.location.href = res.data.action.authUrl;
      popupRef.current = popup;
      closedSeenRef.current = false;
      setOutcome({ status: "pending", message: "Complete the Google sign-in in the new window. This page will update when Google returns." });
      pollRef.current = setInterval(pollOnce, POLL_MS);
    } else if (res.data.action?.type === "recaptcha") {
      setOutcome({ status: "pending", message: "Tick the reCAPTCHA checkbox below to generate a fresh response with the proposed Site Key." });
      setRecaptchaTest({ testId: test.id, siteKey: res.data.action.siteKey });
    }
  };

  const cancelTest = () => {
    abandonTest("cancelled");
    setBusy("");
    setOutcome({ status: "incomplete", category: "cancelled", message: "Test cancelled. Verification is incomplete; the current settings were kept." });
  };

  const useDefault = async () => {
    if (busy) return;
    if (!window.confirm(`Switch ${state.label} back to the default server configuration?`)) return;
    abandonTest("cancelled");
    setBusy("switching");
    const res = await authorizeChange(`/admin/integrations/${providerId}/use-default`, { expectedVersion: state.version }, "Restore " + state.label + " defaults");
    if (!mountedRef.current) return;
    setBusy("");
    if (res.ok && res.data?.provider) {
      setOutcome({ status: "passed", activated: true, message: res.data.message });
      onStateChange?.(res.data.provider);
      setTab("default");
    } else {
      setOutcome({ status: "error", message: res.data?.error || "Could not switch to the default configuration." });
      if (res.status === 409) onReload?.();
    }
  };

  const testing = busy === "testing" && Boolean(activeTestRef.current);
  const lastTest = state.lastTest;
  const lastTestStyle = STATUS_STYLE[lastTest?.status] || STATUS_STYLE.discarded;
  const resultStyle = outcome ? STATUS_STYLE[outcome.status] || STATUS_STYLE.error : null;
  const callbackField = state.fields.find((f) => f.name === "redirectUri");

  return (
    <div style={{ background: "#f8fafc", padding: "18px 24px", borderTop: "1px solid #f1f5f9" }}>
      {/* Active configuration summary */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "8px 18px", alignItems: "center", marginBottom: "14px", fontSize: "0.78rem", color: "#475569" }}>
        <span
          style={{
            fontWeight: 800,
            padding: "2px 9px",
            borderRadius: "999px",
            background: state.mode === "custom" ? "#dcfce7" : "#e2e8f0",
            color: state.mode === "custom" ? "#15803d" : "#334155",
          }}
        >
          Active: {state.mode === "custom" ? "Custom" : "Default"}
        </span>
        {state.activatedAt && (
          <span>
            Since {formatDate(state.activatedAt)}
            {state.activatedBy ? ` by ${state.activatedBy}` : ""}
          </span>
        )}
        <span>
          Last successful test:{" "}
          <strong style={{ color: "#0f172a" }}>
            {state.lastSuccessAt
              ? formatDate(state.lastSuccessAt)
              : state.mode === "custom" && state.migratedFromLegacy
              ? "never (saved before Test & Save existed)"
              : state.mode === "custom"
              ? "unknown"
              : "n/a (default)"}
          </strong>
        </span>
        {lastTest && (
          <span title={lastTest.message}>
            Latest test:{" "}
            <strong style={{ color: lastTestStyle.color }}>{lastTestStyle.label}</strong>
            {lastTest.category && lastTest.category !== "ok" ? ` (${CATEGORY_LABEL[lastTest.category] || lastTest.category})` : ""} ·{" "}
            {formatDate(lastTest.testedAt)}
          </span>
        )}
      </div>
      {state.customUnreadable && (
        <div style={{ marginBottom: "12px", fontSize: "0.78rem", color: "#b45309" }}>
          The saved custom settings cannot be decrypted (the server encryption key changed), so the default configuration is in use. Enter and test the custom values again.
        </div>
      )}

      {/* Default / Custom selector */}
      <div role="tablist" style={{ display: "inline-flex", border: "1px solid #cbd5e1", borderRadius: "8px", overflow: "hidden", marginBottom: "14px" }}>
        {["default", "custom"].map((m) => (
          <button
            key={m}
            type="button"
            role="tab"
            aria-selected={tab === m}
            onClick={() => setTab(m)}
            style={{
              padding: "6px 16px",
              fontSize: "0.8rem",
              fontWeight: 700,
              border: "none",
              cursor: "pointer",
              background: tab === m ? "#0f172a" : "#ffffff",
              color: tab === m ? "#ffffff" : "#334155",
            }}
          >
            {m === "default" ? "Default" : "Custom"}
          </button>
        ))}
      </div>

      {tab === "default" ? (
        <div>
          <p style={{ fontSize: "0.78rem", color: "#64748b", margin: "0 0 10px" }}>
            Default uses the configuration from the server environment (.env). Values are masked.
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "8px 16px", marginBottom: "12px" }}>
            {state.fields.map((f) => (
              <div key={f.name} style={{ fontSize: "0.78rem" }}>
                <div style={{ fontWeight: 700, color: "#475569" }}>{f.label}</div>
                <div style={{ fontFamily: "monospace", color: "#0f172a", wordBreak: "break-all" }}>{state.defaults[f.name] || <em style={{ color: "#b45309" }}>not set</em>}</div>
              </div>
            ))}
          </div>
          {!state.defaultsConfigured && (
            <div style={{ fontSize: "0.78rem", color: "#b45309", marginBottom: "10px" }}>Some required default values are missing from the server environment.</div>
          )}
          {state.mode === "custom" ? (
            <button type="button" onClick={useDefault} disabled={Boolean(busy)} style={btn("danger", Boolean(busy))}>
              {busy === "switching" ? "Switching…" : "Use Default"}
            </button>
          ) : (
            <span style={{ fontSize: "0.78rem", color: "#15803d", fontWeight: 600 }}>Default is active.</span>
          )}
        </div>
      ) : (
        <div>
          <p style={{ fontSize: "0.78rem", color: "#64748b", margin: "0 0 10px" }}>
            <strong>What the test does:</strong> {state.testSummary} The current {state.mode} settings stay active until the test passes.
          </p>
          {callbackField && (
            <p style={{ fontSize: "0.76rem", color: "#64748b", margin: "0 0 10px" }}>
              Register the callback URL exactly as entered below under <em>Authorized redirect URIs</em> of the OAuth client in Google Cloud Console.
            </p>
          )}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "12px" }}>
            {state.fields.map((f) => {
              const inputId = `int-${providerId}-${f.name}`;
              const savedHint = f.secret && f.hasCustomValue ? `Saved ${state.custom?.[f.name] || ""}, leave blank to keep` : "";
              const placeholder = savedHint || (f.name === "redirectUri" ? state.defaults[f.name] : f.required ? "Required" : "Optional");
              return (
                <div key={f.name}>
                  <label htmlFor={inputId} style={{ fontSize: "0.75rem", fontWeight: 700, color: "#475569", display: "block", marginBottom: "4px" }}>
                    {f.label}
                    {f.required ? "" : " (optional)"}
                  </label>
                  <div style={{ display: "flex", gap: "6px" }}>
                    <input
                      id={inputId}
                      type={f.secret && !reveal[f.name] ? "password" : "text"}
                      autoComplete={f.secret ? "new-password" : "off"}
                      spellCheck="false"
                      data-lpignore="true"
                      data-1p-ignore="true"
                      data-bwignore="true"
                      className="wz-form-input"
                      style={{ fontSize: "0.82rem", background: "#ffffff", flex: 1, borderColor: fieldErrors[f.name] ? "#f87171" : undefined }}
                      placeholder={placeholder}
                      value={values[f.name] ?? ""}
                      aria-invalid={Boolean(fieldErrors[f.name])}
                      aria-describedby={fieldErrors[f.name] ? `${inputId}-err` : undefined}
                      onChange={(e) => onFieldChange(f.name, e.target.value)}
                    />
                    {f.secret && (
                      <button
                        type="button"
                        onClick={() => setReveal((p) => ({ ...p, [f.name]: !p[f.name] }))}
                        aria-label={reveal[f.name] ? `Hide ${f.label}` : `Show ${f.label}`}
                        style={{ ...btn("secondary", false), padding: "0 10px" }}
                      >
                        {reveal[f.name] ? "Hide" : "Show"}
                      </button>
                    )}
                  </div>
                  {fieldErrors[f.name] && (
                    <div id={`${inputId}-err`} style={{ fontSize: "0.74rem", color: "#b91c1c", marginTop: "4px" }}>
                      {fieldErrors[f.name]}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {fieldErrors._form && <div style={{ fontSize: "0.76rem", color: "#b91c1c", marginTop: "8px" }}>{fieldErrors._form}</div>}

          <div style={{ display: "flex", gap: "10px", marginTop: "14px", flexWrap: "wrap" }}>
            <button type="button" onClick={testAndSave} disabled={Boolean(busy)} aria-busy={Boolean(busy)} style={btn("primary", Boolean(busy))}>
              {busy === "testing" ? "Testing…" : busy === "activating" ? "Activating…" : "Test & Save Custom Settings"}
            </button>
            {testing && (
              <button type="button" onClick={cancelTest} style={btn("secondary", false)}>
                Cancel test
              </button>
            )}
            {state.mode === "custom" && (
              <button type="button" onClick={useDefault} disabled={Boolean(busy)} style={btn("danger", Boolean(busy))}>
                {busy === "switching" ? "Switching…" : "Use Default"}
              </button>
            )}
          </div>

          {recaptchaTest && <div ref={recaptchaBoxRef} style={{ marginTop: "12px" }} />}
        </div>
      )}

      {outcome && (
        <div
          role="status"
          aria-live="polite"
          style={{
            marginTop: "14px",
            padding: "10px 12px",
            borderRadius: "8px",
            background: resultStyle.bg,
            border: `1px solid ${resultStyle.border}`,
            fontSize: "0.8rem",
            color: "#0f172a",
          }}
        >
          <div style={{ fontWeight: 800, color: resultStyle.color, marginBottom: "4px" }}>
            {outcome.activated ? "Saved and active" : resultStyle.label}
            {outcome.category && outcome.category !== "ok" && CATEGORY_LABEL[outcome.category] ? ` · ${CATEGORY_LABEL[outcome.category]}` : ""}
          </div>
          <div style={{ lineHeight: 1.45 }}>{outcome.message}</div>
          {outcome.delivery === "accepted" && (
            <div style={{ marginTop: "6px", color: "#475569" }}>
              <strong>Accepted by provider.</strong> Delivery is not confirmed by the provider; check that it arrived.
            </div>
          )}
          {outcome.delivery === "no_subscription" && (
            <div style={{ marginTop: "6px", color: "#b45309" }}>
              <strong>Not delivered:</strong> no subscribed browser for your account in this app.
            </div>
          )}
          {Array.isArray(outcome.checks) && outcome.checks.length > 0 && (
            <ul style={{ margin: "8px 0 0", paddingLeft: "18px", color: "#334155" }}>
              {outcome.checks.map((c, i) => (
                <li key={i}>
                  <span style={{ color: c.ok ? "#15803d" : "#b91c1c", fontWeight: 700 }}>{c.ok ? "✓" : "✗"}</span> {c.name}
                  {c.detail ? `: ${c.detail}` : ""}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
