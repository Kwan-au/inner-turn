#!/usr/bin/env node
/* Generates theme-*.v1.css: token-mapped copies of every colour declaration in the legacy
   stylesheets, so old pages follow the homepage light/dark tokens (see site-theme.v1.css).
   Each override keeps the original selector (prefixed with :root[data-theme] for a fixed
   specificity bump), importance, media query and source order, so the legacy cascade is
   mirrored exactly; only colours change. Without JS (no data-theme) nothing applies.
   Dev-only. Not run in the Netlify build. Usage:
     npx -y -p postcss@8 node scripts/build-theme-overrides.mjs   (or with postcss resolvable) */
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
let postcss;
try { postcss = require('postcss'); } catch { postcss = require(process.env.POSTCSS_PATH); }

// source -> [output, design context of the file]
const SOURCES = [
  ['inner-turn.css', 'theme-inner-turn.v1.css', 'light'],
  ['brand.v1.css', 'theme-brand.v1.css', 'dark'],
  ['cinema.v8.css', 'theme-cinema.v1.css', 'dark'],
  ['cleaners.v3.css', 'theme-cleaners.v1.css', 'dark'],
  ['quote.v2.css', 'theme-quote.v1.css', 'dark'],
  ['thread.v1.css', 'theme-thread.v1.css', 'light'],
  ['styles.v7.css', 'theme-styles.v1.css', 'dark'],
];
const DARK_SEL = /film|desk-body|login-wrap|em-|cinema|scene|title-card/;
const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)|\b(?:white|black)\b(?![-\w])/g;
const PROPS = /^(color|background|background-color|background-image|border|border-(top|right|bottom|left|block|inline)(-color)?|border-color|outline|outline-color|box-shadow|text-shadow|fill|stroke|caret-color|accent-color|text-decoration|text-decoration-color|column-rule|-webkit-text-fill-color|-webkit-tap-highlight-color)$/;

function parse(c) {
  c = c.toLowerCase().replace(/\s/g, '');
  if (c === 'white') c = '#ffffff';
  if (c === 'black') c = '#000000';
  let r, g, b, a = 1;
  if (c[0] === '#') {
    let h = c.slice(1);
    if (h.length <= 4) h = [...h].map((x) => x + x).join('');
    r = parseInt(h.slice(0, 2), 16); g = parseInt(h.slice(2, 4), 16); b = parseInt(h.slice(4, 6), 16);
    if (h.length === 8) a = parseInt(h.slice(6, 8), 16) / 255;
  } else {
    const p = c.replace(/rgba?\(|\)/g, '').split(/[,/]/).map(parseFloat);
    [r, g, b] = p; if (p.length > 3) a = p[3];
  }
  const mx = Math.max(r, g, b) / 255, mn = Math.min(r, g, b) / 255, l = (mx + mn) / 2, d = mx - mn;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d) { const R = r / 255, G = g / 255, B = b / 255; h = mx === R ? ((G - B) / d) % 6 : mx === G ? (B - R) / d + 2 : (R - G) / d + 4; h = (h * 60 + 360) % 360; }
  return { r, g, b, a, l, s, h };
}

