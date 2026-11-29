import { useEffect, useState } from "react";

const preferenceEvent = "kimpc:admin-notification-preferences";
const preferenceKey = (email) => "kimpc-admin-notification-preferences:" + (email || "");
const defaults = { approval: true, otp: true, booking: true, cancellation: true, compactSidebar: false, showRole: true };

function readPreferences(email) {
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey(email)) || "{}");
    return {
      approval: saved?.approval !== false,
      otp: saved?.otp !== false,
      booking: saved?.booking !== false,
      cancellation: saved?.cancellation !== false,
      compactSidebar: saved?.compactSidebar === true,
      showRole: saved?.showRole !== false,
    };
  } catch {
    return defaults;
  }
}

export function useAdminNotificationPreferences(email) {
  const [preferences, setPreferences] = useState(() => readPreferences(email));
  useEffect(() => {
    const sync = () => setPreferences(readPreferences(email));
    window.addEventListener(preferenceEvent, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(preferenceEvent, sync);
      window.removeEventListener("storage", sync);
    };
  }, [email]);

  const savePreferences = (next) => {
    try {
      localStorage.setItem(preferenceKey(email), JSON.stringify(next));
      window.dispatchEvent(new Event(preferenceEvent));
      return true;
    } catch {
      return false;
    }
  };

  return { preferences, savePreferences };
}
