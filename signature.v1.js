/* Inner Turn signature animations, v1 (no library). Adds html.sig-on only when motion is
   allowed and IntersectionObserver exists; each block gets .sig-play once when it enters
   view. Price count-up writes digits into the existing cells and always ends on the
   original text (the published card), which screen readers get throughout. */
(() => {
  'use strict';
  const root = document.documentElement;
  const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduce || !('IntersectionObserver' in window)) return;

  const once = (els, fn, opts) => {
    const io = new IntersectionObserver((entries) => entries.forEach((en) => {
      if (!en.isIntersecting) return; io.unobserve(en.target); fn(en.target);
    }), opts || { threshold: 0.3 });
    els.forEach((el) => io.observe(el));
  };
  const below = (el) => el.getBoundingClientRect().top > window.innerHeight * 0.9;

  const run = () => {
    const blocks = [];
    // (1) timeline
    document.querySelectorAll('.turn-line').forEach((el) => { if (below(el)) blocks.push(el); });
    // (2) coverage: homepage list + the "Quoted" lines after it
    document.querySelectorAll('.coverage-grid').forEach((grid) => {
      const host = grid.querySelector('.suburbs')?.parentElement; if (!host || !below(host)) return;
      host.classList.add('sig-cov');
      const ul = host.querySelector('.suburbs');
      let n = ul.nextElementSibling; while (n) { n.classList.add('sig-quoted'); n = n.nextElementSibling; }
      blocks.push(host);
    });
    // (3) photo-pack accent
    document.querySelectorAll('.pack-stack').forEach((svg) => { if (below(svg)) { svg.classList.add('sig-pack'); blocks.push(svg); } });
    if (!blocks.length && !document.querySelector('.rates td.price, main.legal > ul li')) return;
    root.classList.add('sig-on');
    once(blocks, (el) => el.classList.add('sig-play'), { threshold: 0.35 });

    // (4) live-card count-up: homepage table cells and the /pricing card list
    const CARD = /\$(149|189|229|279)\b/;
    const cells = [...document.querySelectorAll('.rates td.price')];
    document.querySelectorAll('main.legal > ul').forEach((ul) => {
      const lis = [...ul.children].filter((li) => /^\d-bed \$\d{3}/.test(li.textContent.trim()));
      if (lis.length >= 4) cells.push(...lis);
    });
    const targets = cells.filter((c) => CARD.test(c.textContent) && below(c));
    if (targets.length) {
      once([...new Set(targets.map((c) => c.closest('table, ul')))], (box) => {
        targets.filter((c) => box.contains(c)).forEach((cell, i) => {
          const original = cell.innerHTML;
          const m = cell.innerHTML.match(CARD); if (!m) return;
          const end = +m[1];
          cell.innerHTML = original.replace(CARD, '<span class="sr-only">$$' + end + '</span><span class="sig-count" aria-hidden="true">$$0</span>');
          const out = cell.querySelector('.sig-count');
          const dur = 900, delay = i * 90; let t0 = null;
          const tick = (t) => {
            if (t0 === null) t0 = t + delay;
            const p = Math.min(1, Math.max(0, (t - t0) / dur));
            const v = Math.round(end * (1 - Math.pow(1 - p, 3)));
            out.textContent = '$' + String(v).padStart(3, '\u2007');
            if (p < 1) requestAnimationFrame(tick); else cell.innerHTML = original;
          };
          requestAnimationFrame(tick);
        });
      }, { threshold: 0.4 });
    }

    // Homepage blocks not covered by home.v1.js: path cards, rules, samples, trust cards, FAQ rows.
    const extra = [...document.querySelectorAll('#start .card, #pricing .rule, #proof .sample, #trust .card, .faq-list > details')].filter((el) => below(el) && !el.closest('.lq2, form'));
    if (extra.length) {
      const groups = new Map();
      extra.forEach((el) => { const k = el.parentElement; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(el); });
      groups.forEach((g) => g.forEach((el, i) => { el.classList.add('sig-r'); if (i % 4) el.classList.add('sig-d' + (i % 4)); }));
      once(extra, (el) => el.classList.add('sig-in'), { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });
      setTimeout(() => extra.forEach((el) => el.classList.add('sig-in')), 10000);
    }
    window.addEventListener('beforeprint', () => document.querySelectorAll('.sig-r').forEach((el) => el.classList.add('sig-in')));
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run); else run();
})();