function token(col, prop, ctx, ruleHasGoldBg, ruleInkBg) {
  const { a, l, s, h } = parse(col);
  const kind = /^(background|background-color|background-image)$/.test(prop) ? 'bg'
    : /^(color|fill|stroke|caret-color|-webkit-text-fill-color|text-decoration|text-decoration-color|accent-color)$/.test(prop) ? 'fg'
    : /shadow/.test(prop) ? 'shadow' : 'line';
  let t;
  if (s > 0.28 && h >= 22 && h <= 58 && l > 0.25 && l < 0.85) {          // golds
    t = kind === 'line' && a < 1 ? 'accent' : 'accent';
    if (kind === 'fg' && l > 0.72) t = 'accent';                           // pale gold text
  } else if (s > 0.3 && (h < 20 || h > 340)) {                            // reds / walk-away / errors
    t = 'walk';
  } else if (s > 0.25 && h > 60 && h < 260) {                             // greens/blues: status colours, keep
    return null;
  } else if (kind === 'shadow') {
    if (l < 0.3) return null;                                             // black shadows fine in both
    t = l > 0.7 ? 'ink' : 'accent';
  } else if (kind === 'bg') {
    if (l < 0.065) t = 'bg';
    else if (l < 0.105) t = 'bg-alt';
    else if (l < 0.2) t = 'surface';
    else if (l < 0.35) t = 'surface-2';
    else if (l > 0.82) t = ctx === 'dark' ? (a < 0.5 ? 'ink' : 'ink') : (l > 0.97 ? 'surface' : 'bg');
    else t = 'muted';
  } else if (kind === 'fg') {
    if (ruleHasGoldBg && l < 0.3) t = 'on-accent';
    else if (ruleInkBg) t = l >= 0.5 ? 'bg' : 'ink';                     // inverted chip: text is the page colour
    else if (l >= 0.88) t = 'ink';
    else if (l >= 0.76) t = 'ink-2';
    else if (l >= 0.5) t = 'muted';
    else if (l >= 0.3) t = ctx === 'dark' ? 'muted' : 'ink-2';
    else t = ctx === 'dark' ? 'on-accent' : 'ink';
  } else {                                                                // borders / outlines
    if (ctx === 'dark') t = l < 0.3 ? 'line' : l < 0.55 ? 'line-strong' : 'ink';
    else t = l > 0.75 ? 'line' : l > 0.4 ? 'line-strong' : 'ink';
    if (a < 1 && l > 0.9) t = 'ink';                                      // white hairlines on dark
  }
  const v = `var(--${t})`;
  return a < 0.995 ? `color-mix(in srgb, ${v} ${Math.round(a * 100)}%, transparent)` : v;
}

function bump(sel) {
  return sel.split(',').map((x) => {
    x = x.trim();
    if (/^(html|:root)\b/.test(x)) return x.replace(/^(html|:root)/, '$1[data-theme]');
    return ':root[data-theme] ' + x;
  }).join(',\n');
}

