// Generates src/styles/dark-auto.css: a dark-theme counterpart for every light surface,
// dark text colour and light border declared in the app's own stylesheets.
//
//   node scripts/gen-dark-theme.mjs
//
// Re-run after editing the source stylesheets. Hand-written overrides that already sit under
// `[data-theme="dark"]` are skipped, and they still win over generated rules because
// main.jsx loads dark-auto.css first.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postcss from "postcss";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCES = [
  "src/styles/styles.css",
  "src/styles/admin-kimpc.css",
  "src/styles/member-portal.css",
  "src/styles/booking-approvals-fixes.css",
  "src/pages/Admin/account-dialog.css",
  "src/pages/Admin/admin-dashboard.css",
];
const OUT = "src/styles/dark-auto.css";

// ---------- colour helpers ----------
function parseColor(token) {
  const t = token.trim().toLowerCase();
  if (t === "white") return { r: 255, g: 255, b: 255, a: 1 };
  if (t === "black") return { r: 0, g: 0, b: 0, a: 1 };
  let m = t.match(/^#([0-9a-f]{3,8})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join("");
    if (h.length !== 6 && h.length !== 8) return null;
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
    };
  }
  m = t.match(/^rgba?\(([^)]+)\)$/);
  if (m) {
    const p = m[1].split(/[\s,/]+/).filter(Boolean).map((v) => (v.endsWith("%") ? (parseFloat(v) / 100) : parseFloat(v)));
    if (p.length < 3 || p.some((v) => Number.isNaN(v))) return null;
    return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
  }
  return null;
}

function toHsl({ r, g, b }) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0, s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return { h, s, l };
}

// Slate / navy shades (blue-grey) behave like neutrals, not like tinted colours.
function neutralize(hsl) {
  if (hsl.h >= 195 && hsl.h <= 265 && hsl.s < 0.6) return { ...hsl, s: 0 };
  return hsl;
}

