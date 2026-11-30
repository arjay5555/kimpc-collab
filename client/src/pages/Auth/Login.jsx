import React, { useState, useEffect, useRef, useCallback } from "react";
import AdminPasswordOption from "./AdminPasswordOption";
import { createPortal } from "react-dom";
import { Link, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "../../context/AuthContext";
import { api, getDashboardForRole } from "../../services/api";
import TemporaryPasswordForm from "./TemporaryPasswordForm";
import PremiumIcon from "../../components/PremiumIcon";
import { PASSWORD_LEVEL_LABELS, PASSWORD_RULES, STEP_FIELDS, normalizePhone, passwordLevel, validateSignup } from "../../utils/signupValidation";
import LoginInfoHub, { HUB_TABS } from "../../components/LoginInfoHub";
import "../../styles/login-premium.css";
import "../../styles/login-modal.css";
import "../../styles/login-hub.css";

function weatherKind(text = "") {
  const t = text.toLowerCase();
  if (/thunder|storm/.test(t)) return "storm";
  if (/rain|drizzle|shower|sleet/.test(t)) return "rain";
  if (/overcast|mist|fog|haze/.test(t)) return "cloud";
  if (/partly|cloudy/.test(t)) return "partly";
  return "clear";
}

function WeatherIcon({ kind, size = 64 }) {
  const cloud = <path className="wx-cloud" d="M17.5 19H8a5 5 0 1 1 .9-9.9A6 6 0 0 1 20 11.5a3.8 3.8 0 0 1-2.5 7.5z" />;
  const sun = (cx, cy, r) => (
    <g className="wx-sun">
      <circle cx={cx} cy={cy} r={r} fill="#fbbf24" />
      {Array.from({ length: 8 }).map((_, i) => {
        const a = (i * Math.PI) / 4;
        return <line key={i} x1={cx + Math.cos(a) * (r + 2.2)} y1={cy + Math.sin(a) * (r + 2.2)} x2={cx + Math.cos(a) * (r + 4.6)} y2={cy + Math.sin(a) * (r + 4.6)} stroke="#fbbf24" strokeWidth="1.8" strokeLinecap="round" />;
      })}
    </g>
  );
  return (
    <svg className={`wx-icon wxk-${kind}`} width={size} height={size} viewBox="0 0 28 28" aria-hidden="true">
      {kind === "clear" && sun(14, 14, 5.4)}
      {kind === "partly" && <>{sun(10, 10, 4)}<g transform="translate(2.5 3)">{cloud}</g></>}
      {kind === "cloud" && <g transform="translate(0 2)">{cloud}</g>}
      {kind === "rain" && (
        <>
          <g transform="translate(0 -2)">{cloud}</g>
          <g stroke="#7dd3fc" strokeWidth="1.8" strokeLinecap="round">
            <line className="wx-drop d1" x1="9" y1="21" x2="8" y2="24.5" />
            <line className="wx-drop d2" x1="14" y1="21" x2="13" y2="24.5" />
            <line className="wx-drop d3" x1="19" y1="21" x2="18" y2="24.5" />
          </g>
        </>
      )}
      {kind === "storm" && (
        <>
          <g transform="translate(0 -3)">{cloud}</g>
          <path className="wx-bolt" d="M14.5 16l-3 5h2.6l-1.4 5 4.6-6.3h-2.7l1.5-3.7z" fill="#fde047" />
        </>
      )}
    </svg>
  );
}

function WeatherCard() {
  const [state, setState] = useState({ status: "loading", data: null });

  useEffect(() => {
    let alive = true;
    const load = () =>
      api("/weather/public")
        .then(({ ok, data }) => {
          if (!alive) return;
          if (ok && data?.ok) setState({ status: "ok", data });
          else if (data?.disabled) setState({ status: "off", data: null });
          else setState((s) => (s.status === "ok" ? s : { status: "error", data: null }));
        })
        .catch(() => alive && setState((s) => (s.status === "ok" ? s : { status: "error", data: null })));
    load();
    const timer = setInterval(load, 10 * 60 * 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (state.status === "off") return null;

  const { data } = state;
  const today = data?.forecast?.[0];
  const kind = weatherKind(data?.current?.condition);

  return (
    <div className="coop-weather-wrap">
      <aside className="coop-weather" aria-label="Weather in Kalilangan">
        <div className="coop-weather-head">
          <span className="coop-weather-place">
            <PremiumIcon name="pin" size={16} />
            {data?.location?.name || "Kalilangan"}, {data?.location?.region || "Bukidnon"}
          </span>
          <span className="coop-weather-live"><i aria-hidden="true" />Live</span>
        </div>

        {state.status === "loading" && (
          <div className="coop-weather-skeleton" aria-busy="true">
            <span /><span /><span />
          </div>
        )}

        {state.status === "error" && (
          <p className="coop-weather-error">Weather is temporarily unavailable.</p>
        )}

        {state.status === "ok" && (
          <>
            <div className="coop-weather-main">
              <WeatherIcon kind={kind} size={78} />
              <div className="coop-weather-temp">
                <strong>{Math.round(data.current.temp_c)}<sup>&deg;C</sup></strong>
                <span>{data.current.condition}</span>
              </div>
              <ul className="coop-weather-stats">
                <li><small>Humidity</small><b>{Math.round(data.current.humidity)}%</b></li>
                <li><small>Wind</small><b>{Math.round(data.current.wind_kph)} km/h</b></li>
                <li><small>Rain</small><b>{Math.round(today?.chance_of_rain ?? 0)}%</b></li>
              </ul>
            </div>

            <ul className="coop-weather-days">
              {data.forecast.map((d, i) => (
                <li key={d.date}>
                  <span className="wx-day">{i === 0 ? "Today" : d.dayName}</span>
                  <WeatherIcon kind={weatherKind(d.condition)} size={30} />
                  <span className="wx-range"><b>{Math.round(d.max_temp_c)}&deg;</b> {Math.round(d.min_temp_c)}&deg;</span>
                  <span className="wx-rain">{Math.round(d.chance_of_rain)}%</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </aside>
    </div>
  );
}

function EyeIcon({ open }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {open ? (
        <>
          <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"></path>
          <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"></path>
          <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"></path>
          <line x1="2" y1="2" x2="22" y2="22"></line>
        </>
      ) : (
        <>
          <path d="M1 12s4-8 11-8 8 8 8 8-4 8-11 8-11-8-11-8z"></path>
          <circle cx="12" cy="12" r="3"></circle>
        </>
      )}
    </svg>
  );
}

function FieldIcon({ name }) {
  const common = { width: 18, height: 18, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true };
  const paths = {
    user: <><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" /></>,
    id: <><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="9" cy="11" r="2" /><path d="M14 10h4M14 14h4M6 16c.6-1.2 1.7-2 3-2s2.4.8 3 2" /></>,
    mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>,
    lock: <><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>,
    phone: <><rect x="7" y="2" width="10" height="20" rx="2" /><path d="M11 18h2" /></>,
    pin: <><path d="M12 21s7-6.2 7-11a7 7 0 0 0-14 0c0 4.8 7 11 7 11Z" /><circle cx="12" cy="10" r="2.5" /></>,
  };
  return <span className="coop-field-icon"><svg {...common}>{paths[name]}</svg></span>;
}

// Field wrapper: icon + input (+ eye button) in the pill, validation message underneath.
function RegField({ id, icon, label, error, children }) {
  return (
    <div className="coop-reg-field">
      {label && (
        <div className="coop-field-head">
          <label className="coop-field-label" htmlFor={id}>{label}</label>
          {error && <span className="coop-field-error" id={`${id}-error`} role="alert" title={error}>{error}</span>}
        </div>
      )}
      <div className="coop-pill-input-wrap">
        {icon && <FieldIcon name={icon} />}
        {children}
      </div>
    </div>
  );
}

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, login, register, completeSignIn } = useAuth();

  // Mode: "login" | "signup" | "forgot"
  const [mode, setMode] = useState("login");

  // Right-hand info card (header nav + card tabs share this)
  const [infoTab, setInfoTab] = useState("fleet");
  const [support, setSupport] = useState({ phone: "", email: "" });
  const [portalContent, setPortalContent] = useState({});
  const { organization = {}, branding = {}, website = {} } = portalContent;

  useEffect(() => {
    let active = true;
    api("/public/portal-content", { skipCache: true }).then(({ ok, data }) => {
      if (active && ok) setPortalContent(data);
    });
    return () => { active = false; };
  }, []);

  const showInfoTab = useCallback((id) => {
    setInfoTab(id);
    if (window.matchMedia?.("(max-width: 1024px)").matches) {
      document.getElementById("coop-info-hub")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);
  const [fleet, setFleet] = useState({ status: "loading", data: null });

  useEffect(() => {
    let alive = true;
    api("/public/fleet-summary")
      .then(({ ok, data }) => {
        if (!alive) return;
        setFleet(ok && data?.ok ? { status: "ok", data } : { status: "error", data: null });
      })
      .catch(() => alive && setFleet({ status: "error", data: null }));
    return () => {
      alive = false;
    };
  }, []);

  // Form states
  const [loginIdentifier, setLoginIdentifier] = useState(
    () => localStorage.getItem("kimpc-remembered-identifier") || ""
  );
  const [loginPassword, setLoginPassword] = useState("");
  const [passwordSetup, setPasswordSetup] = useState(null);
  const [rememberMe, setRememberMe] = useState(
    () => Boolean(localStorage.getItem("kimpc-remembered-identifier"))
  );
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginFeedback, setLoginFeedback] = useState({ message: "", isError: false });
  const [isLoggingIn, setIsLoggingIn] = useState(false);

  // Sign up form states
  const [regFirstName, setRegFirstName] = useState("");
  const [regLastName, setRegLastName] = useState("");
  const [regPhone, setRegPhone] = useState("");
  const [regAddress, setRegAddress] = useState("");
  const [regUsername, setRegUsername] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regConfirmPassword, setRegConfirmPassword] = useState("");
  const [regTerms, setRegTerms] = useState(false);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [signupStep, setSignupStep] = useState(1);
  const [regTouched, setRegTouched] = useState({});
  const [regAttempted, setRegAttempted] = useState(false);
  const [regServerErrors, setRegServerErrors] = useState({});
  const [showRegPassword, setShowRegPassword] = useState(false);
  const [showRegConfirmPassword, setShowRegConfirmPassword] = useState(false);
  const [signupFeedback, setSignupFeedback] = useState({ message: "", isError: false });
  const [isRegistering, setIsRegistering] = useState(false);

  // Forgot password modal
  const [forgotIdentifier, setForgotIdentifier] = useState("");
  const [requestAdminPassword, setRequestAdminPassword] = useState(false);
  const [forgotFeedback, setForgotFeedback] = useState({ message: "", isError: false });
  const [isSubmittingForgot, setIsSubmittingForgot] = useState(false);

  // Social login flags
  const DEFAULT_GOOGLE_CLIENT_ID = "1042055157169-ijq2fs7mffqjscvro4eli4928iq0nii4.apps.googleusercontent.com";
  const [googleEnabled, setGoogleEnabled] = useState(true);
  const [googleClientId, setGoogleClientId] = useState(DEFAULT_GOOGLE_CLIENT_ID);
  const [recaptchaEnabled, setRecaptchaEnabled] = useState(true);
  const [recaptchaSiteKey, setRecaptchaSiteKey] = useState("");
  const [configLoaded, setConfigLoaded] = useState(false);
  // reCAPTCHA v2 widget state. The token comes from the widget's own callback so it always
  // belongs to the widget currently on screen (never a stale widget from a previous mount).
  const [recaptchaToken, setRecaptchaToken] = useState("");
  const [recaptchaStatus, setRecaptchaStatus] = useState("loading"); // loading | ready | error
  const recaptchaWidgetRef = useRef(null);
  const rememberRef = useRef(rememberMe);
  useEffect(() => {
    rememberRef.current = rememberMe;
  }, [rememberMe]);
  const recaptchaContainerRef = useRef(null);

  // Set body class for background image styling
  useEffect(() => {
    document.body.classList.add("coop-login-page");
    return () => {
      document.body.classList.remove("coop-login-page");
    };
  }, []);

  useEffect(() => {
    if (user && user.role) {
      navigate(getDashboardForRole(user.role), { replace: true });
    }
  }, [user, navigate]);

  useEffect(() => {
    if (location.hash === "#signup" || location.hash === "#register") {
      setMode("signup");
    } else if (location.hash === "#forgot" || location.hash === "#recovery") {
      setMode("forgot");
    } else {
      setMode("login");
    }
    setLoginIdentifier(localStorage.getItem("kimpc-remembered-identifier") || "");
    setLoginPassword("");
    setRequestAdminPassword(false);
  }, [location.hash]);

  useEffect(() => {
    let cancelled = false;
    // Always fetch fresh public config (never a cached copy, e.g. one inherited by a new window).
    api("/config", { skipCache: true }).then(({ ok, data }) => {
      if (cancelled) return;
      if (ok && data) {
        setGoogleEnabled(data.googleLoginEnabled !== false);
        setRecaptchaEnabled(data.recaptchaEnabled !== false);
        setRecaptchaSiteKey(String(data.recaptchaSiteKey || "").trim());
        if (data.googleClientId) setGoogleClientId(data.googleClientId.trim());
        setSupport({ phone: data.supportPhone || "", email: data.supportEmail || "" });
      }
      setConfigLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const resetRecaptcha = () => {
    setRecaptchaToken("");
    const widgetId = recaptchaWidgetRef.current;
    if (widgetId !== null && window.grecaptcha && typeof window.grecaptcha.reset === "function") {
      try {
        window.grecaptcha.reset(widgetId);
      } catch {
        // Widget no longer exists; it will be re-rendered on next mount
      }
    }
  };

  // Load (if needed) and explicitly render the reCAPTCHA v2 widget into the container
  // that is mounted right now. Re-runs whenever the login view (re)mounts, so a fresh
  // widget is created after logout, in a second browser window, or after tab switches.
  // The widget is shown on the login form and on the last sign-up step (bug #2).
  const recaptchaVisible = mode === "login" || (mode === "signup" && signupStep === 2);
  useEffect(() => {
    if (!recaptchaVisible || !recaptchaEnabled) return undefined;
    if (!configLoaded) {
      setRecaptchaStatus("loading");
      return undefined;
    }
    if (!recaptchaSiteKey) {
      setRecaptchaStatus("error");
      return undefined;
    }

    let cancelled = false;
    let pollTimer = null;
    const startedAt = Date.now();
    const LOAD_TIMEOUT_MS = 15000;
    setRecaptchaStatus("loading");
    setRecaptchaToken("");
    recaptchaWidgetRef.current = null;

    // Make sure the reCAPTCHA script is present (it may have been blocked/failed in index.html).
    const hasScript = Array.from(document.scripts).some((s) => (s.src || "").includes("recaptcha/api.js"));
    if (!window.grecaptcha && !hasScript) {
      const script = document.createElement("script");
      script.src = "https://www.google.com/recaptcha/api.js?render=explicit";
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }

    const renderWidget = () => {
      if (cancelled) return;
      const container = recaptchaContainerRef.current;
      if (!container || !window.grecaptcha || typeof window.grecaptcha.render !== "function") {
        scheduleRetry();
        return;
      }
      if (recaptchaWidgetRef.current !== null) return;
      try {
        // Render into a fresh child element so a previous (failed/partial) render can never
        // block this one with "already rendered in this element".
        container.innerHTML = "";
        const target = document.createElement("div");
        container.appendChild(target);
        recaptchaWidgetRef.current = window.grecaptcha.render(target, {
          sitekey: recaptchaSiteKey,
          callback: (token) => {
            if (!cancelled) setRecaptchaToken(token || "");
          },
          "expired-callback": () => {
            if (!cancelled) setRecaptchaToken("");
          },
          "error-callback": () => {
            if (!cancelled) setRecaptchaToken("");
          },
        });
        setRecaptchaStatus("ready");
      } catch (err) {
        console.warn("reCAPTCHA render failed, retrying", err);
        recaptchaWidgetRef.current = null;
        scheduleRetry();
      }
    };

    function scheduleRetry() {
      if (cancelled) return;
      if (Date.now() - startedAt > LOAD_TIMEOUT_MS) {
        setRecaptchaStatus("error");
        return;
      }
      pollTimer = setTimeout(() => {
        if (window.grecaptcha && typeof window.grecaptcha.ready === "function") {
          window.grecaptcha.ready(renderWidget);
        } else {
          renderWidget();
        }
      }, 200);
    }

    if (window.grecaptcha && typeof window.grecaptcha.ready === "function") {
      window.grecaptcha.ready(renderWidget);
    } else {
      scheduleRetry();
    }

    return () => {
      cancelled = true;
      if (pollTimer) clearTimeout(pollTimer);
      recaptchaWidgetRef.current = null;
      setRecaptchaToken("");
    };
  }, [recaptchaVisible, recaptchaEnabled, recaptchaSiteKey, configLoaded]);

  const resetRegisterForm = () => {
    setRegFirstName("");
    setRegLastName("");
    setRegPhone("");
    setRegAddress("");
    setRegUsername("");
    setRegEmail("");
    setRegPassword("");
    setRegConfirmPassword("");
    setRegTerms(false);
    setRegTouched({});
    setRegAttempted(false);
    setRegServerErrors({});
    setShowRegPassword(false);
    setShowRegConfirmPassword(false);
    setSignupFeedback({ message: "", isError: false });
  };

  useEffect(() => {
    if (!showTermsModal) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") setShowTermsModal(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showTermsModal]);

  useEffect(() => {
    if (!googleEnabled || !googleClientId) return;

    let timer;
    const tryInitGoogle = () => {
      if (window.google?.accounts?.id) {
        try {
          window.google.accounts.id.initialize({
            client_id: googleClientId,
            callback: handleGoogleCallback,
            auto_select: false,
            cancel_on_tap_outside: true,
          });
          clearInterval(timer);
        } catch (err) {
          console.error("Google init error", err);
        }
      }
    };

    timer = setInterval(tryInitGoogle, 300);
    return () => clearInterval(timer);
  }, [googleEnabled, googleClientId]);

  const handleGoogleCallback = async (response) => {
    if (!response.credential) return;
    setLoginFeedback({ message: "Verifying Google account with KIMPC...", isError: false });

    const { ok, data } = await api("/auth/google", {
      method: "POST",
      body: { credential: response.credential },
    });

    if (!ok) {
      const errMsg = data.error || "Google sign-in failed.";
      const isWaiting = errMsg.toLowerCase().includes("waiting for verification");
      setLoginFeedback({
        message: isWaiting ? "waiting for verification" : errMsg,
        isWaitingVerification: isWaiting,
        isError: true,
      });
      return;
    }

    const signedInUser = completeSignIn(data, { rememberMe: rememberRef.current });
    navigate(getDashboardForRole(signedInUser.role));
  };

  const handleQuickGoogle = async () => {
    if (!googleEnabled) {
      alert("Log in with Google is currently disabled by administrator.");
      return;
    }

    let activeClientId = (googleClientId || DEFAULT_GOOGLE_CLIENT_ID).trim();
    if (!activeClientId) {
      try {
        const { ok, data } = await api("/config");
        if (ok && data?.googleClientId) {
          activeClientId = data.googleClientId.trim();
          setGoogleClientId(activeClientId);
        }
      } catch (err) {
        console.warn("Could not retrieve config", err);
      }
    }

    if (!activeClientId) {
      activeClientId = DEFAULT_GOOGLE_CLIENT_ID;
      setGoogleClientId(activeClientId);
    }

    setLoginFeedback({ message: "Opening Google Sign-In...", isError: false });

    // Ensure Google Identity Services script is loaded
    if (!window.google?.accounts?.oauth2) {
      setLoginFeedback({ message: "Connecting to Google...", isError: false });
      for (let i = 0; i < 20; i++) {
        if (window.google?.accounts?.oauth2) break;
        await new Promise((r) => setTimeout(r, 150));
      }
    }

    // Prefer OAuth2 popup client for custom circular button
    if (window.google?.accounts?.oauth2) {
      try {
        const tokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: activeClientId,
          scope: "email profile openid",
          callback: async (tokenResponse) => {
            if (tokenResponse.error) {
              setLoginFeedback({ message: `Google Sign-In canceled or closed (${tokenResponse.error}).`, isError: true });
              return;
            }
            try {
              setLoginFeedback({ message: "Verifying Google account with KIMPC...", isError: false });
              const userRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
                headers: { Authorization: `Bearer ${tokenResponse.access_token}` },
              });
              const profile = await userRes.json();
              if (!profile.email) {
                setLoginFeedback({ message: "Could not retrieve email from Google account.", isError: true });
                return;
              }

              // C2: send the access token; the server verifies it with Google.
              const { ok, data } = await api("/auth/google", {
                method: "POST",
                body: {
                  accessToken: tokenResponse.access_token,
                  fullName: profile.name || profile.given_name || "Google Member",
                },
              });

              if (!ok) {
                const errMsg = data.error || "Google sign-in failed.";
                const isWaiting = errMsg.toLowerCase().includes("waiting for verification");
                setLoginFeedback({
                  message: isWaiting ? "waiting for verification" : errMsg,
                  isWaitingVerification: isWaiting,
                  isError: true,
                });
                return;
              }

              const signedInUser = completeSignIn(data, { rememberMe });
              navigate(getDashboardForRole(signedInUser.role));
            } catch (err) {
              console.error(err);
              setLoginFeedback({ message: "Failed to process Google sign-in response.", isError: true });
            }
          },
        });
        tokenClient.requestAccessToken({ prompt: "select_account" });
        return;
      } catch (err) {
        console.warn("OAuth2 initTokenClient error:", err);
      }
    }

    // Fallback to Google One Tap
    if (window.google?.accounts?.id) {
      window.google.accounts.id.prompt((notification) => {
        if (notification.isNotDisplayed()) {
          setLoginFeedback({
            message: `Google Sign-In could not be displayed (${notification.getNotDisplayedReason() || "origin_mismatch"}).`,
            isError: true,
          });
        }
      });
    } else {
      setLoginFeedback({ message: "Google Sign-In is still loading. Please retry in a moment.", isError: true });
    }
  };

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    if (!loginIdentifier.trim() || !loginPassword) {
      setLoginFeedback({ message: "Please fill in all required fields.", isError: true });
      return;
    }

    let submittedRecaptchaToken = "";
    if (recaptchaEnabled) {
      if (recaptchaStatus === "error") {
        setLoginFeedback({
          message: "The 'I'm not a robot' verification could not be loaded. Please check your connection and reload the page.",
          isError: true,
        });
        return;
      }
      // Only ever read the token of the widget rendered in THIS view.
      const widgetId = recaptchaWidgetRef.current;
      let widgetToken = "";
      if (widgetId !== null && window.grecaptcha && typeof window.grecaptcha.getResponse === "function") {
        try {
          widgetToken = window.grecaptcha.getResponse(widgetId) || "";
        } catch {
          widgetToken = "";
        }
      }
      submittedRecaptchaToken = widgetToken || recaptchaToken;
      if (!submittedRecaptchaToken) {
        setLoginFeedback({ message: "Please check the 'I'm not a robot' reCAPTCHA box.", isError: true });
        return;
      }
    }

    setIsLoggingIn(true);
    setLoginFeedback({ message: "Signing in...", isError: false });

    const trimmedIdentifier = loginIdentifier.trim();
    const { ok, status, data } = await login(trimmedIdentifier, loginPassword, submittedRecaptchaToken, rememberMe);
    setIsLoggingIn(false);

    // A reCAPTCHA token is single-use: always clear it after a submit attempt so the
    // next attempt requires a fresh verification of the widget on screen.
    if (!ok) {
      const errMsg =
        data?.error ||
        (status >= 500
          ? "The server encountered a problem while signing you in. Please try again in a moment."
          : "Could not sign in. Please check your credentials and try again.");
      const isWaiting = errMsg.toLowerCase().includes("waiting for verification");
      setLoginFeedback({
        message: isWaiting ? "waiting for verification" : errMsg,
        isWaitingVerification: isWaiting,
        isError: true,
      });
      resetRecaptcha();
      return;
    }
    setRecaptchaToken("");

    if (rememberMe) {
      localStorage.setItem("kimpc-remembered-identifier", trimmedIdentifier);
    } else {
      localStorage.removeItem("kimpc-remembered-identifier");
    }

    if (data?.mustChangePassword && data.token) {
      setPasswordSetup({ token: data.token, password: loginPassword });
      setLoginPassword("");
      resetRecaptcha();
      return;
    }

    const signedInUser = completeSignIn(data, { rememberMe });
    navigate(getDashboardForRole(signedInUser.role));
  };

  const regValues = {
    firstName: regFirstName,
    lastName: regLastName,
    phone: regPhone,
    address: regAddress,
    username: regUsername,
    email: regEmail,
    password: regPassword,
    confirmPassword: regConfirmPassword,
  };
  const regErrors = validateSignup(regValues);
  const touch = (name) => setRegTouched((t) => (t[name] ? t : { ...t, [name]: true }));
  const clearServerError = (name) =>
    setRegServerErrors((s) => {
      if (!s[name]) return s;
      const { [name]: _removed, ...rest } = s;
      return rest;
    });
  // Show a rule error once the field was left, or after a Next / Create attempt; server errors show at once.
  const fieldError = (name) =>
    regServerErrors[name] || (regTouched[name] || regAttempted ? regErrors[name] || "" : "");
  const inputClass = (name, base) => `${base}${fieldError(name) ? " is-invalid" : ""}`;
  const fieldA11y = (name, id) => ({
    onBlur: () => touch(name),
    "aria-invalid": Boolean(fieldError(name)),
    "aria-describedby": fieldError(name) ? `${id}-error` : undefined,
  });
  const termsError = regAttempted && !regTerms ? "Required" : "";

  const focusFirstInvalid = (errors, step) => {
    const ids = {
      firstName: "reg-first-name", lastName: "reg-last-name", phone: "reg-phone", address: "reg-address",
      username: "reg-username", email: "reg-email", password: "reg-password", confirmPassword: "reg-confirm-password",
    };
    const first = STEP_FIELDS[step].find((f) => errors[f]);
    if (first) setTimeout(() => document.getElementById(ids[first])?.focus(), 0);
  };

  const handleSignupNext = () => {
    setRegAttempted(true);
    const errors = validateSignup(regValues, 1);
    if (Object.keys(errors).length) {
      setSignupFeedback({ message: "", isError: false });
      focusFirstInvalid(errors, 1);
      return;
    }
    setSignupFeedback({ message: "", isError: false });
    setRegAttempted(false);
    setSignupStep(2);
  };

  const handleRegisterSubmit = async (e) => {
    e.preventDefault();
    if (signupStep === 1) {
      handleSignupNext();
      return;
    }
    setRegAttempted(true);
    const stepOneErrors = validateSignup(regValues, 1);
    if (Object.keys(stepOneErrors).length) {
      setRegAttempted(false);
      setSignupStep(1);
      return;
    }
    const errors = validateSignup(regValues, 2);
    if (Object.keys(errors).length || !regTerms) {
      setSignupFeedback({ message: "", isError: false });
      if (Object.keys(errors).length) focusFirstInvalid(errors, 2);
      else document.getElementById("reg-terms")?.focus();
      return;
    }
    if (!regTerms) {
      setSignupFeedback({ message: "Please agree to the terms to create your account.", isError: true });
      return;
    }

    let signupRecaptchaToken = "";
    if (recaptchaEnabled) {
      const widgetId = recaptchaWidgetRef.current;
      try {
        if (widgetId !== null && window.grecaptcha?.getResponse) signupRecaptchaToken = window.grecaptcha.getResponse(widgetId) || "";
      } catch {
        signupRecaptchaToken = "";
      }
      signupRecaptchaToken = signupRecaptchaToken || recaptchaToken;
      if (!signupRecaptchaToken) {
        setSignupFeedback({ message: "Please check the 'I'm not a robot' reCAPTCHA box.", isError: true });
        return;
      }
    }

    setIsRegistering(true);
    setSignupFeedback({ message: "Creating your member account...", isError: false });

    const { ok, status, data } = await register({
      firstName: regFirstName.trim().replace(/\s+/g, " "),
      lastName: regLastName.trim().replace(/\s+/g, " "),
      phone: normalizePhone(regPhone),
      address: regAddress.trim().replace(/\s+/g, " "),
      username: regUsername.trim().toLowerCase(),
      email: regEmail.trim().toLowerCase(),
      password: regPassword,
      acceptTerms: true,
      recaptchaToken: signupRecaptchaToken,
    });

    setIsRegistering(false);
    // A reCAPTCHA token is single-use: get a fresh one before any retry.
    if (!ok) resetRecaptcha();

    if (!ok) {
      const message = data?.error || "Could not create account.";
      const taken = /already|taken/i.test(message);
      const field = !taken ? null : /username/i.test(message) ? "username" : /email/i.test(message) ? "email" : null;
      if (field) {
        setRegServerErrors((s) => ({ ...s, [field]: field === "username" ? "Already taken" : "Already registered" }));
        setSignupFeedback({ message: "", isError: false });
        focusFirstInvalid({ [field]: message }, 2);
      } else {
        setSignupFeedback({
          message: status >= 500 && !data?.error
            ? "The server encountered a problem while creating your account. Please try again in a moment."
            : message,
          isError: true,
        });
      }
      return;
    }

    const assignedId = data?.cooperativeId || "";
    // Clear every registration field so switching back to Register shows an empty form.
    resetRegisterForm();
    setMode("login");
    setSignupStep(1);
    setLoginIdentifier(localStorage.getItem("kimpc-remembered-identifier") || "");
    setLoginPassword("");
    const idMessage = assignedId ? " Your cooperative ID is " + assignedId + "." : "";
    setLoginFeedback({
      message: "Account created." + idMessage + (data?.activationEmailSent
        ? " Confirm the link sent to your email, then wait for administrator approval."
        : " The activation email could not be sent. Request a new link below."),
      isError: data?.activationEmailSent === false,
    });
  };

  const handleForgotSubmit = async (e) => {
    e.preventDefault();
    const cleanId = forgotIdentifier.trim();
    if (!cleanId) {
      setForgotFeedback({ message: "Enter your email, username, or cooperative ID.", isError: true });
      return;
    }

    setIsSubmittingForgot(true);
    setForgotFeedback({ message: "Sending password reset link...", isError: false });

    try {
      const res = await api("/auth/forgot-password", {
        method: "POST",
        body: { identifier: cleanId, requestAdminPassword },
      });
      setIsSubmittingForgot(false);

      if (res.ok) {
        setRequestAdminPassword(false);
        setForgotIdentifier("");
        // Back to the login page, with the confirmation shown there.
        goToMode("login");
        setLoginFeedback({
          message: res.data?.message || "A password reset link will be sent to your registered email.",
          isError: false,
        });
      } else {
        setForgotFeedback({
          message:
            res.data?.error ||
            (res.status >= 500
              ? "We couldn't process your request because of a server problem. Please try again in a few minutes."
              : "We couldn't process your request. Please check what you entered and try again."),
          isError: true,
        });
      }
    } catch {
      setIsSubmittingForgot(false);
      setForgotFeedback({ message: "Network error. Please try again.", isError: true });
    }
  };

  const isWaitingFeedback = (fb) =>
    Boolean(fb.isWaitingVerification) || (fb.message || "").toLowerCase().includes("waiting for verification");

  // Social sign-in reports through loginFeedback; show it on the signup view too.
  const signupBanner = signupFeedback.message ? signupFeedback : loginFeedback;
  const pwdLevel = passwordLevel(regPassword);
  const goToMode = (next) => {
    setMode(next);
    setSignupStep(1);
    setRegAttempted(false);
    setLoginFeedback({ message: "", isError: false });
    setSignupFeedback({ message: "", isError: false });
    setForgotFeedback({ message: "", isError: false });
  };

  const socialButtons = (verb) => (
    <div className="coop-social-row">
      {googleEnabled && (
        <button type="button" className="coop-social-btn btn-google" onClick={handleQuickGoogle} aria-label={`${verb} with Google`}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z" />
            <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.34 24 12 24z" />
            <path fill="#FBBC05" d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.99 0 12s.45 3.82 1.25 5.42l4.03-3.15z" />
            <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.34 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z" />
          </svg>
          <span>Google</span>
        </button>
      )}
    </div>
  );

  if (passwordSetup) {
    return <TemporaryPasswordForm session={passwordSetup} onComplete={() => {
      setPasswordSetup(null);
      setLoginFeedback({ message: "Password changed. Sign in with your new password.", isError: false });
    }} />;
  }

  return (
    <div className="coop-login-page coop-premium" style={{ minHeight: "100vh" }}>
      {/* Animated backdrop */}
      <div className="coop-bg" aria-hidden="true" />

      {/* Top Navigation Header */}
      <header className="coop-top-header">
        <div className="coop-header-left">
          <a className="coop-brand-wrap" href="/">
            <img src="/api/public/system-logo" alt="" className="coop-brand-logo" />
            <div className="coop-brand-text">
              <span className="coop-brand-name">{organization.name || branding.systemName || "KIMPC"}</span>
              <span className="coop-brand-slash">/</span>
              <span className="coop-brand-dept">Machinery Rental</span>
            </div>
          </a>
        </div>

        <nav className="coop-nav-pills" aria-label="About KIMPC">
          {HUB_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`coop-nav-pill ${infoTab === t.id ? "active" : ""}`}
              aria-controls="hub-panel"
              onClick={() => showInfoTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      {/* Main Hero Stage Layout */}
      <main className="coop-login-stage">
        {/* Left Column: Unified Auth Card */}
        <section className={`coop-login-card ${mode === "signup" ? "signup-mode" : ""}`} id="login">
          {mode === "forgot" && (
            <button type="button" className="coop-auth-back-btn" onClick={() => goToMode("login")}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <line x1="19" y1="12" x2="5" y2="12"></line>
                <polyline points="12 19 5 12 12 5"></polyline>
              </svg>
              <span>Back to Sign In</span>
            </button>
          )}

          {/* VIEW 1: Log In */}
          {mode === "login" && (
            <div id="login-view" className="coop-auth-view active">
              <div>
                <h1 className="coop-login-headline">{website.heroTitle || "Welcome back"}</h1>
                <p className="coop-auth-subtext">Sign in to your cooperative machinery rental portal.</p>

                <form id="member-login-form" className="coop-login-form" onSubmit={handleLoginSubmit} autoComplete="off">
                  {/* Hidden dummy fields to prevent aggressive browser autofill */}
                  <input type="text" name="prevent_autofill_user" style={{ display: "none" }} aria-hidden="true" tabIndex="-1" autoComplete="off" />
                  <input type="password" name="prevent_autofill_pwd" style={{ display: "none" }} aria-hidden="true" tabIndex="-1" autoComplete="new-password" />

                  <RegField id="member-login-identifier" icon="user" label="Username, email or Cooperative ID">
                    <input
                      id="member-login-identifier"
                      name="loginIdentifier"
                      type="text"
                      className="coop-pill-input has-icon"
                      placeholder="juandelacruz@gmail.com"
                      value={loginIdentifier}
                      onChange={(e) => setLoginIdentifier(e.target.value)}
                      autoComplete="off"
                      required
                    />
                  </RegField>

                  <RegField id="member-login-password" icon="lock" label="Password">
                    <input
                      id="member-login-password"
                      name="loginPassword"
                      type={showLoginPassword ? "text" : "password"}
                      className="coop-pill-input has-icon coop-password-input"
                      placeholder="Enter your password"
                      value={loginPassword}
                      onChange={(e) => setLoginPassword(e.target.value)}
                      autoComplete="new-password"
                      minLength={6}
                      required
                    />
                    <button
                      type="button"
                      id="toggle-password-btn"
                      className="coop-pwd-eye-btn"
                      title={showLoginPassword ? "Hide password" : "Show password"}
                      aria-label={showLoginPassword ? "Hide password" : "Show password"}
                      onClick={() => setShowLoginPassword(!showLoginPassword)}
                    >
                      <EyeIcon open={showLoginPassword} />
                    </button>
                  </RegField>

                  <div className="coop-login-meta">
                    <label className="coop-remember-label">
                      <input
                        type="checkbox"
                        id="remember-me"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                      />
                      <span>Remember me</span>
                    </label>
                    <a
                      href="#forgot"
                      className="coop-forgot-link"
                      onClick={(e) => {
                        e.preventDefault();
                        goToMode("forgot");
                      }}
                    >
                      Forgot password?
                    </a>
                  </div>

                  {recaptchaEnabled && (
                    <div className="coop-recaptcha-wrap">
                      <div id="login-recaptcha" ref={recaptchaContainerRef}></div>
                      {recaptchaStatus === "loading" && (
                        <p className="form-feedback" role="status" style={{ margin: "4px 0 0" }}>
                          Loading "I'm not a robot" verification...
                        </p>
                      )}
                      {recaptchaStatus === "error" && (
                        <p className="form-feedback error" role="alert" style={{ margin: "4px 0 0" }}>
                          The "I'm not a robot" verification could not be loaded. Please check your connection and reload the page.
                        </p>
                      )}
                    </div>
                  )}

                  <button
                    className="btn-coop-harvest"
                    type="submit"
                    disabled={isLoggingIn || (recaptchaEnabled && !recaptchaToken)}
                    title={recaptchaEnabled && !recaptchaToken ? "Complete the 'I'm not a robot' verification first" : undefined}
                    id="btn-login-submit"
                  >
                    {isLoggingIn && <span className="coop-spinner" aria-hidden="true" />}
                    <span>{isLoggingIn ? "Signing in..." : "Log In"}</span>
                  </button>

                  {loginFeedback.message && (
                    <div
                      key={loginFeedback.message}
                      className={`form-feedback ${loginFeedback.isError ? "error" : "is-success"} ${isWaitingFeedback(loginFeedback) ? "waiting" : ""}`}
                      role="status"
                    >
                      {isWaitingFeedback(loginFeedback) && (
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" style={{ flexShrink: 0 }} aria-hidden="true">
                          <circle cx="12" cy="12" r="10" />
                          <polyline points="12 6 12 12 14 14" />
                        </svg>
                      )}
                      {!loginFeedback.isError && !isWaitingFeedback(loginFeedback) && (
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }} aria-hidden="true">
                          <circle cx="12" cy="12" r="10" />
                          <polyline points="8 12 11 15 16 9" />
                        </svg>
                      )}
                      <span>{loginFeedback.message}</span>
                    </div>
                  )}
                </form>

                {/activate your email|activation (email|link)/i.test(loginFeedback.message || "") && (
                  <p className="coop-card-footer">
                    <Link className="coop-join-link" to="/activate-account">Resend activation email</Link>
                  </p>
                )}

                {googleEnabled && (
                  <div className="coop-auth-divider" id="login-google-divider">
                    <span>or continue with</span>
                  </div>
                )}
                {socialButtons("Sign in")}
              </div>

              <p className="coop-card-footer">
                First time here?{" "}
                <a
                  className="coop-join-link"
                  href="#signup"
                  onClick={(e) => {
                    e.preventDefault();
                    goToMode("signup");
                  }}
                >
                  Set up your Member Account
                </a>
              </p>
            </div>
          )}

          {/* VIEW 2: Sign Up */}
          {mode === "signup" && (
            <div id="signup-view" className="coop-auth-view active">
              <div>
                <h1 className="coop-login-headline">Create your account</h1>
                <ol className="coop-stepper" aria-label="Sign-up progress">
                  <li className={signupStep === 1 ? "is-current" : "is-done"} aria-current={signupStep === 1 ? "step" : undefined}><i>{signupStep > 1 ? "✓" : "1"}</i><span>Personal info</span></li>
                  <li className={signupStep === 2 ? "is-current" : ""} aria-current={signupStep === 2 ? "step" : undefined}><i>2</i><span>Sign in details</span></li>
                </ol>

                <form id="coop-registration-form" className="coop-login-form" onSubmit={handleRegisterSubmit} autoComplete="off" noValidate>
                  {signupStep === 1 && (<>
                  <div className="coop-input-row is-pair">
                    <RegField id="reg-first-name" icon="user" label="First name" error={fieldError("firstName")}>
                      <input
                        id="reg-first-name"
                        name="firstName"
                        type="text"
                        className={inputClass("firstName", "coop-pill-input has-icon")}
                        placeholder="Juan"
                        value={regFirstName}
                        onChange={(e) => { setRegFirstName(e.target.value); clearServerError("firstName"); }}
                        autoComplete="given-name"
                        maxLength={40}
                        aria-label="First Name"
                        {...fieldA11y("firstName", "reg-first-name")}
                      />
                    </RegField>
                    <RegField id="reg-last-name" icon="user" label="Last name" error={fieldError("lastName")}>
                      <input
                        id="reg-last-name"
                        name="lastName"
                        type="text"
                        className={inputClass("lastName", "coop-pill-input has-icon")}
                        placeholder="Dela Cruz"
                        value={regLastName}
                        onChange={(e) => { setRegLastName(e.target.value); clearServerError("lastName"); }}
                        autoComplete="family-name"
                        maxLength={40}
                        aria-label="Last Name"
                        {...fieldA11y("lastName", "reg-last-name")}
                      />
                    </RegField>
                  </div>

                  <RegField id="reg-phone" icon="phone" label="Mobile number" error={fieldError("phone")}>
                    <input
                      id="reg-phone"
                      name="phone"
                      type="tel"
                      inputMode="tel"
                      className={inputClass("phone", "coop-pill-input has-icon")}
                      placeholder="09171234567"
                      value={regPhone}
                      onChange={(e) => { setRegPhone(e.target.value.replace(/[^\d+\s()-]/g, "")); clearServerError("phone"); }}
                      autoComplete="tel"
                      maxLength={20}
                      aria-label="Mobile Number"
                      {...fieldA11y("phone", "reg-phone")}
                    />
                  </RegField>
                  <p className="coop-auth-subtext" style={{ margin: "0 0 4px", fontSize: "0.82rem" }}>
                    Your Cooperative No. ID will be assigned automatically when your account is created.
                  </p>

                  <RegField id="reg-address" icon="pin" label="Address" error={fieldError("address")}>
                    <input
                      id="reg-address"
                      name="address"
                      type="text"
                      className={inputClass("address", "coop-pill-input has-icon")}
                      placeholder="Poblacion, Kalilangan, Bukidnon"
                      value={regAddress}
                      onChange={(e) => { setRegAddress(e.target.value); clearServerError("address"); }}
                      autoComplete="street-address"
                      maxLength={150}
                      aria-label="Address"
                      {...fieldA11y("address", "reg-address")}
                    />
                  </RegField>
                  </>)}

                  {signupStep === 2 && (<>
                  <RegField id="reg-username" icon="user" label="Username" error={fieldError("username")}>
                    <input
                      id="reg-username"
                      name="username"
                      type="text"
                      className={inputClass("username", "coop-pill-input has-icon")}
                      placeholder="juandelacruz"
                      value={regUsername}
                      onChange={(e) => { setRegUsername(e.target.value.replace(/\s/g, "")); clearServerError("username"); }}
                      autoComplete="username"
                      maxLength={30}
                      aria-label="Username"
                      {...fieldA11y("username", "reg-username")}
                    />
                  </RegField>

                  <RegField id="reg-email" icon="mail" label="Email address" error={fieldError("email")}>
                    <input
                      id="reg-email"
                      name="email"
                      type="email"
                      className={inputClass("email", "coop-pill-input has-icon")}
                      placeholder="juandelacruz@gmail.com"
                      value={regEmail}
                      onChange={(e) => { setRegEmail(e.target.value.replace(/\s/g, "")); clearServerError("email"); }}
                      autoComplete="email"
                      maxLength={120}
                      aria-label="Email Address"
                      {...fieldA11y("email", "reg-email")}
                    />
                  </RegField>

                  <div className="coop-input-row is-pair">
                    <RegField id="reg-password" icon="lock" label="Password" error={fieldError("password")}>
                      <input
                        id="reg-password"
                        name="password"
                        type={showRegPassword ? "text" : "password"}
                        className={inputClass("password", "coop-pill-input has-icon coop-password-input")}
                        placeholder="8+ characters"
                        value={regPassword}
                        onChange={(e) => { setRegPassword(e.target.value); clearServerError("password"); }}
                        autoComplete="new-password"
                        maxLength={72}
                        aria-label="Create Password"
                        {...fieldA11y("password", "reg-password")}
                      />
                      <button
                        type="button"
                        className="coop-pwd-eye-btn"
                        aria-label={showRegPassword ? "Hide password" : "Show password"}
                        onClick={() => setShowRegPassword(!showRegPassword)}
                      >
                        <EyeIcon open={showRegPassword} />
                      </button>
                    </RegField>

                    <RegField id="reg-confirm-password" icon="lock" label="Confirm" error={fieldError("confirmPassword")}>
                      <input
                        id="reg-confirm-password"
                        name="confirmPassword"
                        type={showRegConfirmPassword ? "text" : "password"}
                        className={inputClass("confirmPassword", "coop-pill-input has-icon coop-password-input")}
                        placeholder="Repeat password"
                        value={regConfirmPassword}
                        onChange={(e) => setRegConfirmPassword(e.target.value)}
                        autoComplete="new-password"
                        maxLength={72}
                        aria-label="Confirm Password"
                        {...fieldA11y("confirmPassword", "reg-confirm-password")}
                      />
                      <button
                        type="button"
                        className="coop-pwd-eye-btn"
                        aria-label={showRegConfirmPassword ? "Hide password" : "Show password"}
                        onClick={() => setShowRegConfirmPassword(!showRegConfirmPassword)}
                      >
                        <EyeIcon open={showRegConfirmPassword} />
                      </button>
                    </RegField>
                  </div>

                  {regPassword && (
                    <div className="coop-pw" data-level={pwdLevel} aria-live="polite">
                      <div className="coop-pw-head">
                        <div className="coop-strength-bars" aria-hidden="true"><span /><span /><span /><span /></div>
                        <span className="coop-pw-level">{PASSWORD_LEVEL_LABELS[pwdLevel]}</span>
                      </div>
                      <ul className="coop-pw-rules" aria-label="Password requirements">
                        {PASSWORD_RULES.map((r) => {
                          const met = r.test(regPassword);
                          return (
                            <li key={r.id} className={`${met ? "is-met" : ""}${r.required ? " is-required" : ""}`}>
                              <i aria-hidden="true">{met ? "✓" : ""}</i>
                              <span>{r.label}</span>
                              <span className="sr-only">{met ? " (met)" : r.required ? " (required)" : " (optional)"}</span>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}

                  <div className="coop-login-meta coop-terms-row">
                    <label className="coop-remember-label">
                      <input
                        id="reg-terms"
                        type="checkbox"
                        checked={regTerms}
                        aria-invalid={Boolean(termsError)}
                        aria-describedby={termsError ? "reg-terms-error" : undefined}
                        onChange={(e) => {
                          // Checking opens the By-laws; the box only stays checked after "I Agree".
                          if (e.target.checked) setShowTermsModal(true);
                          else setRegTerms(false);
                        }}
                      />
                      <span>
                        I agree to the{" "}
                        <button type="button" className="coop-terms-link" onClick={() => setShowTermsModal(true)}>
                          By-laws and Rental Policies
                        </button>
                      </span>
                    </label>
                    {termsError && <span className="coop-field-error" id="reg-terms-error" role="alert">{termsError}</span>}
                  </div>

                  {recaptchaEnabled && (
                    <div className="coop-recaptcha-wrap">
                      <div id="signup-recaptcha" ref={recaptchaContainerRef}></div>
                      {recaptchaStatus === "loading" && (
                        <p className="form-feedback" role="status" style={{ margin: "4px 0 0" }}>
                          Loading "I'm not a robot" verification...
                        </p>
                      )}
                      {recaptchaStatus === "error" && (
                        <p className="form-feedback error" role="alert" style={{ margin: "4px 0 0" }}>
                          The "I'm not a robot" verification could not be loaded. Please check your connection and reload the page.
                        </p>
                      )}
                    </div>
                  )}
                  </>)}

                  {signupStep === 1 ? (
                    <button className="btn-coop-harvest" type="button" id="btn-register-next" onClick={handleSignupNext}>
                      <span>Next</span>
                    </button>
                  ) : (
                    <div className="coop-wizard-actions">
                      <button className="coop-wizard-back" type="button" onClick={() => { setSignupStep(1); setRegAttempted(false); setSignupFeedback({ message: "", isError: false }); }}>
                        Back
                      </button>
                      <button
                        className="btn-coop-harvest"
                        type="submit"
                        disabled={isRegistering || (recaptchaEnabled && !recaptchaToken)}
                        title={recaptchaEnabled && !recaptchaToken ? "Complete the 'I'm not a robot' verification first" : undefined}
                        id="btn-register-submit"
                      >
                        {isRegistering && <span className="coop-spinner" aria-hidden="true" />}
                        <span>{isRegistering ? "Creating..." : "Create Account"}</span>
                      </button>
                    </div>
                  )}

                  {signupBanner.message && (
                    <p key={signupBanner.message} className={`form-feedback ${signupBanner.isError ? "error" : ""}`} role="status">
                      {signupBanner.message}
                    </p>
                  )}
                </form>

                {showTermsModal &&
                  createPortal(
                    <div
                      className="coop-terms-overlay"
                      role="presentation"
                      onMouseDown={(e) => {
                        if (e.target === e.currentTarget) setShowTermsModal(false);
                      }}
                    >
                      <div className="coop-terms-dialog" role="dialog" aria-modal="true" aria-labelledby="coop-terms-title">
                        <h2 id="coop-terms-title">By-laws and Rental Policies</h2>
                        <div className="coop-terms-body" tabIndex={0}>
                          <h3>Cooperative By-laws</h3>
                          <ol>
                            <li>Only verified cooperative members in good standing may reserve machinery.</li>
                            <li>Each member keeps one account. Account details must be true and current.</li>
                            <li>Members must follow decisions of the Board and the Machinery Manager.</li>
                            <li>Accounts that break these by-laws may be suspended or archived.</li>
                          </ol>
                          <h3>Rental Policies</h3>
                          <ol>
                            <li>A booking is confirmed only after the manager approves it.</li>
                            <li>Rental fees, fuel and operator charges follow the posted rate schedule and are paid as the cooperative requires.</li>
                            <li>Use machinery only for the approved purpose, area and schedule. Subletting is not allowed.</li>
                            <li>The member is responsible for damage, loss or misuse caused during the rental period.</li>
                            <li>Cancel at least 24 hours before the schedule. Late cancellations and no-shows may be charged.</li>
                            <li>Return machinery on time and in the condition received. Late returns may add charges.</li>
                          </ol>
                          <h3>Data privacy</h3>
                          <p>Your personal information is used only for membership, booking and billing, and is handled under the Data Privacy Act of 2012.</p>
                        </div>
                        <div className="coop-terms-actions">
                          <button type="button" className="coop-terms-btn is-secondary" onClick={() => setShowTermsModal(false)}>
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="coop-terms-btn"
                            autoFocus
                            onClick={() => {
                              setRegTerms(true);
                              setShowTermsModal(false);
                            }}
                          >
                            I Agree
                          </button>
                        </div>
                      </div>
                    </div>,
                    document.body
                  )}

                {signupStep === 1 && (<>
                {googleEnabled && (
                  <div className="coop-auth-divider">
                    <span>or sign up with</span>
                  </div>
                )}
                {socialButtons("Sign up")}
                </>)}
              </div>

              <p className="coop-card-footer">
                Already a registered member?{" "}
                <a
                  className="coop-join-link"
                  href="#login"
                  onClick={(e) => {
                    e.preventDefault();
                    goToMode("login");
                  }}
                >
                  Log In
                </a>
              </p>
            </div>
          )}

          {/* VIEW 3: Forgot Password */}
          {mode === "forgot" && (
            <div id="forgot-view" className="coop-auth-view active">
              <div>
                <h1 className="coop-login-headline">Account recovery</h1>
                <p className="coop-auth-subtext">
                  Enter your email, username, or cooperative ID. We’ll send a reset link to the email on your account.
                </p>

                <form className="coop-login-form" onSubmit={handleForgotSubmit} autoComplete="off">
                  <RegField id="forgot-login-identifier" icon="mail" label="Username, email or Cooperative ID">
                    <input
                      id="forgot-login-identifier"
                      name="forgotIdentifier"
                      type="text"
                      className="coop-pill-input has-icon"
                      placeholder="juandelacruz@gmail.com"
                      value={forgotIdentifier}
                      onChange={(e) => setForgotIdentifier(e.target.value)}
                      required
                      autoFocus
                    />
                  </RegField>

                  <AdminPasswordOption checked={requestAdminPassword} disabled={isSubmittingForgot}
                    onChange={setRequestAdminPassword} />

                  <button className="btn-coop-harvest" type="submit" disabled={isSubmittingForgot} id="btn-forgot-submit">
                    {isSubmittingForgot && <span className="coop-spinner" aria-hidden="true" />}
                    <span>{isSubmittingForgot ? "Sending Reset Link..." : "Send Reset Link"}</span>
                  </button>

                  {forgotFeedback.message && (
                    <p
                      key={forgotFeedback.message}
                      className={`form-feedback ${forgotFeedback.isError ? "is-error" : "is-success"}`}
                      role="status"
                    >
                      {forgotFeedback.message}
                    </p>
                  )}
                </form>
              </div>

              <p className="coop-card-footer">
                Remember your credentials?{" "}
                <a
                  className="coop-join-link"
                  href="#login"
                  onClick={(e) => {
                    e.preventDefault();
                    goToMode("login");
                  }}
                >
                  &larr; Return to Sign In
                </a>
              </p>
            </div>
          )}
        </section>

        {/* Right Column: Info Hub Card */}
        <div className="coop-right-col">
          <LoginInfoHub tab={infoTab} onTabChange={setInfoTab} fleet={fleet} website={website}
            support={{ ...organization, phone: organization.phone || support.phone, email: organization.email || support.email }} />
          {(website.announcement || organization.name || organization.description || website.bylaws || website.policy) && (
            <section className="coop-portal-information" aria-label="Cooperative information">
              {website.announcement && <p>{website.announcement}</p>}
              {organization.name && <h2>{organization.name}</h2>}
              {organization.description && <p>{organization.description}</p>}
              {website.bylaws && <details><summary>Cooperative bylaws</summary><p>{website.bylaws}</p></details>}
              {website.policy && <details><summary>Cooperative policies</summary><p>{website.policy}</p></details>}
            </section>
          )}
        </div>
      </main>

      {/* Mobile Copyright Footer */}
      <footer className="coop-mobile-footer">
        <p className="coop-mobile-copy">
          {website.footer || `© ${new Date().getFullYear()} KIMPC Cooperative Machinery Rental • All rights reserved`}
        </p>
      </footer>
    </div>
  );
}
