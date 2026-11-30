export const systemSettingsBase = "/admin/system-settings";

export const systemSettingsPages = [
  { id: "organization", label: "Organization Information", icon: "profile", description: "Manage the public organization profile shown on the sign-in page." },
  { id: "branding", label: "Branding & Appearance", icon: "layers", description: "Set the public sign-in identity and browser tab icon.",
    unavailable: "A separate portal-wide logo, shared brand colors, and a global theme are not configurable. Personal themes are available in My Settings.",
    links: [["My Settings appearance", "/admin/settings?tab=appearance"]] },
  { id: "website", label: "Website Content", icon: "live", description: "Edit the welcome heading, announcement, and footer on the public sign-in page.",
    unavailable: "Banner uploads, standalone homepage sections, and FAQ editing need a website content editor. Public contact and About information are managed under Organization Information." },
  { id: "payment", label: "Payment Settings", icon: "tag", description: "Manage rental payment rules, refunds, receipts, and alerts." },
  { id: "notifications", label: "Notifications", icon: "bell", description: "Manage the system-wide push notification service.",
    toggles: [["oneSignalEnabled", "Web push notifications", "Allow the system to send web push alerts through OneSignal."]],
    unavailable: "Global email preferences, reminder schedules, payment alerts, and message templates need backend controls." },
  { id: "security", label: "Security Settings", icon: "badge", description: "Manage supported sign-in and account recovery protections.",
    toggles: [
      ["recaptchaEnabled", "reCAPTCHA", "Require a bot protection check where the authentication flow supports it."],
      ["emailResetEnabled", "Password reset emails", "Allow password reset links to be sent to registered email addresses."],
    ],
    unavailable: "Password requirements, session lifetimes, and lockout rules are enforced by the system and do not have editable global controls." },
];
