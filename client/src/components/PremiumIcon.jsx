import React from "react";

/*
  Minimal line icon set for the login page: 24px grid, 1.5px rounded stroke, no fill.
*/

export function PremiumIconDefs() {
  return (
    <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="pi-fill" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#bbf7d0" />
          <stop offset="55%" stopColor="#4ade80" />
          <stop offset="100%" stopColor="#fde68a" />
        </linearGradient>
      </defs>
    </svg>
  );
}

// Minimal line icons: stroke only, no fill.
const F = {};

const GLYPHS = {
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="m16 16 4 4" />
    </>
  ),
  fleet: (
    <>
      <circle cx="7" cy="16" r="3.6" {...F} />
      <circle cx="18.2" cy="17.4" r="2.2" {...F} />
      <path d="M10.4 15.4h5.2M7 12.4V6.2h4.4l1.3 3.6H17l3 5.4" />
      <path d="M12.7 9.8V6.2" />
    </>
  ),
  steps: (
    <>
      <circle cx="6" cy="18" r="2.3" {...F} />
      <circle cx="18" cy="6" r="2.3" {...F} />
      <path d="M8.3 18H14a3 3 0 0 0 0-6h-4a3 3 0 0 1 0-6h5.7" />
    </>
  ),
  benefits: (
    <>
      <path d="M12 3l7.5 3v5.4c0 4.5-3 7.9-7.5 9.6-4.5-1.7-7.5-5.1-7.5-9.6V6L12 3z" {...F} />
      <path d="m8.6 12.1 2.4 2.4 4.4-4.9" />
    </>
  ),
  contact: (
    <>
      <path d="M4 14v-2a8 8 0 0 1 16 0v2" />
      <path d="M4 14h3.2v5H5.4A1.4 1.4 0 0 1 4 17.6V14zM20 14h-3.2v5h1.8a1.4 1.4 0 0 0 1.4-1.4V14z" {...F} />
      <path d="M17.6 19.2c0 1.4-2.4 2-5.6 2" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21.5s7-6.1 7-11.8a7 7 0 0 0-14 0c0 5.7 7 11.8 7 11.8z" {...F} />
      <circle cx="12" cy="9.6" r="2.4" />
    </>
  ),
  phone: (
    <path
      d="M21.5 16.9v2.8a2 2 0 0 1-2.2 2 19.6 19.6 0 0 1-8.5-3 19.3 19.3 0 0 1-6-6 19.6 19.6 0 0 1-3-8.6A2 2 0 0 1 3.8 2h2.8a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L7.6 9.9a16 16 0 0 0 6 6l1.3-1.2a2 2 0 0 1 2.1-.5c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"
      {...F}
    />
  ),
  mail: (
    <>
      <rect x="2.8" y="5" width="18.4" height="14" rx="2.4" {...F} />
      <path d="m3.4 7.4 8.6 6 8.6-6" />
    </>
  ),
  units: (
    <>
      <path d="M12 3 20 7.5v9L12 21l-8-4.5v-9L12 3z" {...F} />
      <path d="M4.3 7.7 12 12l7.7-4.3M12 12v8.8" />
    </>
  ),
  ready: (
    <>
      <circle cx="12" cy="12" r="9" {...F} />
      <path d="m8.2 12.3 2.5 2.5 5-5.3" />
    </>
  ),
  wrench: (
    <path
      d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9l-3.8 3.8z"
      {...F}
    />
  ),
  layers: (
    <>
      <path d="m12 3 9 4.8-9 4.8-9-4.8L12 3z" {...F} />
      <path d="m3 12.2 9 4.8 9-4.8M3 16.4l9 4.8 9-4.8" />
    </>
  ),
  userPlus: (
    <>
      <circle cx="9.5" cy="7.5" r="3.7" {...F} />
      <path d="M2.8 20.6v-1.5a4.6 4.6 0 0 1 4.6-4.6h4.2a4.6 4.6 0 0 1 4.6 4.6v1.5M19 8.5v5.6M21.8 11.3h-5.6" />
    </>
  ),
  calendar: (
    <>
      <rect x="3.2" y="4.6" width="17.6" height="16.2" rx="2.6" {...F} />
      <path d="M16.2 2.8v3.6M7.8 2.8v3.6M3.2 10h17.6" />
    </>
  ),
  badge: (
    <>
      <path d="M12 2.8l2.4 1.7 2.9-.1.9 2.8 2.3 1.8-.9 2.7.9 2.8-2.3 1.7-.9 2.8-2.9-.1L12 21.2l-2.4-1.7-2.9.1-.9-2.8-2.3-1.7.9-2.8-.9-2.7 2.3-1.8.9-2.8 2.9.1L12 2.8z" {...F} />
      <path d="m8.9 12.2 2.1 2.1 4.1-4.4" />
    </>
  ),
  tag: (
    <>
      <path d="M3.2 12.1V4.2h7.9l9.6 9.6-7.9 7.9-9.6-9.6z" {...F} />
      <circle cx="7.9" cy="8.9" r="1.3" />
    </>
  ),
  profile: (
    <>
      <circle cx="12" cy="8" r="3.5" />
      <path d="M5 21v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2" />
    </>
  ),
  drivers: (
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="2" />
      <path d="M4 9l6 2m4 0 6-2m-8 5v7" />
    </>
  ),
  operator: (
    <>
      <path d="M5 12.6v-1.4a7 7 0 0 1 14 0v1.4" />
      <path d="M3.6 12.6h16.8v2.2H3.6z" {...F} />
      <path d="M9.4 6.2V4.6h5.2v1.6" />
      <path d="M6 20.6v-1.1a3.6 3.6 0 0 1 3.6-3.6h4.8a3.6 3.6 0 0 1 3.6 3.6v1.1" />
    </>
  ),
  live: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="3" {...F} />
      <path d="M6.2 13h2.6l1.7-4.6 3 8.2 1.7-3.6h2.6" />
    </>
  ),
  bell: (
    <>
      <path d="M18 8.4a6 6 0 0 0-12 0c0 6.8-3 8.6-3 8.6h18s-3-1.8-3-8.6z" {...F} />
      <path d="M13.8 20.6a2 2 0 0 1-3.6 0" />
    </>
  ),
  edit: <path d="m14 5 5 5M4 20l1-5L16 4a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L9 19l-5 1Z" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
};

export default function PremiumIcon({ name, size = 22, strokeWidth = 1.5, className = "" }) {
  return (
    <svg
      className={`premium-icon ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {GLYPHS[name]}
    </svg>
  );
}
