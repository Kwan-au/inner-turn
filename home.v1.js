/* Homepage behaviour: theme toggle, mobile menu, theme-color sync, pageview beacon.
   The quote form is driven only by /quote.v2.js; nothing here touches #lq. */
(() => {
  'use strict';
  const root = document.documentElement;
  const KEY = 'it-theme';
  const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  const COLORS = { light: '#f6f4ef', dark: '#0e0d0b' };
  const btn = document.getElementById('theme-toggle');

  const stored = () => { try { return localStorage.getItem(KEY); } catch (e) { return null; } };
  const apply = (theme) => {
    root.setAttribute('data-theme', theme);
    if (metaTheme) metaTheme.setAttribute('content', COLORS[theme]);
    if (btn) {
      const next = theme === 'dark' ? 'light' : 'dark';
      btn.setAttribute('aria-label', `Switch to ${next} theme`);
      btn.setAttribute('title', `Switch to ${next} theme`);
    }
  };
  apply(root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
  // Enable colour transitions only after first paint, so load never animates.
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('theme-ready')));

  btn?.addEventListener('click', () => {
    const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(KEY, next); } catch (e) {}
    apply(next);
  });
  // No stored choice: keep following the system setting live.
  mq?.addEventListener?.('change', (e) => { if (!stored()) apply(e.matches ? 'dark' : 'light'); });

  // Mobile menu (disclosure). Without JS the nav is always visible.
  root.classList.add('has-js-nav');
  const menu = document.getElementById('menu-toggle');
  const nav = document.getElementById('primary-nav');
  const setMenu = (open) => {
    menu?.setAttribute('aria-expanded', String(open));
    menu?.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    document.body.classList.toggle('menu-open', open);
  };
  menu?.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') !== 'true'));
  nav?.querySelectorAll('a').forEach((a) => a.addEventListener('click', () => setMenu(false)));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menu?.getAttribute('aria-expanded') === 'true') { setMenu(false); menu.focus(); }
  });
  window.matchMedia?.('(min-width: 1080px)').addEventListener?.('change', (e) => { if (e.matches) setMenu(false); });

  // Viewport reveals: one observer, one class. Content stays visible without .js-motion.
  if (root.classList.contains('js-motion') && 'IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        en.target.classList.add('is-in');
        io.unobserve(en.target);
      });
    }, { threshold: 0.14, rootMargin: '0px 0px -8% 0px' });
    document.querySelectorAll('.process, .packages, .pricing-grid').forEach((el) => io.observe(el));
  }

  // Same pageview beacon as /inner-turn.js.
  try {
    const payload = JSON.stringify({
      path: location.pathname.slice(0, 180),
      ref: document.referrer ? new URL(document.referrer).host : ''
    });
    const body = new Blob([payload], { type: 'application/json' });
    if (navigator.sendBeacon) navigator.sendBeacon('/api/pageview', body);
    else fetch('/api/pageview', { method: 'POST', body: payload, keepalive: true, headers: { 'content-type': 'application/json' } });
  } catch (_) { /* ignore */ }
})();
