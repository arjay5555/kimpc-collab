import React, { useEffect, useState } from "react";
import { api } from "../../services/api";
import { defaultPortalLists } from "../../components/LoginInfoHub";

const endpoint = "/admin/system-settings/content";
const groups = [
  ["System logo", "branding", ["loginLogo"], "Used across the portals and on the browser tab."],
  ["Cooperative information", "organization", ["name", "cdaRegistration", "hours", "description"], "The cooperative’s public identity and business hours."],
  ["Contact information", "organization", ["email", "phone", "address"], "Shown in the Contact section of the sign-in page."],
  ["Website content", "website", ["heroTitle", "announcement", "steps", "benefits"], "Update what visitors see before they sign in."],
  ["Bylaws, policies, and footer", "website", ["bylaws", "policy", "footer"], "Publish cooperative documents and update the copyright line."],
];

function ImageUpload({ value, label, onChange, onError, onReading }) {
  async function choose(event) {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    if (!["image/png", "image/jpeg"].includes(file.type) || file.size > 256000) {
      onError("Choose a PNG or JPEG image up to 250 KB.");
      return;
    }
    onError("");
    onReading(1);
    try {
      const result = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      onChange(result);
    } catch {
      onError("The image could not be read.");
    } finally {
      onReading(-1);
    }
  }

  return (
    <div className="wz-org-upload">
      {(value?.startsWith("data:") || value?.startsWith("https:") || label === "Upload system logo") &&
        <img src={value || "/api/public/system-logo"} alt="" />}
      <div>
        <label className="wz-form-label">{label}<input type="file" accept="image/png,image/jpeg" onChange={choose} /></label>
        <small>PNG or JPEG, up to 250 KB</small>
      </div>
      {value && <button className="wz-org-secondary" type="button" onClick={() => onChange("")}>Remove image</button>}
    </div>
  );
}