const root = process.cwd();
const generated = {};
for (const [src, out, fileCtx] of SOURCES) {
  if (!fs.existsSync(`${root}/${src}`)) continue;
  const ast = postcss.parse(fs.readFileSync(`${root}/${src}`, 'utf8'));
  const outRoot = postcss.root();
  outRoot.append(postcss.comment({ text: ` GENERATED by scripts/build-theme-overrides.mjs from /${src}. Do not edit; rerun the script. ` }));
  let n = 0;
  ast.walkRules((rule) => {
    const parents = []; let p = rule.parent;
    while (p && p.type !== 'root') { parents.unshift(p); p = p.parent; }
    if (parents.some((x) => x.type === 'atrule' && /keyframes|font-face/.test(x.name))) return;
    const darkBg = rule.nodes.some((d) => d.type === 'decl' && /^background(-color)?$/.test(d.prop) && (() => { const m = d.value.match(/#[0-9a-fA-F]{3,8}\b/); if (!m) return false; const x = parse(m[0]); return x.l < 0.3 && x.a > 0.5; })());
    const ctx = DARK_SEL.test(rule.selector) || darkBg ? 'dark' : fileCtx;
    const goldBg = rule.nodes.some((d) => d.type === 'decl' && /^background/.test(d.prop) && /#(d4b37a|c4a35a|b08f46|c4a072|98783a)/i.test(d.value));
    const lightBgInDark = (c) => { const m = c.match(/#[0-9a-fA-F]{3,8}\b|\bwhite\b/); if (!m) return false; const x = parse(m[0] === 'white' ? '#ffffff' : m[0]); return x.l > 0.82 && x.a > 0.5; };
    const inkBg = rule.nodes.some((d) => d.type === 'decl' && /^background(-color)?$/.test(d.prop) && (/var\(--(ink|charcoal)\)/.test(d.value) || (ctx === 'dark' && lightBgInDark(d.value))));
    const decls = [];
    rule.each((d) => {
      if (d.type !== 'decl' || d.prop.startsWith('--') || !PROPS.test(d.prop) || !COLOR_RE.test(d.value)) return;
      COLOR_RE.lastIndex = 0;
      let changed = false;
      const v = d.value.replace(COLOR_RE, (c) => { const t = token(c, d.prop.replace(/-(top|right|bottom|left|block|inline)/, ''), ctx, goldBg, inkBg); if (t) { changed = true; return t; } return c; });
      if (changed) decls.push(postcss.decl({ prop: d.prop, value: v, important: d.important }));
    });
    if (!decls.length) return;
    const nr = postcss.rule({ selector: bump(rule.selector) });
    decls.forEach((d) => nr.append(d));
    let node = nr;
    for (let i = parents.length - 1; i >= 0; i--) { const w = parents[i].clone({ nodes: [] }); w.append(node); node = w; }
    outRoot.append(node); n++;
  });
  generated[src] = outRoot.toString() + '\n';
  console.log(`${src}: ${n} colour rules`);
}

/* Bundle per page stack: [overrides for each legacy sheet, in the page's order] + site-theme
   + site-motion (+ signature where used). One render-blocking request per page instead of 5-7.
   Overrides only need to follow their own source in order (they carry a fixed specificity
   bump), so loading them together after the last legacy sheet mirrors the cascade. */
const CODES = { 'inner-turn.css': 'it', 'brand.v1.css': 'br', 'cinema.v8.css': 'ci', 'cleaners.v3.css': 'cl', 'quote.v2.css': 'qu', 'thread.v1.css': 'th', 'styles.v7.css': 'st' };
const SIGNATURE_PAGES = new Set(['pricing.html', 'photo-pack.html']);
const SKIP = new Set(['index.html']);
const LINK_RE = /[ \t]*<link rel="stylesheet" href="\/(?:skin-[a-z-]+|site-theme|site-motion|signature|theme-[a-z-]+)\.v1\.css" \/>\n/g;
const made = new Set();
for (const file of fs.readdirSync(root).filter((f) => f.endsWith('.html') && !SKIP.has(f)).sort()) {
  let html = fs.readFileSync(`${root}/${file}`, 'utf8').replace(LINK_RE, '');
  const sheets = [...html.matchAll(/<link rel="stylesheet" href="\/?([^"?]+)[^"]*"\s*\/?>/g)].map((m) => m[1]).filter((h) => CODES[h]);
  if (!sheets.length) continue;
  const sig = SIGNATURE_PAGES.has(file);
  const name = `skin-${sheets.map((h) => CODES[h]).join('-')}${sig ? '-sig' : ''}.v1.css`;
  if (!made.has(name)) {
    const parts = [`/* GENERATED by scripts/build-theme-overrides.mjs: ${sheets.join(' + ')} colour overrides, site-theme.v1.css, site-motion.v1.css${sig ? ', signature.v1.css' : ''}. Edit the sources and rerun. */\n`];
    sheets.forEach((h) => parts.push(generated[h] || ''));
    ['site-theme.v1.css', 'site-motion.v1.css'].concat(sig ? ['signature.v1.css'] : []).forEach((f) => parts.push(`/* ---- ${f} ---- */\n` + fs.readFileSync(`${root}/${f}`, 'utf8')));
    // Hold the event bar's space until inner-turn.js inserts it (heights measured per stack).
    const eb = sheets.includes('cinema.v8.css') ? [122, 81, 49] : [71, 65, 61];
    parts.push(`html.eb-pending body:not(.desk-body):not(:has(> #event-bar)){padding-top:${eb[0]}px}
@media (min-width:600px){html.eb-pending body:not(.desk-body):not(:has(> #event-bar)){padding-top:${eb[1]}px}}
@media (min-width:1024px){html.eb-pending body:not(.desk-body):not(:has(> #event-bar)){padding-top:${eb[2]}px}}`);
    const [head, ...body] = parts;
    const min = body.join('\n').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/\s*([{};,])\s*/g, '$1').trim();
    fs.writeFileSync(`${root}/${name}`, head + min + '\n');
    made.add(name);
  }
  // one link right after the last stylesheet
  const all = [...html.matchAll(/([ \t]*)<link rel="stylesheet" href="[^"]+"\s*\/?>\n/g)];
  const last = all[all.length - 1];
  html = html.slice(0, last.index + last[0].length) + `${last[1]}<link rel="stylesheet" href="/${name}" />\n` + html.slice(last.index + last[0].length);
  fs.writeFileSync(`${root}/${file}`, html);
}
console.log('bundles:', [...made].join(', '));
