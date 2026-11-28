import React, { useEffect, useState } from "react";
import PremiumIcon, { PremiumIconDefs } from "./PremiumIcon";

export const COOP_ADDRESS = "Poblacion, Kalilangan, Bukidnon";

export const HUB_TABS = [
  { id: "fleet", label: "Active Fleet", short: "Fleet", icon: "fleet", title: "Active Fleet", blurb: "Live snapshot of the cooperative's machinery." },
  { id: "how", label: "How It Works", short: "How it works", icon: "steps", title: "How It Works", blurb: "From sign-up to harvest in three simple steps." },
  { id: "benefits", label: "Cooperative Benefits", short: "Benefits", icon: "benefits", title: "Cooperative Benefits", blurb: "Why members rent through KIMPC." },
  { id: "contact", label: "Contact", short: "Contact", icon: "contact", title: "Contact", blurb: "Reach the cooperative office." },
];

const STEPS = [
  ["userPlus", "Create your member account", "Register with your Cooperative No. ID and email, then wait for the cooperative to verify you."],
  ["calendar", "Choose a machine and dates", "Browse tractors, harvesters and implements, see live availability, and submit your booking."],
  ["badge", "Get confirmed and track it", "The manager reviews your request. Follow approval, schedule and payment status in real time."],
];

const BENEFITS = [
  ["tag", "Cooperative member rates", "Fair rental pricing set by the cooperative for its members."],
  ["operator", "Skilled operators on request", "Add an experienced operator to your booking when you need one."],
  ["live", "Live booking and payment status", "See every request, approval and payment update in one place."],
  ["bell", "Alerts for every update", "Get notified the moment your booking changes."],
];

export const defaultPortalLists = {
  steps: STEPS.map(([, title, text]) => ({ title, text })),
  benefits: BENEFITS.map(([icon, title, text]) => ({ icon, title, text })),
};

function CountUp({ to, active }) {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setValue(to);
      return undefined;
    }
    let frame;
    const start = performance.now();
    const duration = 900;
    const tick = (now) => {
      const t = Math.min(1, (now - start) / duration);
      setValue(Math.round(to * (1 - Math.pow(1 - t, 3))));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [to, active]);
  return <>{value}</>;
}

function IconTile({ name, size = 20, tone = "" }) {
  return (
    <span className={`hub-tile ${tone}`.trim()}>
      <PremiumIcon name={name} size={size} />
    </span>
  );
}

const SLIDE_MS = 3000;