export default function OrganizationWebsiteSettings() {
  const [fields, setFields] = useState(null);
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [pendingImages, setPendingImages] = useState(0);
  const [feedback, setFeedback] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const onReading = (delta) => setPendingImages((count) => count + delta);
  const onError = (text) => setFeedback(text ? { error: true, text } : null);

  useEffect(() => {
    let active = true;
    api(endpoint, { skipCache: true }).then(({ ok, data }) => {
      if (!active) return;
      if (!ok) return setFeedback({ error: true, text: "Could not load organization settings." });
      const values = Object.fromEntries(Object.entries(data.sections).map(([section, definitions]) => [
        section, Object.fromEntries(definitions.map(([key]) => [
          key, data.values[section]?.[key] ?? (section === "website" ? defaultPortalLists[key] : undefined) ?? "",
        ])),
      ]));
      setFields(data.sections);
      setSaved(values);
      setDraft(values);
    });
    return () => { active = false; };
  }, [attempt]);

  const update = (section, key, value) => setDraft((current) => ({
    ...current, [section]: { ...current[section], [key]: value },
  }));
  const dirty = draft !== saved && JSON.stringify(draft) !== JSON.stringify(saved);
  const busy = saving || pendingImages > 0;

  async function save(event) {
    event.preventDefault();
    if (!dirty || busy || !window.confirm("Publish these changes to the sign-in page and update the system logo?")) return;
    setSaving(true);
    setFeedback(null);
    const { ok, data } = await api(endpoint, { method: "PUT", body: draft });
    if (ok) {
      setSaved(data.values);
      setDraft(data.values);
      // Reload images already mounted in the current page, including the browser tab icon.
      const url = "/api/public/system-logo?v=" + Date.now();
      document.querySelectorAll('img[src^="/api/public/system-logo"], link[rel="icon"][href^="/api/public/system-logo"]')
        .forEach((element) => element.setAttribute(element.tagName === "IMG" ? "src" : "href", url));
    }
    setFeedback({ error: !ok, text: ok ? "Organization and website changes saved." : data?.error || "Changes could not be saved." });
    setSaving(false);
  }

  if (!draft) return feedback ? (
    <div className="wz-org-settings"><p role="alert">{feedback.text}</p><button className="wz-org-secondary" type="button" onClick={() => { setFeedback(null); setAttempt(attempt + 1); }}>Try again</button></div>
  ) : <p role="status">Loading organization settings…</p>;

  return (
    <form className="wz-org-settings" onSubmit={save}>
      {groups.map(([heading, section, keys, description], index) => (
        <section key={heading} className="wz-org-section" aria-labelledby={`org-section-${index}`}>
          <header><h2 id={`org-section-${index}`}>{heading}</h2><p>{description}</p></header>
          <fieldset className="wz-org-fields" aria-labelledby={`org-section-${index}`} disabled={busy}>
          {keys.map((key) => {
            const [, label, limit, type] = fields[section].find(([field]) => field === key);
            const value = draft[section][key];
            const id = "organization-setting-" + key;
            const change = (next) => update(section, key, next);
            if (key === "loginLogo") return <ImageUpload key={key} value={value} label="Upload system logo" onChange={change} onError={onError} onReading={onReading} />;
            if (type === "steps" || type === "benefits") return (
              <div className="wz-org-list" key={key}>
                <h3>{label}</h3>
                {value.map((item, index) => (
                  <fieldset key={index} className="wz-org-list-item">
                    <legend>{type === "steps" ? "Step" : "Benefit"} {index + 1}</legend>
                    <label className="wz-form-label">Title<input className="wz-form-input" required maxLength={100} value={item.title}
                      onChange={(event) => change(value.map((row, i) => i === index ? { ...row, title: event.target.value } : row))} /></label>
                    <label className="wz-form-label">Description<textarea className="wz-form-input" required maxLength={600} rows={2} value={item.text}
                      onChange={(event) => change(value.map((row, i) => i === index ? { ...row, text: event.target.value } : row))} /></label>
                    {type === "benefits" && <ImageUpload value={item.icon} label="Upload benefit icon"
                      onChange={(icon) => change(value.map((row, i) => i === index ? { ...row, icon } : row))} onError={onError} onReading={onReading} />}
                    <button className="wz-org-secondary" type="button" onClick={() => change(value.filter((_, i) => i !== index))}>Remove {type === "steps" ? "step" : "benefit"}</button>
                  </fieldset>
                ))}
                <button className="wz-org-secondary" type="button" disabled={value.length >= limit} onClick={() => change([...value, { title: "", text: "", ...(type === "benefits" && { icon: "" }) }])}>
                  Add {type === "steps" ? "step" : "benefit"}
                </button>
              </div>
            );
            const props = { id, value, maxLength: limit, className: "wz-form-input", onChange: (event) => change(event.target.value) };
            return (
              <div className={`wz-form-group${["description", "address", "footer"].includes(key) ? " wz-org-wide-field" : ""}`} key={key}>
                <label className="wz-form-label" htmlFor={id}>{label}</label>
                {type === "textarea" ? <textarea {...props} rows={4} /> :
                  <input {...props} type={type || "text"} pattern={type === "tel" ? String.raw`\+?[0-9 \(\)\-]{5,39}` : undefined}
                    placeholder={key === "footer" ? `© ${new Date().getFullYear()} KIMPC Cooperative Machinery Rental • All rights reserved` : undefined} />}
              </div>
            );
          })}
          </fieldset>
        </section>
      ))}
      <div className="wz-org-actions">
        <p className={feedback?.error ? "wz-org-error" : ""} role={feedback?.error ? "alert" : "status"}>
          {feedback?.text || (dirty ? "You have unsaved changes." : "Saved changes are published to the sign-in page.")}
        </p>
        <div>
          <button className="wz-org-secondary" type="button" disabled={!dirty || busy} onClick={() => { setDraft(saved); setFeedback(null); }}>Reset changes</button>
          <button type="submit" className="wz-btn-submit" disabled={!dirty || busy}>{saving ? "Saving…" : "Save changes"}</button>
        </div>
      </div>
    </form>
  );
}
