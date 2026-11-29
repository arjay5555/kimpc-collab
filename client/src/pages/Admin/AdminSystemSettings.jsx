import React, { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import AdminSidebar from "../../components/AdminSidebar";
import AdminTopbar from "../../components/AdminTopbar";
import OrganizationWebsiteSettings from "./OrganizationWebsiteSettings";
import PaymentSettings from "./PaymentSettings";
import { api } from "../../services/api";
import { systemSettingsBase, systemSettingsPages } from "./systemSettingsPages";
import "../../styles/admin-kimpc.css";
import "./admin-settings.css";

function SettingsForm({ page }) {
  const toggles = page.toggles;
  const endpoint = toggles ? "/admin/settings" : "/admin/system-settings/content";
  const [fields, setFields] = useState(null);
  const [saved, setSaved] = useState({});
  const [draft, setDraft] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    api(endpoint, { skipCache: true }).then(({ ok, data }) => {
      if (!active) return;
      const definitions = toggles || data?.sections?.[page.id];
      if (ok && Array.isArray(definitions)) {
        const values = Object.fromEntries(definitions.map(([key]) => [
          key, toggles ? data[key] === true : data.values?.[page.id]?.[key] || "",
        ]));
        setFields(definitions);
        setSaved(values);
        setDraft(values);
      } else {
        setFeedback({ error: true, text: "Settings could not be loaded." });
      }
      setLoading(false);
    });
    return () => { active = false; };
  }, [endpoint, page.id, toggles, attempt]);

  const dirty = Object.keys(draft).some((key) => draft[key] !== saved[key]);
  const submit = async (event) => {
    event.preventDefault();
    if (!dirty || saving) return;
    if (!window.confirm(toggles ? "Apply these changes for all users?" : "Publish these changes to the public sign-in page?")) return;
    setSaving(true);
    setFeedback(null);
    const body = toggles ? Object.fromEntries(Object.entries(draft).filter(([key, value]) => value !== saved[key])) : draft;
    const { ok, data } = await api(toggles ? endpoint : endpoint + "/" + page.id, { method: "PUT", body });
    if (ok) {
      const values = toggles ? draft : data.value;
      setSaved(values);
      setDraft(values);
    }
    setFeedback({ error: !ok, text: ok ? "Changes saved." : data?.error || "Changes could not be saved." });
    setSaving(false);
  };

  if (loading) return <p role="status">Loading settings…</p>;
  if (!fields) return (
    <>
      <p role="alert">{feedback?.text}</p>
      <button type="button" onClick={() => { setLoading(true); setAttempt((count) => count + 1); }}>Try again</button>
    </>
  );

  return (
    <form onSubmit={submit}>
      <fieldset disabled={saving} className="wz-system-settings-fields">
        <legend>{toggles ? "System controls" : "Public display"}</legend>
        {!toggles && <p>Leave a field blank to use the existing sign-in display where available.</p>}
        {fields.map(([key, label, limit, type]) => {
          const id = "system-setting-" + key;
          const props = { id, value: draft[key], maxLength: limit, className: "wz-form-input",
            onChange: (event) => setDraft({ ...draft, [key]: event.target.value }) };
          return toggles ? (
            <label className="wz-admin-preference" key={key}>
              <span><strong>{label}</strong><small>{limit}</small></span>
              <input type="checkbox" checked={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.checked })} />
            </label>
          ) : (
            <div className="wz-form-group" key={key}>
              <label className="wz-form-label" htmlFor={id}>{label}</label>
              {type === "textarea" ? <textarea {...props} rows={3} /> :
                <input {...props} type={type || "text"} pattern={type === "url" ? "https://[^?#]+" :
                  type === "tel" ? String.raw`\+?[0-9 \(\)\-]{5,39}` : undefined} />}
              {type === "url" && <small>Use a public HTTPS image URL without query parameters.</small>}
            </div>
          );
        })}
        <div className="wz-system-settings-actions">
          <button type="submit" className="wz-btn-submit" disabled={!dirty || saving}>{saving ? "Saving…" : "Save changes"}</button>
          <button type="button" disabled={!dirty || saving} onClick={() => { setDraft(saved); setFeedback(null); }}>Reset changes</button>
        </div>
      </fieldset>
      {feedback && <p role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}
    </form>
  );
}

export default function AdminSystemSettings() {
  const { section } = useParams();
  const page = systemSettingsPages.find(({ id }) => id === section);
  if (!page) return <Navigate replace to={systemSettingsBase + "/organization"} />;
  if (page.id === "branding" || page.id === "website") return <Navigate replace to={systemSettingsBase + "/organization"} />;
  if (page.id === "notifications" || page.id === "security") return <Navigate replace to="/admin/integrations" />;
  const isContent = page.id === "organization";

  return (
    <div className="wz-dashboard-container">
      <AdminSidebar />
      <main className="wz-content-wrapper">
        <AdminTopbar title={isContent ? "Organization & Website" : page.label}
          subtitle={isContent ? "Manage your cooperative identity and public sign-in content." : page.description} />
        <div className={`wz-admin-settings-panel wz-system-settings-panel${isContent || page.id === "payment" ? " wz-org-panel" : ""}`}>
          {isContent && <OrganizationWebsiteSettings />}
          {page.id === "payment" && <PaymentSettings />}
          {!isContent && page.id !== "payment" && (
            <section className="wz-set-card wz-admin-settings-notifications">
              <SettingsForm key={page.id} page={page} />
            </section>
          )}
          {page.unavailable && (
            <section className="wz-set-card wz-admin-settings-notifications">
              <h2>Configuration availability</h2>
              <p>{page.unavailable}</p>
              {page.links?.map(([label, to]) => <Link className="wz-admin-settings-link" key={to} to={to}>{label} ›</Link>)}
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
