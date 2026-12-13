/* Inner Turn homepage motion pass, v1 (13 Dec 2026). No library.
   Runs only when html.js-motion is set in the head (motion allowed). Adds html.hm-on and:
   hero parallax (rAF, transform only, paused off-screen), once-only scroll reveals for blocks
   that start below the fold, header shadow state and a scroll progress line.
   Never touches the quote form's fields or steps: only the .uf-wrap container is revealed. */
(() => {
  'use strict';
  const root = document.documentElement;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || !root.classList.contains('js-motion')) return;
  root.classList.add('hm-on');

  const run = () => {
    const vh = () => window.innerHeight;
    const header = document.getElementById('site-head');

    /* Hero parallax: the photo sinks slowly (max 3.5% of its height) as the page scrolls.
       The CSS Ken Burns keeps the image scaled >= 1.09, so no edge ever shows. */
    const fig = document.querySelector('.hero-figure');
    const img = fig && fig.querySelector('img');
    let figH = 0, figBottom = 0;
    const measure = () => { if (!fig) return; const r = fig.getBoundingClientRect(); figH = r.height; figBottom = r.bottom + window.scrollY; };
    measure();

    /* Scroll progress line + header state */
    let bar = null, cssBar = false;
    if (header) {
      bar = document.createElement('span');
      bar.className = 'hm-progress'; bar.setAttribute('aria-hidden', 'true');
      cssBar = !!(window.CSS && CSS.supports && CSS.supports('animation-timeline: scroll()'));
      if (cssBar) bar.classList.add('hm-css');
      header.appendChild(bar);
    }

    let ticking = false;
    const frame = () => {
      ticking = false;
      const y = window.scrollY;
      if (img) {
        const onScreen = y < figBottom;
        fig.classList.toggle('hm-paused', !onScreen);
        if (onScreen) img.style.transform = 'translate3d(0,' + Math.min(y * 0.06, figH * 0.035).toFixed(1) + 'px,0)';
      }
      if (header) header.classList.toggle('hm-scrolled', y > 8);
      if (bar && !cssBar) {
        const max = document.documentElement.scrollHeight - vh();
        bar.style.transform = 'scaleX(' + (max > 0 ? Math.min(1, y / max) : 0).toFixed(4) + ')';
      }
    };
    const onScroll = () => { if (!ticking) { ticking = true; requestAnimationFrame(frame); } };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', () => { measure(); onScroll(); }, { passive: true });
    frame();

    /* Scroll reveals. Each group plays once when its trigger enters view; items stagger.
       Blocks already animated by home.v1.js / signature.v1.js are left alone. */
    if (!('IntersectionObserver' in window)) return;
    const below = (el) => el.getBoundingClientRect().top > vh() * 0.92;
    const groups = [];
    const add = (trigger, items, step, soft) => {
      items = items.filter(Boolean);
      if (!trigger || !items.length || !below(trigger)) return;
      items.forEach((el, i) => { el.classList.add('hm-r'); if (soft) el.classList.add('hm-soft'); el.style.setProperty('--hm-d', Math.min(i * step, 480) + 'ms'); });
      groups.push({ trigger, items });
    };
    document.querySelectorAll('main .section-head, .tg-head').forEach((h) => add(h, [...h.children], 80, true));
    document.querySelectorAll('.tg-grid').forEach((g) => add(g, [...g.children], 70));
    document.querySelectorAll('#coverage .coverage-grid > *').forEach((el) => add(el, [el], 0));
    const uf = document.querySelector('#enquire > .uf-wrap');
    add(uf, [uf], 0, true);
    if (!groups.length) return;
    const io = new IntersectionObserver((entries) => entries.forEach((en) => {
      if (!en.isIntersecting) return;
      io.unobserve(en.target);
      const g = groups.find((x) => x.trigger === en.target);
      if (g) g.items.forEach((el) => el.classList.add('hm-in'));
    }), { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
    groups.forEach((g) => io.observe(g.trigger));
    const showAll = () => groups.forEach((g) => g.items.forEach((el) => el.classList.add('hm-in')));
    setTimeout(showAll, 12000);
    window.addEventListener('beforeprint', showAll);
    // A jump to #enquire or #quote (skip link, CTA) must never land on a hidden form.
    window.addEventListener('hashchange', () => { if (uf) uf.classList.add('hm-in'); });
    if (/^#(enquire|quote|lq)/.test(location.hash) && uf) uf.classList.add('hm-in');
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