export default function LoginInfoHub({ tab, onTabChange, fleet, support, website = {} }) {
  const officeAddress = support.address || COOP_ADDRESS;
  const [paused, setPaused] = useState(false);
  const meta = HUB_TABS.find((t) => t.id === tab) || HUB_TABS[0];
  const fleetData = fleet.data;

  // Slideshow: advance every 3s. Restarts whenever the slide changes (including header nav clicks).
  useEffect(() => {
    if (paused) return undefined;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return undefined;
    const index = HUB_TABS.findIndex((t) => t.id === meta.id);
    const id = setTimeout(() => onTabChange(HUB_TABS[(index + 1) % HUB_TABS.length].id), SLIDE_MS);
    return () => clearTimeout(id);
  }, [meta.id, paused, onTabChange]);

  return (
    <aside
      className="coop-hub"
      id="coop-info-hub"
      aria-label="About KIMPC"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <PremiumIconDefs />

      <header className="hub-head">
        <div className="hub-head-title">
          <h2>{meta.id === "how" ? "How renting works" : meta.title}</h2>
        </div>

        <div className="hub-controls">
          <div className="hub-dots" role="group" aria-label="Choose slide">
            {HUB_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`hub-dot ${t.id === meta.id ? "active" : ""}`}
                aria-label={t.label}
                aria-current={t.id === meta.id}
                onClick={() => onTabChange(t.id)}
              />
            ))}
          </div>
          <div className="hub-arrows">
            <button
              type="button"
              className="hub-arrow-btn"
              aria-label="Previous slide"
              onClick={() => {
                const idx = HUB_TABS.findIndex((t) => t.id === meta.id);
                onTabChange(HUB_TABS[(idx - 1 + HUB_TABS.length) % HUB_TABS.length].id);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6" /></svg>
            </button>
            <button
              type="button"
              className="hub-arrow-btn"
              aria-label="Next slide"
              onClick={() => {
                const idx = HUB_TABS.findIndex((t) => t.id === meta.id);
                onTabChange(HUB_TABS[(idx + 1) % HUB_TABS.length].id);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><polyline points="9 18 15 12 9 6" /></svg>
            </button>
          </div>
        </div>
      </header>

      <div className="hub-body" id="hub-panel" role="region" aria-live="off" aria-label={meta.title} key={meta.id}>
        {meta.id === "fleet" && (
          <>
            {fleet.status === "loading" && (
              <div className="coop-weather-skeleton" aria-busy="true"><span /><span /><span /></div>
            )}
            {fleet.status === "error" && (
              <p className="hub-note">Fleet information is temporarily unavailable. Please try again shortly.</p>
            )}
            {fleet.status === "ok" && (
              <>
                <div className="hub-stats">
                  <div><PremiumIcon name="units" size={18} /><strong><CountUp to={fleetData.total} active /></strong><span>Total units</span></div>
                  <div className="ok"><PremiumIcon name="ready" size={18} /><strong><CountUp to={fleetData.operational} active /></strong><span>Operational</span></div>
                  <div className="warn"><PremiumIcon name="wrench" size={18} /><strong><CountUp to={fleetData.underMaintenance} active /></strong><span>Maintenance</span></div>
                </div>

                {fleetData.categories.length === 0 ? (
                  <p className="hub-note">No machinery has been listed yet.</p>
                ) : (
                  <ul className="hub-fleet-list">
                    {fleetData.categories.map((c, i) => (
                      <li key={c.category} style={{ "--i": i }}>
                        <div className="hub-fleet-row">
                          <span className="hub-fleet-name"><PremiumIcon name="layers" size={15} />{c.category}</span>
                          <span className="hub-fleet-count"><b>{c.operational}</b> of {c.total} ready</span>
                        </div>
                        <div className="hub-fleet-bar" aria-hidden="true">
                          <span style={{ width: `${c.total ? Math.round((c.operational / c.total) * 100) : 0}%` }} />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </>
        )}

        {meta.id === "how" && (
          <ol className="hub-list hub-steps-simple">
            {(website.steps ?? defaultPortalLists.steps).map(({ title, text }, i) => (
              <li key={i} style={{ "--i": i }}>
                <span className="hub-step-circle" aria-hidden="true">{i + 1}</span>
                <div><strong>{title}</strong><p>{text}</p></div>
              </li>
            ))}
          </ol>
        )}

        {meta.id === "benefits" && (
          <ul className="hub-list">
            {(website.benefits ?? defaultPortalLists.benefits).map(({ icon, title, text }, i) => (
              <li key={i} style={{ "--i": i }}>
                {icon?.startsWith("data:") ? <img className="hub-uploaded-icon" src={icon} alt="" /> : <IconTile name={icon || "badge"} />}
                <div><strong>{title}</strong><p>{text}</p></div>
              </li>
            ))}
          </ul>
        )}

        {meta.id === "contact" && (
          <div className="hub-contact">
            <a
              className="hub-contact-row"
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(officeAddress)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <IconTile name="pin" />
              <span><small>Office</small>{officeAddress}</span>
              <PremiumIcon name="arrow" size={16} className="hub-go" />
            </a>
            {support.phone && (
              <a className="hub-contact-row" href={`tel:${support.phone.replace(/[^\d+]/g, "")}`}>
                <IconTile name="phone" />
                <span><small>Phone</small>{support.phone}</span>
                <PremiumIcon name="arrow" size={16} className="hub-go" />
              </a>
            )}
            {support.email && (
              <a className="hub-contact-row" href={`mailto:${support.email}`}>
                <IconTile name="mail" />
                <span><small>Email</small>{support.email}</span>
                <PremiumIcon name="arrow" size={16} className="hub-go" />
              </a>
            )}
            {!support.phone && !support.email && (
              <p className="hub-note">Phone and email will appear here once the cooperative publishes them.</p>
            )}
            {support.hours && <p className="hub-note">Office hours · {support.hours}</p>}
            {support.cdaRegistration && <p className="hub-note">CDA registration · {support.cdaRegistration}</p>}
          </div>
        )}
      </div>

    </aside>
  );
}
