/* Light / dark toggle for every /progress/ page (admin, manager and cleaner dashboards).
   Same behaviour and same saved choice (localStorage "it-theme", html[data-theme]) as the public site,
   so a choice made here carries over to innerturn.com.au and back. /theme-init.v1.js has already set
   data-theme before paint. CSP-safe: external file, no inline handlers or styles. Touches no auth logic. */
(function () {
  'use strict';
  var root = document.documentElement;
  if (!root.hasAttribute('data-theme')) return;
  var KEY = 'it-theme';
  var COLORS = { light: '#f6f5f2', dark: '#0e0d0b' };
  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var btn = null;
  function stored() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }

  function apply(theme, animate) {
    if (animate && !reduce) {
      root.classList.add('theme-switching');
      clearTimeout(apply.t);
      apply.t = setTimeout(function () { root.classList.remove('theme-switching'); }, 420);
    }
    root.setAttribute('data-theme', theme);
    var metas = document.querySelectorAll('meta[name="theme-color"]');
    for (var i = 0; i < metas.length; i++) metas[i].setAttribute('content', COLORS[theme]);
    if (btn) {
      var next = theme === 'dark' ? 'light' : 'dark';
      btn.setAttribute('aria-label', 'Switch to ' + next + ' theme');
      btn.setAttribute('title', 'Switch to ' + next + ' theme');
    }
  }

  function mount() {
    btn = document.getElementById('theme-toggle');
    if (!btn) {
      var bar = document.querySelector('header.topbar');
      if (!bar) return;
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'theme-toggle';
      btn.className = 'theme-toggle';
      bar.appendChild(btn);
    }
    if (!btn.querySelector('svg')) {
      btn.innerHTML = '<svg class="icon-sun" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'
        + '<svg class="icon-moon" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M19.5 14.6A7.6 7.6 0 0 1 9.4 4.5a7.6 7.6 0 1 0 10.1 10.1z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';
    }
    btn.addEventListener('click', function () {
      var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(KEY, next); } catch (e) {}
      apply(next, true);
    });
    apply(root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light', false);
  }

  if (mq && mq.addEventListener) mq.addEventListener('change', function (e) { if (!stored()) apply(e.matches ? 'dark' : 'light', true); });
  window.addEventListener('storage', function (e) { if (e.key === KEY && (e.newValue === 'light' || e.newValue === 'dark')) apply(e.newValue, true); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
