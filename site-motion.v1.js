/* Inner Turn sitewide scroll reveals, v1 (no library). Mirrors home.v1.js: one
   IntersectionObserver adds a class; CSS (site-motion.v1.css) does the motion.
   Only blocks that start below the fold are ever hidden, never anything inside a form,
   header, footer, drawer or the quote embed, and nothing at all under reduced motion. */
(() => {
  'use strict';
  const root = document.documentElement;
  if (!root.classList.contains('js-motion') || !('IntersectionObserver' in window)) return;
  const SEL = [
    '.path-split > article', '.compare-grid > article', '.process ol > li', '.process > li', '.trust-strip li', '.reel > article',
    '.cuts > article', 'ol.hour > li', '.area-card', '.areas-grid > article', 'main.legal > h2', 'main.legal > ul', 'main.legal > ol',
    'main.legal > p', 'main.legal > aside', 'main.legal > .pack-grid > figure', 'main.legal > section', '.em-scene', '.em-scene > *',
    'main > section.section', '.file-trust', '.quoted-callout', '.faq details', 'section details', '.th-card', 'main .card', '.packages > .package', '.suburb-photo'
  ].join(',');
  const LIST_X = /area-card|details/;
  const blocked = (el) => !!(el.closest('form, header, footer, #site-foot, #drawer, #event-bar, .lq2, #lq, .em-hero, .areas-hero, .hero, .skip, [data-no-motion]') || el.querySelector('form'));
  const run = () => {
    const vh = window.innerHeight;
    let list = [...document.querySelectorAll(SEL)].filter((el) => !blocked(el) && el.getBoundingClientRect().top > vh * 0.92 && !el.classList.contains('motion-hold'));
    // keep the innermost candidates only, so nothing animates twice
    list = list.filter((el) => !list.some((o) => o !== el && el.contains(o)));
    if (!list.length) return;
    root.classList.add('sm-on');
    const groups = new Map();
    list.forEach((el) => { const k = el.parentElement; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(el); });
    groups.forEach((g) => g.forEach((el, i) => {
      el.classList.add('sm-r');
      const d = Math.min(i % 7, 6); if (d) el.classList.add('sm-d' + d);
      if (LIST_X.test(el.className + ' ' + el.tagName.toLowerCase())) el.classList.add('sm-x');
    }));
    const io = new IntersectionObserver((entries) => entries.forEach((en) => {
      if (!en.isIntersecting) return;
      en.target.classList.add('sm-in'); io.unobserve(en.target);
    }), { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
    list.forEach((el) => io.observe(el));
    // Safety: anything still hidden after 10s (e.g. print, odd browsers) is shown.
    setTimeout(() => list.forEach((el) => el.classList.add('sm-in')), 10000);
    window.addEventListener('beforeprint', () => list.forEach((el) => el.classList.add('sm-in')));
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