const hex = (c) => "#" + [c.r, c.g, c.b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
const hsla = (h, s, l, a) => `hsla(${Math.round(h)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%, ${+a.toFixed(2)})`;

// Light surface -> dark surface
function mapBackground(c) {
  const { h, s, l } = neutralize(toHsl(c));
  if (l < 0.78) return null; // already mid/dark: leave alone
  if (s < 0.16) {
    const a = c.a;
    let base;
    if (l >= 0.985) base = { r: 30, g: 41, b: 59 }; // card
    else if (l >= 0.955) base = { r: 23, g: 32, b: 51 }; // subtle
    else if (l >= 0.9) base = { r: 38, g: 51, b: 72 }; // hover / raised
    else base = { r: 51, g: 65, b: 85 };
    return a < 1 ? `rgba(${base.r}, ${base.g}, ${base.b}, ${+a.toFixed(2)})` : hex(base);
  }
  // tinted (green, red, amber, blue...) -> translucent hue over the dark card
  return hsla(h, Math.min(0.7, s + 0.1), 0.5, 0.16 * (c.a < 1 ? c.a : 1));
}

// Dark text -> light text
function mapText(c) {
  const { h, s, l } = neutralize(toHsl(c));
  if (c.a < 0.5) return null;
  if (s < 0.16) {
    if (l < 0.2) return "#f1f5f9";
    if (l < 0.35) return "#dbe3ee";
    if (l < 0.58) return "#aab6c8";
    return null;
  }
  if (l < 0.6) return hsla(h, 0.72, 0.74, 1);
  return null;
}

// Light border -> dark border
function mapBorder(c) {
  const { h, s, l } = neutralize(toHsl(c));
  if (l < 0.78) return null;
  if (s < 0.16) return c.a < 1 ? `rgba(148, 163, 184, ${+Math.min(c.a, 0.3).toFixed(2)})` : "#334155";
  return hsla(h, 0.5, 0.5, 0.35);
}

const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|\bwhite\b/g;
function remap(value, fn) {
  let changed = false;
  const out = value.replace(COLOR_RE, (tok) => {
    const c = parseColor(tok);
    if (!c) return tok;
    const m = fn(c);
    if (!m) return tok;
    changed = true;
    return m;
  });
  return changed ? out : null;
}

function mapperFor(prop) {
  if (/^background(-color|-image)?$/.test(prop)) return mapBackground;
  if (prop === "color") return mapText;
  if (/^(border|outline)(-(top|right|bottom|left))?(-color)?$/.test(prop)) return mapBorder;
  return null;
}

// ---------- generation ----------
const SKIP_PARENTS = new Set(["keyframes", "-webkit-keyframes", "font-face", "property"]);
const prefix = (sel) => {
  const s = sel.trim();
  if (!s) return null;
  if (s.includes('[data-theme="dark"]') || s.includes("[data-theme='dark']") || s.includes("data-theme=dark")) return null;
  if (s === ":root" || s === "html") return null;
  if (s === "body") return '[data-theme="dark"] body';
  if (s.startsWith("body ") || s.startsWith("body.") || s.startsWith("body:")) return '[data-theme="dark"] ' + s;
  return '[data-theme="dark"] ' + s;
};

function atChain(node) {
  const chain = [];
  for (let p = node.parent; p && p.type !== "root"; p = p.parent) {
    if (p.type !== "atrule") return null;
    if (SKIP_PARENTS.has(p.name)) return null;
    chain.unshift(p);
  }
  return chain;
}

const out = postcss.root();
out.append(postcss.comment({ text: " AUTO-GENERATED by scripts/gen-dark-theme.mjs. Do not edit by hand. " }));
let ruleCount = 0;

for (const rel of SOURCES) {
  const file = path.join(root, rel);
  const css = fs.readFileSync(file, "utf8");
  const tree = postcss.parse(css, { from: file });
  const groups = new Map(); // atrule-chain key -> { chain, rules: [] }

  tree.walkRules((rule) => {
    const chain = atChain(rule);
    if (chain === null) return;
    const sels = rule.selectors.map(prefix).filter(Boolean);
    if (!sels.length) return;
    const decls = [];
    rule.walkDecls((d) => {
      if (d.parent !== rule) return;
      const mapper = mapperFor(d.prop.toLowerCase());
      if (!mapper) return;
      const v = remap(d.value, mapper);
      if (v) decls.push({ prop: d.prop, value: v, important: d.important });
    });
    if (!decls.length) return;
    const key = chain.map((a) => `@${a.name} ${a.params}`).join(" >> ");
    if (!groups.has(key)) groups.set(key, { chain, rules: [] });
    groups.get(key).rules.push({ sels, decls });
  });

  out.append(postcss.comment({ text: ` ${rel} ` }));
  for (const { chain, rules } of groups.values()) {
    let container = out;
    for (const a of chain) {
      const wrap = postcss.atRule({ name: a.name, params: a.params });
      container.append(wrap);
      container = wrap;
    }
    for (const { sels, decls } of rules) {
      const r = postcss.rule({ selectors: sels });
      for (const d of decls) r.append(postcss.decl({ prop: d.prop, value: d.value, important: d.important }));
      container.append(r);
      ruleCount++;
    }
  }
}

fs.writeFileSync(path.join(root, OUT), out.toString().replace(/\n{3,}/g, "\n\n") + "\n");
console.log(`wrote ${OUT}: ${ruleCount} rules`);

// ---------- inline-style net ----------
// JSX style={{ background: "#fff" }} cannot be reached by class selectors. The browser serialises
// those as `background: rgb(255, 255, 255)`, so every colour literal found in the source gets an
// attribute selector (with !important, because inline styles outrank selectors).
function walk(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (/\.(jsx|js)$/.test(e.name) && !/Login|ForgotPassword|ResetPassword|Registration|Activate|TemporaryPassword/.test(e.name)) acc.push(p);
  }
  return acc;
}
const literals = new Set();
for (const f of walk(path.join(root, "src"))) {
  const src = fs.readFileSync(f, "utf8");
  for (const m of src.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g)) literals.add(m[0].toLowerCase());
}
const ser = (c) => (c.a < 1 ? `rgba(${c.r}, ${c.g}, ${c.b}, ${+c.a.toFixed(3)})` : `rgb(${c.r}, ${c.g}, ${c.b})`);
const net = postcss.root();
net.append(postcss.comment({ text: " inline-style net (colour literals found in JSX) " }));
const seenSer = new Set();
for (const lit of [...literals].sort()) {
  const c = parseColor(lit);
  if (!c || seenSer.has(ser(c))) continue;
  seenSer.add(ser(c));
  const s = ser(c);
  const bg = mapBackground(c);
  const tx = mapText(c);
  const bd = mapBorder(c);
  const D = '[data-theme="dark"] ';
  if (bg) {
    net.append(postcss.rule({ selectors: [`${D}[style^="background: ${s}"]`, `${D}[style*="; background: ${s}"]`], nodes: [postcss.decl({ prop: "background", value: bg, important: true })] }));
    net.append(postcss.rule({ selectors: [`${D}[style^="background-color: ${s}"]`, `${D}[style*="; background-color: ${s}"]`], nodes: [postcss.decl({ prop: "background-color", value: bg, important: true })] }));
  }
  if (tx) {
    net.append(postcss.rule({ selectors: [`${D}[style^="color: ${s}"]`, `${D}[style*="; color: ${s}"]`], nodes: [postcss.decl({ prop: "color", value: tx, important: true })] }));
  }
  if (bd) {
    net.append(postcss.rule({ selectors: [`${D}[style*="solid ${s}"]`], nodes: [postcss.decl({ prop: "border-color", value: bd, important: true })] }));
  }
}
fs.appendFileSync(path.join(root, OUT), net.toString().replace(/\n{3,}/g, "\n\n") + "\n");
console.log(`appended inline net for ${seenSer.size} colours`);
