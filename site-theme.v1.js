/* Sitewide theme toggle for legacy pages (same behaviour as the homepage toggle in home.v1.js).
   theme-init.v1.js has already set html[data-theme]. This adds the toggle button to the
   header (outside <nav>, so inner-turn.js's nav rewrite leaves it alone), saves the choice,
   follows the system setting while no choice is saved and keeps <meta name=theme-color> in step.
   Touches no form. */
(() => {
  'use strict';
  const root = document.documentElement;
  if (!root.hasAttribute('data-theme')) return;
  const KEY = 'it-theme';
  const COLORS = { light: '#f6f4ef', dark: '#0e0d0b' };
  const mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const stored = () => { try { return localStorage.getItem(KEY); } catch (e) { return null; } };
  let btn = null;

  const apply = (theme, animate) => {
    if (animate && !reduce) {
      root.classList.add('theme-switching');
      clearTimeout(apply.t);
      apply.t = setTimeout(() => root.classList.remove('theme-switching'), 420);
    }
    root.setAttribute('data-theme', theme);
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', COLORS[theme]));
    if (btn) {
      const next = theme === 'dark' ? 'light' : 'dark';
      btn.setAttribute('aria-label', `Switch to ${next} theme`);
      btn.setAttribute('title', `Switch to ${next} theme`);
    }
  };

  const mount = () => {
    if (document.getElementById('theme-toggle')) { btn = document.getElementById('theme-toggle'); }
    else {
      const header = document.querySelector('body > header, header.nav, header');
      if (!header) return;
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'theme-toggle';
      btn.className = 'theme-toggle';
      btn.innerHTML = '<svg class="icon-sun" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'
        + '<svg class="icon-moon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M19.5 14.6A7.6 7.6 0 0 1 9.4 4.5a7.6 7.6 0 1 0 10.1 10.1z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';
      const menu = header.querySelector(':scope > .menu');
      if (menu) header.insertBefore(btn, menu); else header.appendChild(btn);
    }
    // Portal login icon: same circle as the theme toggle, placed immediately before it.
    if (btn && btn.parentNode && !btn.parentNode.querySelector(':scope > .portal-link')) {
      const portal = document.createElement('a');
      portal.className = 'portal-link';
      portal.href = '/progress/login.html';
      portal.rel = 'nofollow';
      portal.setAttribute('aria-label', 'Portal login');
      portal.setAttribute('title', 'Portal login');
      portal.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><circle cx="12" cy="8.2" r="3.4" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M5.2 19.4c.8-3.5 3.4-5.3 6.8-5.3s6 1.8 6.8 5.3" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
      btn.parentNode.insertBefore(portal, btn);
    }
    btn.addEventListener('click', () => {
      const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(KEY, next); } catch (e) {}
      apply(next, true);
    });
    apply(root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light', false);
  };

  mq?.addEventListener?.('change', (e) => { if (!stored()) apply(e.matches ? 'dark' : 'light', true); });
  // Another tab changed the choice: follow it.
  window.addEventListener('storage', (e) => { if (e.key === KEY && (e.newValue === 'light' || e.newValue === 'dark')) apply(e.newValue, true); });
  // a11y: horizontally scrolling reels must be reachable by keyboard (WCAG 2.1.1).
  const reels = () => document.querySelectorAll('.reel').forEach((r) => {
    if (r.scrollWidth > r.clientWidth + 2 && !r.querySelector('a,button,input,select,textarea,[tabindex]') && !r.hasAttribute('tabindex')) r.setAttribute('tabindex', '0');
  });
  // theme-init.v1.js reserved space for the event bar; inner-turn.js has inserted it (or not)
  // by the next task, so drop the reservation so a dismissed bar does not leave a gap.
  const start = () => { mount(); reels(); setTimeout(() => root.classList.remove('eb-pending'), 0); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
