/* Inner Turn unified enquiry form, v1 (6 Dec 2026). One Netlify form, `listing-quote-v2`, replaces the
   seven old forms. Step 1 splits managers and cleaners; each path shows only its own fields. Steps not on
   the chosen path are <fieldset disabled>, so their fields are never posted. `enquiry_type` tells
   submission-created and the desk which path was used. Prices come from data attributes generated from
   pricing.html by scripts/sync-partials.mjs. No library. */
(() => {
  'use strict';
  const root = document.getElementById('enquire');
  const form = root && root.querySelector('form#lq');
  if (!form) return;
  root.classList.add('uf-ready');
  const $ = (s, r = form) => r.querySelector(s);
  const $$ = (s, r = form) => Array.from(r.querySelectorAll(s));
  const PROTOTYPE = location.protocol === 'file:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname) || /[?&]demo=1/.test(location.search);
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' });
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => '$' + (Number.isInteger(n) ? n : n.toFixed(2));

  /* ---------- facts (card from pricing.html via the partial; events as on the live quote form) ---------- */
  const CARD = {}, SAME = {};
  ['1', '2', '3', '4'].forEach((b) => { CARD[b] = Number(root.getAttribute('data-card-' + b)); SAME[b] = Number(root.getAttribute('data-same-' + b)); });
  const EVENT_UPLIFT = 0.25; // on the base rate only, as on the live listing quote
  const TRIAL_OFF = 15;
  const EVENTS = [
    { name: 'Caulfield Cup', start: '2026-10-17', end: '2026-10-17' },
    { name: 'Cox Plate', start: '2026-10-24', end: '2026-10-24' },
    { name: 'Cup carnival', start: '2026-10-31', end: '2026-11-07' },
    { name: 'Boxing Day Test', start: '2026-12-26', end: '2026-12-30' },
    { name: 'Australian Open', start: '2027-01-11', end: '2027-01-31' },
    { name: 'F1 Grand Prix', start: '2027-04-01', end: '2027-04-04' }
  ];
  const inEvent = (d) => (d ? EVENTS.find((w) => d >= w.start && d <= w.end) || null : null);
  const ON_CARD = ['richmond', 'south yarra', 'southbank', 'docklands', 'east melbourne', 'fitzroy', 'collingwood', 'st kilda', 'saint kilda'];
  const ON_CARD_PC = ['3121', '3141', '3006', '3008', '3002', '3065', '3066', '3182'];
  const QUOTED = ['melbourne', 'cbd', 'carlton', 'brunswick', 'prahran', 'windsor', 'port melbourne', 'elwood', 'hawthorn', 'abbotsford', 'cremorne', 'middle park'];
  function coverage(v) {
    const s = String(v || '').toLowerCase().trim();
    if (!s) return { band: '', msg: '' };
    if (ON_CARD.some((x) => s.includes(x)) || ON_CARD_PC.some((p) => s.includes(p))) return { band: 'on-card', msg: '✓ Inside the inner ring, on the published card.' };
    if (QUOTED.some((x) => s.includes(x))) return { band: 'quoted', msg: 'Outside the inner ring, so this one is quoted in writing.' };
    return { band: 'check', msg: 'Outside the eight card suburbs is quoted. We\'ll check this area and tell you honestly if we can cover it.' };
  }

  // several suburbs in one field (contract path): on-card only when every one is; any quoted one makes it quoted
  function coverageAll(v) {
    const parts = String(v || '').split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
    if (parts.length < 2) return coverage(v);
    const bands = parts.map((p) => coverage(p).band);
    if (bands.every((b) => b === 'on-card')) return { band: 'on-card', msg: '✓ All inside the inner ring, on the published card.' };
    if (bands.every((b) => b === 'on-card' || b === 'quoted')) return { band: 'quoted', msg: 'Some of these are outside the inner ring. Those are quoted in writing.' };
    return { band: 'check', msg: 'Anything outside the eight card suburbs is quoted. We\'ll check each area and tell you honestly if we can cover it.' };
  }

  /* ---------- paths ---------- */
  const PATHS = {
    'listing-quote': ['who', 'need', 'listing', 'details'],
    portfolio: ['who', 'need', 'multi', 'portfolio', 'details'],
    'lot-pack': ['who', 'need', 'multi', 'lotpack', 'details'],
    multi: ['who', 'need', 'multi', '?', 'details'],
    events: ['who', 'need', 'events', 'details'],
    contract: ['who', 'need', 'contract', 'details'],
    'photo-pack': ['who', 'need', 'pack', 'photos', 'details'],
    'photo-pack-c': ['who', 'pack', 'photos', 'details'],
    general: ['who', 'need', 'general', 'details'],
    'cleaner-file': ['who', 'c-you', 'c-biz', 'c-areas', 'c-send'],
    manager: ['who', 'need', '?', 'details'],
    none: ['who', '?', '?']
  };
  const SEND = { 'listing-quote': 'Get my free quote', portfolio: 'Get my free quote', 'lot-pack': 'Send a lot pack', events: 'Send enquiry', contract: 'Send contract enquiry', 'photo-pack': 'Send photo pack', general: 'Send message', 'cleaner-file': 'Send my rates and CoC' };
  const LEAD = {
    manager: '<strong>This is a lead, not a booking.</strong> A turn is only booked once you\'ve sent a lot pack, confirmed in writing, and a contractor on file has said yes.',
    'lot-pack': '<strong>This is a lead, not a booking.</strong> A booking needs this pack, your written confirm, and a contractor on FILE.',
    'photo-pack': '<strong>This send is a pack on a thread</strong>, not a claim and not a booking. Missing pack = job not DONE.',
    'cleaner-file': '<strong>Going on file is not a job offer</strong> or a guarantee of work. The desk checks your ABN and insurance by email before offering any work, and each turn is offered in writing.'
  };
  const steps = {}; $$('fieldset.uf-step').forEach((f) => { steps[f.dataset.step] = f; });
  let switchedPack = false;
  const checked = (name, scope = form) => scope.querySelector(`[name="${name}"]:checked:not(:disabled)`) || scope.querySelector(`[name="${name}"]:checked`);
  function type() {
    const aud = checked('audience');
    if (switchedPack) return 'photo-pack';
    if (!aud) return 'none';
    if (aud.value === 'cleaner') return 'cleaner-file';
    const need = $('[name="need"]:checked');
    if (!need) return 'manager';
    if (need.dataset.type === 'contract') return 'contract';
    if (need.dataset.type !== 'multi') return need.dataset.type;
    const lk = $('[name="lot_kind"]:checked');
    return lk ? lk.dataset.type : 'multi';
  }
  function seq() {
    const t = type();
    const need = $('[name="need"]:checked');
    if (need && need.dataset.type === 'contract') return PATHS.contract;
    if (t === 'photo-pack' && switchedPack) return PATHS['photo-pack-c'];
    return PATHS[t];
  }

  /* ---------- progress, visibility, enabling ---------- */
  let current = 'who';
  const progress = $('#uf-progress', root), stepsOl = $('#uf-steps', root), barFill = $('#uf-bar-fill', root), progLabel = $('#uf-progress-label', root);
  progress.hidden = false;
  const btnNext = $('[data-next]'), btnBack = $('[data-back]'), btnSend = $('#uf-send'), lead = $('#uf-lead');
  function sync() {
    const t = type(), s = seq();
    const real = s.filter((k) => k !== '?');
    Object.entries(steps).forEach(([k, f]) => {
      const on = real.includes(k);
      f.disabled = !on;
      f.hidden = k !== current;
    });
    // details: per-type fields
    $$('[data-only]', steps.details).forEach((el) => {
      const on = el.dataset.only.split(' ').includes(t);
      el.hidden = !on;
      $$('input,select,textarea', el).forEach((c) => { c.disabled = !on; });
    });
    $$('[data-req-for]').forEach((c) => { c.required = c.dataset.reqFor.split(' ').includes(t); });
    $$('[data-opt-for]').forEach((tag) => { tag.hidden = !tag.dataset.optFor.split(' ').includes(t); });
    // progress
    const idx = s.indexOf(current);
    stepsOl.innerHTML = s.map((k, i) => {
      const name = k === '?' ? 'Details' : steps[k].dataset.name;
      const state = i < idx ? 'done' : i === idx ? 'now' : 'todo';
      return `<li class="is-${state}"${i === idx ? ' aria-current="step"' : ''}><span class="sr-only">Step ${i + 1}: </span>${esc(name)}${state === 'done' ? '<span class="sr-only"> (done)</span>' : ''}</li>`;
    }).join('');
    progLabel.textContent = `Step ${idx + 1} of ${s.length}: ${k2name(current)}`;
    barFill.style.width = Math.round(((idx + 1) / s.length) * 100) + '%';
    const last = idx === s.length - 1 && !s.includes('?');
    btnBack.hidden = idx <= 0;
    btnNext.hidden = last;
    btnSend.hidden = !last;
    btnSend.textContent = SEND[t] || 'Send';
    btnNext.textContent = current === 'who' || current === 'need' || current === 'multi' ? 'Next' : 'Next: ' + k2name(s[idx + 1] || '');
    lead.hidden = !last;
    if (last) $('#uf-lead-body').innerHTML = LEAD[t] || LEAD.manager;
    if (current === 'details') buildSummary();
  }
  function k2name(k) { return k === '?' || !steps[k] ? 'Details' : steps[k].dataset.name; }
  function go(k, focus = true) {
    current = k;
    sync();
    paintAll();
    save();
    if (!focus) return;
    const h = $('.uf-h > span', steps[k]);
    if (h) {
      h.focus({ preventScroll: true });
      const top = root.getBoundingClientRect().top;
      if (top < 0 || top > innerHeight * 0.5) root.scrollIntoView({ block: 'start', behavior: reduce.matches ? 'auto' : 'smooth' });
    }
  }

  /* ---------- validation ---------- */
  const CODE_RE = /lock\s*box\s*(code)?\s*[:#]?\s*\d|pin\s*(code)?\s*[:#]?\s*\d|access\s*code|door\s*code|code\s*(is|:)\s*\d|#\s*\d{3,}|lock\s*box|pin\s*code/i;
  const UNIT_CODE = /lock\s*box|pin|code|#\s*\d{4,}/i;
  const MB = 1024 * 1024;
  const files = (el) => Array.from((el && el.files) || []);
  const fileTotal = (names) => names.reduce((sum, n) => sum + $$(`input[type=file][name="${n}"]:not(:disabled)`).reduce((a, el) => a + files(el).reduce((b, f) => b + f.size, 0), 0), 0);
  function validABN(value) {
    const d = String(value || '').replace(/\D/g, '').split('').map(Number);
    if (d.length !== 11) return false;
    const w = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
    d[0] -= 1;
    return d.reduce((sum, n, i) => sum + n * w[i], 0) % 89 === 0;
  }
  const validRate = (v) => /^\d+(\.\d{1,2})?$/.test(String(v).trim()) && +v >= 1 && +v <= 9999;
  const RULES = {
    min2: (v) => v.length > 1,
    min3: (v) => v.length > 2,
    email: (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v),
    'au-mobile': (v) => /^(\+?61|0)4\d{8}$/.test(v.replace(/[\s()-]/g, '')),
    'au-mobile-opt': (v) => !v || /^(\+?61|0)4\d{8}$/.test(v.replace(/[\s()-]/g, '')),
    'au-phone': (v) => /^\s*(?:\+?61|0)\s*[2-478](?:[\s()-]*\d){8}\s*$/.test(v),
    int500: (v) => /^\d+$/.test(v) && +v >= 1 && +v <= 500,
    future: (v) => !v || v >= today,
    'future-req': (v) => !!v && v >= today,
    mix: () => true, // layout detail is optional; quoted jobs use the property type / bedrooms / bathrooms selects
    nocodes: (v) => !CODE_RE.test(v),
    street: (v) => v.length > 1 && !CODE_RE.test(v),
    msg: (v) => v.length > 2 && !CODE_RE.test(v),
    unit: (v) => { const need = $('#uf-k-dwelling').value === 'unit'; return (!need || v.length > 0) && !UNIT_CODE.test(v); },
    'after-checkout': (v) => { const out = $('#uf-k-checkout').value; return !!v && (!out || v > out); },
    abn: (v) => validABN(v),
    rate: (v) => validRate(v),
    'rate-opt': (v) => !v || validRate(v),
    file4: (v, el) => files(el).every((f) => f.size <= 4 * MB),
    'file4-total': (v, el) => files(el).every((f) => f.size <= 4 * MB) && fileTotal(['policy_file', 'police_check_file']) <= 7.5 * MB,
    photo: (v, el) => files(el).length > 0 && files(el).every((f) => f.size <= 1.8 * MB),
    'photo-total': (v, el) => files(el).every((f) => f.size <= 1.8 * MB) && fileTotal(['entry', 'beds_still', 'bathroom', 'kitchen', 'living', 'damage']) <= 7.5 * MB
  };
  const errOf = (el) => {
    const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter((x) => /-err$/.test(x));
    return ids.length ? document.getElementById(ids[0]) : null;
  };
  const off = (el) => el.matches(':disabled');
  const live = (el) => !off(el) && !el.closest('[hidden]:not(.uf-step)');
  function checkControl(el) {
    const v = el.type === 'file' ? '' : String(el.value || '').trim();
    let ok = true;
    if (el.type === 'file') ok = el.dataset.rule ? RULES[el.dataset.rule](v, el) : (!el.required || files(el).length > 0);
    else if (el.required && !v) ok = false;
    else if (el.dataset.rule && RULES[el.dataset.rule]) ok = RULES[el.dataset.rule](v, el);
    const err = errOf(el);
    if (err) err.hidden = ok;
    if (ok) el.removeAttribute('aria-invalid'); else el.setAttribute('aria-invalid', 'true');
    return ok;
  }
  function groupErr(g) { return g.querySelector('.uf-err') || (g.nextElementSibling && g.nextElementSibling.classList.contains('uf-err') ? g.nextElementSibling : null); }
  function checkGroup(g) {
    const name = g.dataset.group;
    const boxes = $$(`[name="${CSS.escape(name)}"]`, g).filter(live);
    if (!boxes.length) return true;
    const sel = boxes.filter((b) => b.checked);
    const required = boxes.some((b) => b.required);
    let ok = !required || sel.length > 0;
    if (name === 'oc_short_stay_ban') {
      const ban = sel.some((b) => /^Yes/.test(b.value));
      $('.uf-walk', g).hidden = !ban;
      if (ban) ok = false;
    }
    const err = groupErr(g);
    if (err) err.hidden = ok;
    boxes.forEach((b) => (ok ? b.removeAttribute('aria-invalid') : b.setAttribute('aria-invalid', 'true')));
    return ok;
  }
  function validateStep(k, summary = true) {
    const f = steps[k];
    const bad = [];
    $$('[data-group]', f).filter((g) => !g.closest('[hidden]:not(.uf-step)')).forEach((g) => { if (!checkGroup(g)) bad.push({ el: $$('input', g).find(live), err: groupErr(g) }); });
    $$('input:not([type=radio]):not([type=checkbox]):not([type=hidden]),select,textarea', f).filter(live).forEach((el) => { if (!checkControl(el)) bad.push({ el, err: errOf(el) }); });
    const box = $('#uf-errsum');
    if (!summary) return !bad.length;
    if (bad.length) {
      bad.sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
      if (bad.some((b) => b.el.closest('details') && !b.el.closest('details').open)) bad.forEach((b) => { const d = b.el.closest('details'); if (d) d.open = true; });
      $('ul', box).innerHTML = bad.map((b) => `<li><a href="#${esc(b.el.id || '')}" data-focus="${esc(b.el.id || b.el.name)}">${esc(b.err ? b.err.textContent : 'Check this field')}</a></li>`).join('');
      box.hidden = false;
      if (bad.length === 1) bad[0].el.focus(); else box.focus();
      return false;
    }
    box.hidden = true;
    return true;
  }
  $('#uf-errsum').addEventListener('click', (e) => {
    const a = e.target.closest('a[data-focus]'); if (!a) return; e.preventDefault();
    const el = document.getElementById(a.dataset.focus) || form.elements[a.dataset.focus];
    if (el && el.focus) el.focus();
  });
  // keep the error summary honest: drop items once their field is fixed, hide it when nothing is left
  function refreshSum() {
    const box = $('#uf-errsum'); if (box.hidden) return;
    $$('li', box).forEach((li) => {
      const a = $('a[data-focus]', li); const el = a && (document.getElementById(a.dataset.focus) || form.elements[a.dataset.focus]);
      const target = el instanceof RadioNodeList ? el[0] : el;
      if (!target || target.getAttribute('aria-invalid') !== 'true') li.remove();
    });
    if (!$('li', box)) box.hidden = true;
  }
  // inline: validate on blur once there is a value (or after a failed Next), re-check while fixing
  form.addEventListener('focusout', (e) => {
    const el = e.target;
    if (!el.matches || !el.matches('.uf-input,.uf-file')) return;
    if (el.value || el.getAttribute('aria-invalid') || steps[current].dataset.tried) checkControl(el);
    refreshSum();
  });
  form.addEventListener('input', (e) => { if (e.target.getAttribute && e.target.getAttribute('aria-invalid') && e.target.matches('.uf-input,.uf-file')) { checkControl(e.target); refreshSum(); } });
  form.addEventListener('change', () => setTimeout(refreshSum, 0));

  /* ---------- price card (real card only) ---------- */
  function setH(n, v) { const el = form.elements[n]; if (el && !(el instanceof RadioNodeList)) el.value = v == null ? '' : String(v); }
  function priceFor(k) {
    const f = steps[k]; const box = $('[data-price]', f); if (!box) return;
    let beds = '';
    if (k === 'listing') beds = ((checked('package', f) || {}).dataset || {}).beds || '';
    else if (k === 'portfolio') beds = 'mix';
    else { const sel = $('[data-beds-select]', f); beds = sel ? sel.value : ''; }
    const same = !!($('[name="same_day"]', f) || {}).checked;
    const dateEl = $('[data-event]', f); const day = dateEl && dateEl.value ? dateEl.value.slice(0, 10) : '';
    const ev = inEvent(day);
    const sub = $('[data-cover]', f); const cov = coverage(sub ? sub.value : '');
    const L = []; let total = '', head = 'Pick the bedrooms', out = { base: '', same: '', event: ev ? ev.name : '', uplift: '', total: '', trial: '' };
    const quotedArea = cov.band === 'quoted';
    if (!beds) { L.push('<li><span>1-bed to 4-bed</span><span>' + money(CARD[1]) + '–' + money(CARD[4]) + '</span></li>'); }
    else if (beds === '5+') { head = 'Quoted'; L.push('<li><span>5+ beds or a house</span><span>Written price</span></li>'); out.base = out.total = 'quoted'; }
    else if (beds === 'mix') {
      head = money(CARD[1]) + '–' + money(CARD[4]) + ' <small>per turn, by size</small>';
      [1, 2, 3, 4].forEach((b) => L.push(`<li><span>${b}-bed</span><span>${money(CARD[b])}${same ? ' · same-day +' + money(SAME[b]) : ''}</span></li>`));
      if (ev) L.push(`<li><span>${esc(ev.name)} week</span><span>+25% on base</span></li>`);
      out.base = out.total = 'mix';
    } else {
      const base = CARD[beds], extra = same ? SAME[beds] : 0;
      const always = box.hasAttribute('data-event-always');
      const up = ev || always ? Math.round(base * EVENT_UPLIFT * 100) / 100 : 0;
      total = base + extra + up;
      L.push(`<li><span>${beds}-bed turn</span><span>${money(base)}</span></li>`);
      if (extra) L.push(`<li><span>Same-day extra</span><span>+${money(extra)}</span></li>`);
      if (up) L.push(`<li><span>${ev ? esc(ev.name) + ' week' : 'Published event week'} +25%</span><span>+${money(up)}</span></li>`);
      L.push('<li><span>GST</span><span>Not charged</span></li>');
      if (!always) L.push(`<li class="uf-maybe"><span>First-turn trial (may apply once)</span><span>−${money(TRIAL_OFF)}</span></li>`);
      head = money(total) + ' <small>per turn</small>';
      out = { base, same: extra, event: ev ? ev.name : (always ? 'event week' : ''), uplift: up, total, trial: always ? '' : `Trial -$${TRIAL_OFF} may apply once (first turn could be ${money(total - TRIAL_OFF)})` };
    }
    const notes = [];
    if (quotedArea && beds) notes.push('Outside the inner ring is quoted in writing.');
    if (box.hasAttribute('data-event-always') && beds && beds !== '5+') notes.push('+25% applies when checkout or check-in falls in a published event window. Outside those windows, the card is the card.');
    else if (!ev) notes.push('Event weeks are +25% on the base rate. Same-day needs the contractor\'s written yes.');
    box.innerHTML = `<p class="uf-price-k">From the published card · GST not charged</p><p class="uf-price-total">${head}</p><ul>${L.join('')}</ul>${notes.map((n) => `<p class="uf-price-note">${esc(n)}</p>`).join('')}<p class="uf-price-note">An estimate, not a quote or an invoice. Kwan confirms the price in writing.</p>`;
    if (k === steps.listing.dataset.step || k === 'portfolio' || k === 'lotpack' || k === 'events') {
      setH('est_base', out.base); setH('est_same_day', out.same); setH('est_event', out.event); setH('est_event_uplift', out.uplift); setH('est_per_turn', out.total); setH('est_trial_note', out.trial);
      if (k === 'lotpack') { setH('quote_base', out.base); setH('quote_sameday', out.same || 0); setH('quote_event', out.event); setH('quote_total', out.total); }
      setH('coverage_band', cov.band);
      setH('job_type', beds === '5+' || quotedArea ? 'quoted' : 'card');
    }
  }
  function paintAll() {
    const k = current;
    if (['listing', 'portfolio', 'lotpack', 'events'].includes(k)) priceFor(k);
    if (k === 'contract') { const sub = $('[data-cover]', steps.contract); setH('coverage_band', coverageAll(sub ? sub.value : '').band); setH('job_type', 'quoted'); }
    // mix field becomes required for 5+/house
    const pk = checked('package', steps.listing); const need = !!(pk && pk.dataset.beds === '5+');
    // quoted job (5+ or a house): property type, bedrooms and bathrooms are required, as on the old /quote form
    const qf = $('[data-quoted-fields]');
    if (qf) { qf.hidden = !need; $$('[data-quoted-opt]', qf).forEach((el) => { el.disabled = !need; });
      $$('select', qf).forEach((el) => { el.disabled = !need; el.required = need; if (!need) { el.removeAttribute('aria-invalid'); const e = document.getElementById(el.id + '-err'); if (e) e.hidden = true; } }); }
    const unitNeed = $('#uf-k-dwelling').value === 'unit';
    $('[data-unit-tag]').textContent = unitNeed ? 'required for units — no codes' : 'units only — no codes';
    $('#uf-k-unit').required = unitNeed;
    $('[data-other-wrap]').hidden = !$('[data-other]').checked;
  }
  form.addEventListener('input', (e) => {
    if (e.target.matches('[data-cover]')) { const c = e.target.name === 'contract_suburbs' ? coverageAll(e.target.value) : coverage(e.target.value); const out = document.getElementById(e.target.id + '-cover'); if (out) { out.textContent = c.msg; out.dataset.band = c.band; } }
    paintAll(); save();
  });
  form.addEventListener('change', (e) => {
    const t = e.target;
    if (t.matches('[data-sameday-auto]') === false && t.id === 'uf-k-checkout' && t.value && t.value.slice(0, 10) === today) { const b = $('[data-sameday-auto]'); if (b) b.checked = true; }
    if (t.dataset && t.dataset.group === undefined && t.closest('[data-group]') && (steps[current].dataset.tried || t.getAttribute('aria-invalid') || t.name === 'oc_short_stay_ban')) checkGroup(t.closest('[data-group]'));
    if (t.name === 'audience' || t.name === 'need' || t.name === 'lot_kind') {
      if (t.name === 'audience') switchedPack = false;
      sync();
      if (t.isTrusted !== false && !restoring) setTimeout(() => { if (validateStep(current, false)) next(); }, reduce.matches ? 0 : 160);
    }
    paintAll(); save();
  });

  /* ---------- summary on the last manager step ---------- */
  function buildSummary() {
    const t = type();
    const v = (n, scope) => { const el = $$(`[name="${n}"]`, scope).find((x) => !x.matches(':disabled') && (x.type !== 'radio' && x.type !== 'checkbox' ? x.value : x.checked)); return el ? (el.type === 'checkbox' ? 'Yes' : el.value) : ''; };
    const rows = [];
    const add = (label, val, step) => { if (val) rows.push([label, val, step]); };
    add('Need', (checked('need') || {}).value, 'need');
    if (t === 'listing-quote') { add('Bedrooms', v('package', steps.listing), 'listing'); add('Suburb', v('suburb', steps.listing), 'listing'); add('OC short stays', v('oc_short_stay_ban', steps.listing), 'listing'); add('Linen', v('linen', steps.listing), 'listing'); add('Same-day price', v('same_day', steps.listing), 'listing'); }
    if (t === 'portfolio') { add('Listings', v('listings', steps.portfolio), 'portfolio'); add('Suburbs', v('suburb', steps.portfolio), 'portfolio'); add('Mix', v('beds_mix', steps.portfolio), 'portfolio'); add('OC short stays', v('oc_short_stay_ban', steps.portfolio), 'portfolio'); }
    if (t === 'contract') { add('Listings', v('contract_listings', steps.contract), 'contract'); add('Turns per week', v('contract_turns_per_week', steps.contract), 'contract'); add('Suburbs', v('contract_suburbs', steps.contract), 'contract'); add('Start', v('contract_start', steps.contract), 'contract'); add('Platforms', $$('[name="contract_platforms[]"]:checked', steps.contract).map((x) => x.value).join(', '), 'contract'); add('OC short stays', v('oc_short_stay_ban', steps.contract), 'contract'); }
    if (t === 'lot-pack') { add('Suburb', v('suburb', steps.lotpack), 'lotpack'); add('Beds', v('beds', steps.lotpack), 'lotpack'); add('Checkout', v('checkout', steps.lotpack).replace('T', ' '), 'lotpack'); add('Next check-in', v('checkin', steps.lotpack).replace('T', ' '), 'lotpack'); add('Access', v('access', steps.lotpack), 'lotpack'); }
    if (t === 'events') { add('Event', v('event', steps.events), 'events'); add('Dates', v('dates', steps.events), 'events'); add('Suburb', v('suburb', steps.events), 'events'); add('Beds', v('beds', steps.events), 'events'); }
    if (t === 'photo-pack') { add('Suburb', v('suburb', steps.pack), 'pack'); add('Beds', v('beds', steps.pack), 'pack'); add('Photos', $$('input[type=file]', steps.photos).filter((f) => f.files && f.files.length).length + ' of 6 slots', 'photos'); }
    if (t === 'general') add('Message', v('notes', steps.general).slice(0, 80), 'general');
    const est = form.elements.est_per_turn.value;
    if (['listing-quote', 'lot-pack', 'events'].includes(t) && est) add('Estimate per turn', /^\d/.test(est) ? '$' + est + ' (GST not charged)' : (est === 'quoted' ? 'Quoted in writing' : est), t === 'events' ? 'events' : t === 'lot-pack' ? 'lotpack' : 'listing');
    $('#uf-summary').innerHTML = rows.length ? `<h3>Check before you send</h3><dl>${rows.map(([k, val, s]) => `<div><dt>${esc(k)}</dt><dd>${esc(val)} <button type="button" class="uf-link" data-go="${s}">Change<span class="sr-only"> ${esc(k)}</span></button></dd></div>`).join('')}</dl>` : '';
  }
  form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-go]'); if (b) { e.preventDefault(); go(b.dataset.go); return; }
    const sw = e.target.closest('[data-switch]'); if (sw) { switchedPack = true; sync(); go('pack'); }
  });

  /* ---------- navigation ---------- */
  function next() {
    const s = seq(); const i = s.indexOf(current);
    steps[current].dataset.tried = '1';
    if (!validateStep(current)) return;
    const n = s[i + 1];
    if (!n || n === '?') return;
    go(n);
  }
  btnNext.addEventListener('click', next);
  btnBack.addEventListener('click', () => { const s = seq(); const i = s.indexOf(current); if (i > 0) { if (s[i - 1] === 'who') switchedPack = false; go(s[i - 1]); } });
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('input:not([type=submit]):not([type=file]):not([type=checkbox]):not([type=radio])') && !btnNext.hidden) { e.preventDefault(); next(); }
  });

  /* ---------- saved progress (sessionStorage; never files, never the honeypot) ---------- */
  const KEY = 'it-enquiry-v1';
  let restoring = false;
  const keyOf = (el) => (el.closest('.uf-step') || {}).dataset?.step + '|' + el.name + '|' + (el.type === 'radio' || el.type === 'checkbox' ? el.value : '');
  function save() {
    if (restoring) return;
    try {
      const vals = {};
      $$('.uf-step input,.uf-step select,.uf-step textarea').forEach((el) => {
        if (el.type === 'file' || !el.name) return;
        if (el.type === 'radio' || el.type === 'checkbox') { if (el.checked) vals[keyOf(el)] = 1; } else if (el.value) vals[keyOf(el)] = el.value;
      });
      sessionStorage.setItem(KEY, JSON.stringify({ v: vals, step: current, sw: switchedPack, t: type(), at: Date.now() }));
    } catch (_) { /* storage off */ }
  }
  function restore(saved, only) {
    restoring = true;
    $$('.uf-step input,.uf-step select,.uf-step textarea').forEach((el) => {
      if (el.type === 'file' || !el.name) return;
      if (only && !only.includes(el.name)) return;
      const k = keyOf(el);
      if (el.type === 'radio' || el.type === 'checkbox') { if (saved.v[k]) el.checked = true; }
      else if (k in saved.v) el.value = saved.v[k];
    });
    restoring = false;
  }

  /* ---------- page presets ---------- */
  const SUBURBS = { richmond: 'Richmond', 'south-yarra': 'South Yarra', southbank: 'Southbank', docklands: 'Docklands', 'east-melbourne': 'East Melbourne', fitzroy: 'Fitzroy', collingwood: 'Collingwood', 'st-kilda': 'St Kilda', 'middle-park': 'Middle Park' };
  const path = (location.pathname.replace(/\.html$/, '').replace(/\/+$/, '') || '/');
  const slug = path.slice(1);
  const qs = new URLSearchParams(location.search);
  const pick = (name, val, scope = form) => { const r = scope.querySelector(`[name="${name}"][value="${CSS.escape(val)}"]`); if (r) r.checked = true; return r; };
  const pickType = (name, t) => { const r = form.querySelector(`[name="${name}"][data-type="${t}"]`); if (r) r.checked = true; };
  let preset = null;
  if (path === '/cleaners') preset = { aud: 'cleaner', start: 'c-you' };
  else if (SUBURBS[slug]) preset = { aud: 'manager', need: 'multi', lot: 'lot-pack', start: 'lotpack', suburb: SUBURBS[slug] };
  else if (path === '/contracts') preset = { aud: 'manager', need: 'contract', start: 'contract' };
  else if (path === '/events') preset = { aud: 'manager', need: 'events', start: 'events' };
  else if (path === '/photo-pack') preset = { aud: 'manager', need: 'photo-pack', start: 'pack' };
  else if (path === '/lot-pack') preset = { aud: 'manager', need: 'multi', lot: 'lot-pack', start: 'lotpack' };
  else if (path === '/quote' || path === '/same-day' || path === '/quoted-jobs') preset = { aud: 'manager', need: 'listing-quote', start: 'listing' };
  const intMap = { single: 'listing-quote', portfolio: 'multi', event: 'events', sameday: 'listing-quote' };
  if (qs.get('interest') && intMap[qs.get('interest')]) {
    const t = intMap[qs.get('interest')];
    preset = { aud: 'manager', need: t, lot: t === 'multi' ? 'portfolio' : undefined, start: t === 'events' ? 'events' : t === 'multi' ? 'portfolio' : 'listing', sameday: qs.get('interest') === 'sameday' };
  }
  const presetType = preset ? (preset.aud === 'cleaner' ? 'cleaner-file' : preset.need === 'multi' ? preset.lot : preset.need) : null;
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (_) { saved = null; }
  if (saved && Date.now() - (saved.at || 0) > 24 * 3600e3) saved = null;
  restoring = true;
  if (saved && (!preset || saved.t === presetType)) {
    restore(saved); switchedPack = !!saved.sw; restoring = false; sync();
    current = seq().includes(saved.step) ? saved.step : 'who';
  } else {
    if (saved) restore(saved, ['name', 'email', 'mobile', 'phone', 'company']);
    if (preset) {
      pick('audience', preset.aud);
      if (preset.need) pickType('need', preset.need);
      if (preset.lot) pickType('lot_kind', preset.lot);
      if (preset.suburb) $$('[name="suburb"]').forEach((el) => { if (!el.value) el.value = preset.suburb; });
      if (path === '/same-day' || preset.sameday) { const b = $('[name="same_day"]', steps.listing); if (b) b.checked = true; }
      if (path === '/quoted-jobs' || qs.get('type') === 'quoted') pick('package', '5+ bedrooms or a house', steps.listing);
      const size = qs.get('size'); if (size) { const r = steps.listing.querySelector(`[name=package][data-beds="${CSS.escape(size)}"]`); if (r) r.checked = true; }
      current = preset.start;
    }
    restoring = false;
  }
  $$('[data-cover]').forEach((el) => { if (el.value) el.dispatchEvent(new Event('input', { bubbles: true })); });
  ['uf-l-start', 'uf-p-start', 'uf-c-start', 'cf-expiry'].forEach((id) => { const el = document.getElementById(id); if (el) el.min = today; });
  ['utm_source', 'utm_medium', 'utm_campaign'].forEach((k) => setH(k, (qs.get(k) || '').slice(0, 80)));
  try { setH('referrer', document.referrer ? new URL(document.referrer).host : ''); } catch (_) { /* ignore */ }
  setH('started', String(Date.now()));
  sync(); paintAll();

  /* ---------- submit ---------- */
  let sending = false;
  const sendErr = $('#uf-send-err');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (sending) return;
    const s = seq().filter((k) => k !== '?');
    for (const k of s) { steps[k].dataset.tried = '1'; if (!validateStep(k, false)) { go(k); validateStep(k); return; } }
    sendErr.hidden = true;
    if (Date.now() - Number(form.elements.started.value) < 3000) {
      sendErr.textContent = 'That was very quick. Please check your details and press send again.'; sendErr.hidden = false;
      setH('started', String(Date.now() - 3000)); return;
    }
    const t = type();
    const aud = (checked('audience') || {}).value || '';
    setH('enquiry_type', t);
    setH('source', path === '/' ? 'home-quote' : path === '/quote' ? 'quote-page' : slug);
    const INTEREST = { 'listing-quote': 'Single listing turns', portfolio: 'Portfolio or overflow cover', contract: 'contract', events: 'Event-week capacity' };
    setH('interest', form.elements.job_type.value === 'quoted' && t === 'listing-quote' ? 'Quoted job: bigger place or outside our suburbs' : (INTEREST[t] || ''));
    if (!['listing-quote', 'portfolio', 'lot-pack', 'events', 'contract'].includes(t)) { setH('job_type', ''); ['est_base', 'est_same_day', 'est_event', 'est_event_uplift', 'est_per_turn', 'est_trial_note', 'coverage_band'].forEach((n) => setH(n, '')); }
    if (t === 'contract') ['est_base', 'est_same_day', 'est_event', 'est_event_uplift', 'est_per_turn', 'est_trial_note'].forEach((n) => setH(n, '')); // a contract is quoted in writing: no card estimate
    if (t !== 'lot-pack') ['quote_base', 'quote_sameday', 'quote_event', 'quote_total'].forEach((n) => setH(n, ''));
    if (t === 'contract') { setH('job_type', 'quoted'); const cs = $('[name="contract_suburbs"]'); setH('coverage_band', coverageAll(cs ? cs.value : '').band); } // enquiry_type=contract, interest=contract, always quoted in writing
    const val = (n) => { const el = $$(`[name="${n}"]`).find((x) => !x.matches(':disabled') && x.value); return el ? el.value.trim() : ''; };
    setH('contact', val('email') || val('mobile') || val('phone'));
    sending = true; btnSend.disabled = true; const label = btnSend.textContent; btnSend.textContent = 'Sending…';
    try {
      const fd = new FormData(form);
      if (PROTOTYPE) {
        const preview = {}; fd.forEach((v, k) => { preview[k] = v instanceof File ? `[file ${v.name || 'none'}]` : v; });
        window.__ufLastPayload = preview;
        console.info('[Inner Turn prototype] Not sent. Payload would be:', preview);
        await new Promise((r) => setTimeout(r, 300));
      } else {
        const res = await fetch('/', { method: 'POST', body: fd });
        if (!res.ok) throw new Error(String(res.status));
      }
      try { sessionStorage.removeItem(KEY); } catch (_) { /* ignore */ }
      const source = form.elements.source.value, job = form.elements.job_type.value;
      const from = t === 'cleaner-file' ? 'cleaners' : ['listing-quote', 'portfolio', 'contract', 'general'].includes(t) ? 'quote' : t;
      const dest = `/thanks.html?from=${encodeURIComponent(from)}&type=${encodeURIComponent(t)}`;
      let went = false; const leave = () => { if (went) return; went = true; if (!PROTOTYPE || /[?&]demo=1/.test(location.search)) location.assign(dest); else { window.__ufSentTo = dest; } };
      window.dataLayer = window.dataLayer || [];
      // quote_submit only where the old forms fired it (home 4-step + /quote): GA4 key-event counts stay comparable
      if (t === 'listing-quote' || t === 'portfolio' || t === 'contract') window.dataLayer.push({ event: 'quote_submit', form_source: source, job_type: job || 'card' });
      if (t === 'cleaner-file') window.dataLayer.push({ event: 'cleaner_file_submit' });
      window.dataLayer.push({ event: 'generate_lead', enquiry_type: t, audience: aud, form_source: source, job_type: job || '', eventCallback: leave, eventTimeout: 1500 });
      setTimeout(leave, 900);
    } catch (_) {
      sendErr.innerHTML = 'Sorry, that didn\'t send. Please try again, or email <a href="mailto:desk@innerturn.com.au">desk@innerturn.com.au</a>.';
      sendErr.hidden = false;
      btnSend.disabled = false; btnSend.textContent = label; sending = false;
    }
  });
})();
