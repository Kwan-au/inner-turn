/* Inner Turn — confirmed-lot progress tracker.
   Shared by every /progress/<slug>.html page. All page data comes from the HTML via data-* attributes.
   CSP-safe: no inline handlers, no inline styles (only classes, attributes and the <progress> value). */
(function () {
  'use strict';

  var TZ = 'Australia/Melbourne';

  function all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function text(el) { return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : ''; }
  function money(n) { return '$' + Math.round(n).toLocaleString('en-AU'); }

  /* ---------- Milestone progress (counted from the milestone list) ---------- */
  function updateMilestones() {
    var steps = all('[data-milestones] .steps li, .steps li[data-state]');
    // de-duplicate if both selectors match the same items
    steps = steps.filter(function (el, i) { return steps.indexOf(el) === i; });
    if (!steps.length) return;
    var done = steps.filter(function (li) { return li.getAttribute('data-state') === 'done'; }).length;
    var total = steps.length;
    var pct = Math.round((done / total) * 100);
    var label = done + ' of ' + total + ' milestones complete · ' + pct + '%';
    all('[data-progress-label]').forEach(function (el) { el.textContent = label; });
    all('[data-progress-bar]').forEach(function (bar) {
      bar.setAttribute('max', String(total));
      bar.setAttribute('value', String(done));
      bar.textContent = done + ' of ' + total;
    });
  }

  /* ---------- Countdown badge (Melbourne calendar days) ---------- */
  function dayNumberInTZ(date) {
    var parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
    var get = function (t) { return Number(parts.filter(function (p) { return p.type === t; })[0].value); };
    return Math.round(Date.UTC(get('year'), get('month') - 1, get('day')) / 86400000);
  }

  function updateCountdowns() {
    all('[data-countdown]').forEach(function (el) {
      var start = new Date(el.getAttribute('data-start-iso'));
      if (isNaN(start.getTime())) return;
      var endAttr = el.getAttribute('data-end-iso');
      var end = endAttr ? new Date(endAttr) : null;
      var now = new Date();
      var days = dayNumberInTZ(start) - dayNumberInTZ(now);
      var label;
      el.classList.remove('is-live');
      if (now < start && days > 1) {
        label = days + ' days to go';
      } else if (now < start && days === 1) {
        label = 'Starts tomorrow';
      } else if (now < start) {
        var hrs = Math.max(1, Math.round((start - now) / 3600000));
        label = 'Starts in ' + hrs + (hrs === 1 ? ' hour' : ' hours');
      } else if (!end || isNaN(end.getTime()) || now < end) {
        label = 'Changeovers under way';
        el.classList.add('is-live');
      } else {
        label = 'Changeover dates passed';
      }
      el.textContent = label;
      el.setAttribute('title', 'Countdown to the first changeover, Melbourne time');
    });
  }

  /* ---------- Date filter + suburb/street search ---------- */
  var turns = all('[data-turn]');
  var dayHeads = all('[data-day-head]');
  var filterButtons = all('.filters button[data-filter]');
  var searchInput = document.querySelector('input[data-search]');
  var summary = document.querySelector('[data-summary]');
  var empty = document.querySelector('[data-empty]');
  var currentFilter = 'all';

  function rateOf(turn) {
    var r = parseFloat(turn.getAttribute('data-rate'));
    if (!isNaN(r)) return r;
    var m = text(turn.querySelector('[data-field="rate"]')).replace(/[^0-9.]/g, '');
    return m ? parseFloat(m) : 0;
  }

  function haystack(turn) {
    return (text(turn.querySelector('[data-field="address"]')) + ' ' + (turn.getAttribute('data-search') || '')).toLowerCase();
  }

  function applyFilters() {
    var q = (searchInput && typeof searchInput.value === 'string') ? searchInput.value.trim().toLowerCase() : '';
    var terms = q ? q.split(/\s+/) : [];
    var shown = 0, total = 0, sum = 0;
    var visibleDays = {};
    turns.forEach(function (turn) {
      total++;
      var day = turn.getAttribute('data-day') || '';
      var dayOk = currentFilter === 'all' || day === currentFilter;
      var hay = haystack(turn);
      var searchOk = terms.every(function (t) { return hay.indexOf(t) !== -1; });
      var show = dayOk && searchOk;
      turn.classList.toggle('is-hidden', !show);
      if (show) { shown++; sum += rateOf(turn); visibleDays[day] = true; }
    });
    dayHeads.forEach(function (h) {
      var sortedAway = typeof prefs !== 'undefined' && prefs.sort && prefs.sort !== 'date';
      h.classList.toggle('is-hidden', sortedAway || !visibleDays[h.getAttribute('data-day') || '']);
    });
    if (summary) {
      var hide = document.body.classList.contains('rates-hidden');
      summary.textContent = 'Showing ' + shown + ' of ' + total + ' turns' + (hide ? '' : ' · ' + money(sum) + ' total, GST not charged');
    }
    if (empty) empty.classList.toggle('is-hidden', shown !== 0);
  }

  filterButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      currentFilter = btn.getAttribute('data-filter') || 'all';
      filterButtons.forEach(function (b) {
        var on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      applyFilters();
    });
  });
  if (searchInput) {
    searchInput.addEventListener('input', applyFilters);
    searchInput.addEventListener('search', applyFilters);
  }

  /* ---------- Copy schedule (plain text built from the page) ---------- */
  function field(turn, name) { return text(turn.querySelector('[data-field="' + name + '"]')); }

  function buildScheduleText() {
    var lines = [];
    var lot = document.body.getAttribute('data-lot') || text(document.querySelector('h1'));
    var client = document.body.getAttribute('data-client');
    lines.push(lot + ' changeovers');
    if (client) lines.push('Prepared for ' + client);
    var totalSum = 0;
    turns.forEach(function (t) { totalSum += rateOf(t); });
    var cleanerSheet = document.body.getAttribute('data-sheet') === 'cleaner';
    var hideRates = document.body.classList.contains('rates-hidden');
    if (cleanerSheet) {
      var pay = document.body.getAttribute('data-pay') || '';
      var who = document.body.getAttribute('data-cleaner') || '';
      lines.push(turns.length + ' properties' + (who ? ' · ' + who : '') + (pay ? ' · agreed cleaner pay ' + pay : ''));
    } else if (hideRates) {
      lines.push(turns.length + ' confirmed turns');
    } else {
      lines.push(turns.length + ' confirmed turns · ' + money(totalSum) + ' total (GST not charged)');
    }

    var heads = {};
    dayHeads.forEach(function (h) { heads[h.getAttribute('data-day') || ''] = h; });
    var order = [];
    turns.forEach(function (t) { var d = t.getAttribute('data-day') || ''; if (order.indexOf(d) === -1) order.push(d); });

    var n = 0;
    order.forEach(function (d) {
      var group = turns.filter(function (t) { return (t.getAttribute('data-day') || '') === d; });
      var gSum = 0;
      group.forEach(function (t) { gSum += rateOf(t); });
      var head = heads[d];
      var title = head ? text(head.querySelector('span')) : (group[0].getAttribute('data-date') || d);
      var meta = head ? text(head.querySelector('.day-head-meta')) : '';
      if (hideRates && meta) meta = meta.replace(/\s*·\s*\$[0-9,]+(?:\.[0-9]+)?/g, '');
      lines.push('');
      lines.push(title + (meta ? ' — ' + meta : ' — ' + group.length + ' turns · ' + money(gSum)));
      group.forEach(function (t) {
        n++;
        var parts = [field(t, 'address'), field(t, 'specs'), field(t, 'window')];
        var cleaner = field(t, 'cleaner');
        var company = field(t, 'company');
        if (cleaner) parts.push(cleaner + (company ? ' (' + company + ')' : ''));
        var access = field(t, 'access');
        var due = text(t.querySelector('.due'));
        if (access) parts.push('Access: ' + access + (due ? ' (' + due.charAt(0).toLowerCase() + due.slice(1) + ')' : ''));
        var photo = field(t, 'photo');
        if (photo) parts.push(photo);
        if (cleanerSheet) {
          var jobPay = field(t, 'pay');
          if (jobPay) parts.push('Your pay: ' + jobPay);
        } else if (!hideRates) {
          parts.push(field(t, 'rate'));
        }
        lines.push(n + '. ' + parts.filter(Boolean).join(' — '));
      });
    });
    lines.push('');
    lines.push('Progress: ' + window.location.href.split('#')[0]);
    lines.push('Inner Turn · desk@innerturn.com.au · 0451 224 857');
    return lines.join('\n');
  }

  function fallbackCopy(str) {
    var ta = document.createElement('textarea');
    ta.value = str;
    ta.setAttribute('readonly', '');
    ta.className = 'sr-only';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  var statusEl = document.querySelector('[data-action-status]');
  function setStatus(msg) { if (statusEl) statusEl.textContent = msg || ''; }

  all('[data-copy-schedule]').forEach(function (btn) {
    var label = btn.querySelector('[data-copy-label]') || btn;
    var original = label.textContent;
    var timer = null;
    btn.addEventListener('click', function () {
      var str = buildScheduleText();
      var done = function (ok) {
        label.textContent = ok ? 'Copied!' : 'Copy failed';
        btn.classList.toggle('is-copied', ok);
        setStatus(ok ? 'Schedule copied to your clipboard.' : 'Could not copy automatically. Use Print / Save PDF instead.');
        clearTimeout(timer);
        timer = setTimeout(function () {
          label.textContent = original;
          btn.classList.remove('is-copied');
          setStatus('');
        }, 2400);
      };
      if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
        navigator.clipboard.writeText(str).then(function () { done(true); }, function () { done(fallbackCopy(str)); });
      } else {
        done(fallbackCopy(str));
      }
    });
  });

  /* ---------- Print / Save PDF (prints the full schedule) ---------- */
  all('[data-print]').forEach(function (btn) {
    btn.addEventListener('click', function () { window.print(); });
  });
  window.addEventListener('beforeprint', function () {
    all('details[data-milestones]').forEach(function (d) {
      d.setAttribute('data-was-open', d.open ? '1' : '0');
      d.open = true;
    });
  });
  window.addEventListener('afterprint', function () {
    all('details[data-milestones][data-was-open]').forEach(function (d) {
      d.open = d.getAttribute('data-was-open') === '1';
      d.removeAttribute('data-was-open');
    });
  });


  /* ---------- Shared helpers for dashboard options ---------- */
  function storeGet(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }
  function storeSet(key, value) {
    try { window.localStorage.setItem(key, value); } catch (e) { /* private mode */ }
  }
  function storeDel(key) {
    try { window.localStorage.removeItem(key); } catch (e) { /* private mode */ }
  }
  var pageKey = 'innerturn-progress:' + (window.location.pathname || 'lot');

  function copyText(str, done) {
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      navigator.clipboard.writeText(str).then(function () { done(true); }, function () { done(fallbackCopy(str)); });
    } else {
      done(fallbackCopy(str));
    }
  }

  /* ---------- View mode, sort, hide rates (persisted) ---------- */
  var viewButtons = all('[data-view-mode]');
  var sortSelect = document.querySelector('[data-sort]');
  var ratesToggle = document.querySelector('[data-rates-toggle]');
  var turnsList = document.querySelector('[data-turns]');
  var prefs = { view: '', sort: 'date', hideRates: false };
  try {
    var savedPrefs = JSON.parse(storeGet(pageKey + ':prefs') || 'null');
    if (savedPrefs && typeof savedPrefs === 'object') {
      if (savedPrefs.view === 'cards' || savedPrefs.view === 'table') prefs.view = savedPrefs.view;
      if (['date', 'suburb', 'rate-asc', 'rate-desc'].indexOf(savedPrefs.sort) !== -1) prefs.sort = savedPrefs.sort;
      prefs.hideRates = !!savedPrefs.hideRates;
    }
  } catch (e) { /* ignore bad saved prefs */ }

  function savePrefs() { storeSet(pageKey + ':prefs', JSON.stringify(prefs)); }

  function effectiveView() {
    if (prefs.view) return prefs.view;
    return window.matchMedia && window.matchMedia('(min-width: 900px)').matches ? 'table' : 'cards';
  }

  function applyView() {
    if (prefs.view) document.body.setAttribute('data-view', prefs.view);
    else document.body.removeAttribute('data-view');
    var shownView = effectiveView();
    viewButtons.forEach(function (b) {
      var on = b.getAttribute('data-view-mode') === shownView;
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function suburbOf(turn) {
    var addr = field(turn, 'address');
    var bits = addr.split(',');
    return (bits.length > 1 ? bits[bits.length - 1] : addr).trim().toLowerCase();
  }

  function applySort() {
    if (!turnsList) return;
    var mode = prefs.sort || 'date';
    var items = turns.slice();
    items.sort(function (a, b) {
      var ao = Number(a.getAttribute('data-order') || 0);
      var bo = Number(b.getAttribute('data-order') || 0);
      if (mode === 'suburb') {
        var cmp = suburbOf(a).localeCompare(suburbOf(b), 'en-AU');
        if (cmp) return cmp;
        return ao - bo;
      }
      if (mode === 'rate-asc') {
        var d = rateOf(a) - rateOf(b);
        return d || ao - bo;
      }
      if (mode === 'rate-desc') {
        var d2 = rateOf(b) - rateOf(a);
        return d2 || ao - bo;
      }
      return ao - bo;
    });
    if (mode === 'date') {
      var heads = {};
      dayHeads.forEach(function (h) { heads[h.getAttribute('data-day') || ''] = h; });
      var placed = {};
      items.forEach(function (t) {
        var day = t.getAttribute('data-day') || '';
        if (!placed[day] && heads[day]) {
          turnsList.appendChild(heads[day]);
          placed[day] = true;
        }
        turnsList.appendChild(t);
      });
      dayHeads.forEach(function (h) { h.classList.remove('is-sorted-away'); });
    } else {
      dayHeads.forEach(function (h) {
        h.classList.add('is-hidden');
        turnsList.appendChild(h);
      });
      items.forEach(function (t) { turnsList.appendChild(t); });
    }
    if (sortSelect) sortSelect.value = mode;
  }

  function applyRates() {
    document.body.classList.toggle('rates-hidden', !!prefs.hideRates);
    if (ratesToggle) {
      ratesToggle.setAttribute('aria-pressed', prefs.hideRates ? 'true' : 'false');
      ratesToggle.textContent = prefs.hideRates ? 'Show Rates' : 'Hide Rates';
    }
    applyFilters();
  }

  viewButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      prefs.view = btn.getAttribute('data-view-mode') === 'table' ? 'table' : 'cards';
      savePrefs();
      applyView();
    });
  });
  if (sortSelect) {
    sortSelect.addEventListener('change', function () {
      prefs.sort = sortSelect.value || 'date';
      savePrefs();
      applySort();
      applyFilters();
    });
  }
  if (ratesToggle) {
    ratesToggle.addEventListener('click', function () {
      prefs.hideRates = !prefs.hideRates;
      savePrefs();
      applyRates();
    });
  }

  /* ---------- Per-property access / change drafts ---------- */
  var drafts = {};
  try {
    var savedDrafts = JSON.parse(storeGet(pageKey + ':drafts') || 'null');
    if (savedDrafts && typeof savedDrafts === 'object') drafts = savedDrafts;
  } catch (e) { drafts = {}; }

  function draftOf(id) {
    var d = drafts[id] || {};
    return {
      access: typeof d.access === 'string' ? d.access : '',
      window: typeof d.window === 'string' ? d.window : 'Keep current',
      notes: typeof d.notes === 'string' ? d.notes : ''
    };
  }
  function isDrafted(d) {
    return !!(d.access.trim() || d.notes.trim() || (d.window && d.window !== 'Keep current'));
  }
  function draftedTurns() {
    return turns.filter(function (t) {
      var id = t.getAttribute('data-turn-id');
      return id && isDrafted(draftOf(id));
    });
  }
  function saveDrafts() {
    var clean = {};
    Object.keys(drafts).forEach(function (id) {
      if (isDrafted(draftOf(id))) clean[id] = draftOf(id);
    });
    drafts = clean;
    if (Object.keys(clean).length) storeSet(pageKey + ':drafts', JSON.stringify(clean));
    else storeDel(pageKey + ':drafts');
  }

  function buildChangesText() {
    var lot = document.body.getAttribute('data-lot') || text(document.querySelector('h1'));
    var client = document.body.getAttribute('data-client');
    var lines = ['Change request — ' + lot];
    if (client) lines.push('From ' + client);
    lines.push('');
    lines.push('Changes are requests only — nothing books or changes without written OK from Inner Turn desk.');
    draftedTurns().forEach(function (t, i) {
      var d = draftOf(t.getAttribute('data-turn-id'));
      lines.push('');
      lines.push((i + 1) + '. ' + field(t, 'address') + ' (' + (t.getAttribute('data-date') || '') + ')');
      lines.push('   Current window: ' + field(t, 'window'));
      if (d.access.trim()) lines.push('   Access code / key pickup notes: ' + d.access.trim());
      if (d.window && d.window !== 'Keep current') lines.push('   Requested window / priority: ' + d.window);
      if (d.notes.trim()) lines.push('   Property notes: ' + d.notes.trim());
    });
    lines.push('');
    lines.push('Inner Turn · desk@innerturn.com.au · 0451 224 857');
    return lines.join('\n');
  }

  var pendingBar = document.querySelector('[data-pending-bar]');
  var pendingCount = document.querySelector('[data-pending-count]');
  var emailChanges = document.querySelector('[data-email-changes]');
  var changesStatus = document.querySelector('[data-changes-status]');

  function refreshDraftUI() {
    turns.forEach(function (t) {
      var id = t.getAttribute('data-turn-id');
      if (!id) return;
      var drafted = isDrafted(draftOf(id));
      var pill = t.querySelector('[data-draft-pill]');
      if (pill) pill.classList.toggle('is-hidden', !drafted);
      t.classList.toggle('has-draft', drafted);
    });
    var list = draftedTurns();
    if (pendingBar) pendingBar.classList.toggle('is-hidden', list.length === 0);
    if (pendingCount) {
      pendingCount.textContent = list.length + (list.length === 1 ? ' turn with drafted changes' : ' turns with drafted changes');
    }
    if (emailChanges) {
      var subject = 'Change request - ' + (document.body.getAttribute('data-lot') || 'confirmed lot');
      emailChanges.setAttribute('href', 'mailto:desk@innerturn.com.au?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(buildChangesText()));
    }
  }

  turns.forEach(function (t) {
    var id = t.getAttribute('data-turn-id');
    var toggle = t.querySelector('[data-edit-toggle]');
    var panel = t.querySelector('[data-edit-panel]');
    if (!id || !toggle || !panel) return;
    var access = panel.querySelector('[data-draft-access]');
    var windowSel = panel.querySelector('[data-draft-window]');
    var notes = panel.querySelector('[data-draft-notes]');
    var d = draftOf(id);
    if (access) access.value = d.access;
    if (windowSel) windowSel.value = d.window || 'Keep current';
    if (notes) notes.value = d.notes;

    toggle.addEventListener('click', function () {
      var open = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', open ? 'false' : 'true');
      panel.classList.toggle('is-hidden', open);
    });

    function readPanel() {
      drafts[id] = {
        access: access ? access.value : '',
        window: windowSel ? windowSel.value : 'Keep current',
        notes: notes ? notes.value : ''
      };
      saveDrafts();
      refreshDraftUI();
    }
    [access, windowSel, notes].forEach(function (el) {
      if (!el) return;
      el.addEventListener('input', readPanel);
      el.addEventListener('change', readPanel);
    });
  });

  var copyChanges = document.querySelector('[data-copy-changes]');
  if (copyChanges) {
    var copyLabel = copyChanges.querySelector('[data-copy-changes-label]') || copyChanges;
    var copyOriginal = copyLabel.textContent;
    var copyTimer = null;
    copyChanges.addEventListener('click', function () {
      var str = buildChangesText();
      copyText(str, function (ok) {
        copyLabel.textContent = ok ? 'Copied!' : 'Copy failed';
        copyChanges.classList.toggle('is-copied', ok);
        if (changesStatus) changesStatus.textContent = ok ? 'Changes copied to your clipboard.' : 'Could not copy automatically.';
        clearTimeout(copyTimer);
        copyTimer = setTimeout(function () {
          copyLabel.textContent = copyOriginal;
          copyChanges.classList.remove('is-copied');
          if (changesStatus) changesStatus.textContent = '';
        }, 2400);
      });
    });
  }

  var clearDrafts = document.querySelector('[data-clear-drafts]');
  if (clearDrafts) {
    clearDrafts.addEventListener('click', function () {
      drafts = {};
      storeDel(pageKey + ':drafts');
      turns.forEach(function (t) {
        var panel = t.querySelector('[data-edit-panel]');
        if (!panel) return;
        var access = panel.querySelector('[data-draft-access]');
        var windowSel = panel.querySelector('[data-draft-window]');
        var notes = panel.querySelector('[data-draft-notes]');
        if (access) access.value = '';
        if (windowSel) windowSel.value = 'Keep current';
        if (notes) notes.value = '';
      });
      refreshDraftUI();
      if (changesStatus) changesStatus.textContent = 'Drafted changes cleared.';
    });
  }

  /* ---------- Extra turn calculator (published card prices, GST not charged) ---------- */
  var CARD = { 1: 149, 2: 189, 3: 229, 4: 279 };
  var SAME_DAY = { 1: 40, 2: 50, 3: 60, 4: 70 };
  var bedsSel = document.querySelector('[data-extra-beds]');
  var sameDay = document.querySelector('[data-extra-sameday]');
  var extraDate = document.querySelector('[data-extra-date]');
  var extraAddress = document.querySelector('[data-extra-address]');
  var extraPrice = document.querySelector('[data-extra-price]');
  var extraBreakdown = document.querySelector('[data-extra-breakdown]');
  var extraEmail = document.querySelector('[data-extra-email]');
  var sameDayLabel = document.querySelector('[data-extra-sameday-label]');

  function extraEstimate() {
    var beds = bedsSel ? Number(bedsSel.value) : 2;
    if (!CARD[beds]) beds = 2;
    var base = CARD[beds];
    var extra = sameDay && sameDay.checked ? SAME_DAY[beds] : 0;
    return { beds: beds, base: base, extra: extra, total: base + extra };
  }
  function refreshExtra() {
    if (!bedsSel) return;
    var est = extraEstimate();
    if (sameDayLabel) sameDayLabel.textContent = 'Add same-day extra (+$' + SAME_DAY[est.beds] + ')';
    if (extraPrice) extraPrice.textContent = money(est.total);
    if (extraBreakdown) {
      extraBreakdown.textContent = est.beds + ' bed · ' + money(est.base) + (est.extra ? ' + same-day ' + money(est.extra) : '') + ' · GST not charged';
    }
    if (extraEmail) {
      var dateVal = extraDate && extraDate.value ? extraDate.value : 'not specified';
      var addr = extraAddress && extraAddress.value.trim() ? extraAddress.value.trim() : 'not specified';
      var body = [
        'Hi Inner Turn,',
        '',
        'I would like to request an extra turn.',
        '',
        'Bed count: ' + est.beds,
        'Same-day: ' + (est.extra ? 'Yes (+' + money(est.extra) + ')' : 'No'),
        'Target date: ' + dateVal,
        'Suburb / street address: ' + addr,
        'Estimated card price: ' + money(est.total) + ' (GST not charged)',
        '',
        'I understand nothing books without written OK.',
        '',
        'Thanks,',
        document.body.getAttribute('data-client') || ''
      ].join('\n');
      var subject = 'Extra turn request - ' + (document.body.getAttribute('data-lot') || 'Inner Turn');
      extraEmail.setAttribute('href', 'mailto:desk@innerturn.com.au?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body));
    }
  }
  [bedsSel, sameDay, extraDate, extraAddress].forEach(function (el) {
    if (!el) return;
    el.addEventListener('input', refreshExtra);
    el.addEventListener('change', refreshExtra);
  });

  /* ---------- Issue / damage report (manager dashboard) ---------- */
  var reportRoot = document.querySelector('[data-report]');
  var reportEmail = document.querySelector('[data-report-email]');
  var reportStatus = document.querySelector('[data-report-status]');
  var reportProp = document.querySelector('[data-report-property]');
  var reportCat = document.querySelector('[data-report-category]');
  var reportUrg = document.querySelector('[data-report-urgency]');
  var reportDetails = document.querySelector('[data-report-details]');

  function reportData() {
    var opt = reportProp && reportProp.selectedIndex >= 0 ? reportProp.options[reportProp.selectedIndex] : null;
    var chosen = !!(reportProp && reportProp.value);
    return {
      chosen: chosen,
      property: chosen ? reportProp.value : 'Not selected',
      cleanerEmail: chosen && opt ? (opt.getAttribute('data-cleaner-email') || '') : '',
      cleanerName: chosen && opt ? (opt.getAttribute('data-cleaner-name') || '') : '',
      category: reportCat ? reportCat.value : '',
      urgency: reportUrg ? reportUrg.value : '',
      details: reportDetails && reportDetails.value.trim() ? reportDetails.value.trim() : '(no description added)'
    };
  }

  function reportText() {
    var d = reportData();
    return [
      'Hi Inner Turn,',
      '',
      'Issue / damage report for ' + (document.body.getAttribute('data-lot') || 'confirmed lot') + '.',
      '',
      'Property: ' + d.property,
      'Assigned cleaner: ' + (d.cleanerName || 'not selected'),
      'Category: ' + d.category,
      'Urgency: ' + d.urgency,
      '',
      'Details:',
      d.details,
      '',
      'Photos: attached to this email.',
      '',
      'Thanks,',
      document.body.getAttribute('data-client') || ''
    ].join('\n');
  }

  function refreshReport() {
    if (!reportEmail) return;
    var d = reportData();
    var subject = 'Issue report - ' + d.category + ' - ' + (d.chosen ? d.property : (document.body.getAttribute('data-lot') || 'Inner Turn'));
    var href = 'mailto:desk@innerturn.com.au?';
    if (d.cleanerEmail) href += 'cc=' + encodeURIComponent(d.cleanerEmail) + '&';
    href += 'subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(reportText());
    reportEmail.setAttribute('href', href);
  }

  if (reportRoot) {
    [reportProp, reportCat, reportUrg, reportDetails].forEach(function (el) {
      if (!el) return;
      el.addEventListener('input', refreshReport);
      el.addEventListener('change', refreshReport);
    });
    if (reportEmail) {
      reportEmail.addEventListener('click', function () {
        refreshReport();
        if (reportProp && !reportProp.value && reportStatus) {
          reportStatus.textContent = 'Tip: choose the property so the assigned cleaner is copied in.';
        }
      });
    }
    refreshReport();
  }

  function flashCopy(btn, labelSel, statusNode, build, okMsg) {
    if (!btn) return;
    var label = btn.querySelector(labelSel) || btn;
    var original = label.textContent;
    var timer = null;
    btn.addEventListener('click', function () {
      copyText(build(), function (ok) {
        label.textContent = ok ? 'Copied!' : 'Copy failed';
        btn.classList.toggle('is-copied', ok);
        if (statusNode) statusNode.textContent = ok ? okMsg : 'Could not copy automatically.';
        clearTimeout(timer);
        timer = setTimeout(function () {
          label.textContent = original;
          btn.classList.remove('is-copied');
          if (statusNode) statusNode.textContent = '';
        }, 2400);
      });
    });
  }

  flashCopy(document.querySelector('[data-copy-report]'), '[data-copy-report-label]', reportStatus, reportText, 'Report copied to your clipboard.');

  /* ---------- Payment summary copy (manager dashboard) ----------
     Totals live on the authenticated HTML page, never in this public script. */
  function paymentText() {
    var btn = document.querySelector('[data-copy-payment]');
    var summary = btn ? String(btn.getAttribute('data-payment-summary') || '').trim() : '';
    if (summary) return summary.replace(/\s*\|\s*/g, '\n');
    return [
      'Inner Turn payment summary',
      'Invoice / payment details: desk@innerturn.com.au'
    ].join('\n');
  }
  flashCopy(document.querySelector('[data-copy-payment]'), '[data-copy-payment-label]', document.querySelector('[data-payment-status]'), paymentText, 'Payment summary copied to your clipboard.');

  /* ---------- Init ---------- */
  updateMilestones();
  updateCountdowns();
  applyView();
  applySort();
  applyRates();
  refreshDraftUI();
  refreshExtra();
  setInterval(updateCountdowns, 15 * 60 * 1000);

  /* ---------- Unified portal header nav, profile dropdown & mobile bottom nav ---------- */
  function computeInitials(name, email) {
    var src = String(name || '').trim();
    if (src) {
      var parts = src.split(/\s+/).filter(Boolean);
      if (parts.length >= 2) {
        return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
      }
      if (parts[0].length >= 2) return parts[0].slice(0, 2).toUpperCase();
      return parts[0].charAt(0).toUpperCase();
    }
    var em = String(email || '').split('@')[0] || 'IT';
    return em.slice(0, 2).toUpperCase();
  }

  function roleLabelText(role) {
    if (role === 'admin') return 'Admin';
    if (role === 'manager') return 'Manager';
    return 'Cleaner';
  }

  function createSvgEl(width, height, viewBox, className, paths) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', String(width));
    svg.setAttribute('height', String(height));
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('fill', 'none');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    if (className) svg.setAttribute('class', className);
    paths.forEach(function (spec) {
      var el = document.createElementNS(ns, spec.tag || 'path');
      Object.keys(spec).forEach(function (k) {
        if (k === 'tag') return;
        el.setAttribute(k, spec[k]);
      });
      svg.appendChild(el);
    });
    return svg;
  }

  function buildChevronSvg() {
    return createSvgEl(14, 14, '0 0 20 20', 'profile-caret-svg', [
      { d: 'M5.5 7.75L10 12.25L14.5 7.75', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }
    ]);
  }

  function buildNavIconSvg(kind) {
    if (kind === 'portal') {
      return createSvgEl(20, 20, '0 0 24 24', 'portal-bnav-icon', [
        { d: 'M3.75 10.5L12 3.75L20.25 10.5V19.5A1.5 1.5 0 0 1 18.75 21H5.25A1.5 1.5 0 0 1 3.75 19.5V10.5Z', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linejoin': 'round' },
        { d: 'M9.25 21V13.75H14.75V21', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linejoin': 'round' }
      ]);
    }
    if (kind === 'turns') {
      return createSvgEl(20, 20, '0 0 24 24', 'portal-bnav-icon', [
        { tag: 'rect', x: '4', y: '4.5', width: '16', height: '16', rx: '2.5', stroke: 'currentColor', 'stroke-width': '1.8' },
        { d: 'M8 2.75V6M16 2.75V6M4 9.5H20', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' },
        { d: 'M8.75 14.25L11 16.5L15.5 12', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }
      ]);
    }
    if (kind === 'directory') {
      return createSvgEl(20, 20, '0 0 24 24', 'portal-bnav-icon', [
        { tag: 'circle', cx: '9', cy: '8.5', r: '3.25', stroke: 'currentColor', 'stroke-width': '1.8' },
        { d: 'M3.5 19.25C3.5 16.25 5.95 14 9 14C12.05 14 14.5 16.25 14.5 19.25', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' },
        { tag: 'circle', cx: '16.5', cy: '9.5', r: '2.5', stroke: 'currentColor', 'stroke-width': '1.7' },
        { d: 'M15.5 14.5C18.05 14.7 20.25 16.55 20.5 19.25', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round' }
      ]);
    }
    if (kind === 'security') {
      return createSvgEl(20, 20, '0 0 24 24', 'portal-bnav-icon', [
        { d: 'M12 3.25L19 6.25V11.75C19 16.15 16.05 19.95 12 21.25C7.95 19.95 5 16.15 5 11.75V6.25L12 3.25Z', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linejoin': 'round' },
        { d: 'M9.25 12.25L11.1 14.1L14.9 10.25', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }
      ]);
    }
    return createSvgEl(20, 20, '0 0 24 24', 'portal-bnav-icon', [
      { tag: 'circle', cx: '12', cy: '8.5', r: '3.75', stroke: 'currentColor', 'stroke-width': '1.8' },
      { d: 'M5 19.75C5.5 16.3 8.35 14.25 12 14.25C15.65 14.25 18.5 16.3 19 19.75', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' }
    ]);
  }

  function resolveActiveNavKey() {
    var path = window.location.pathname || '';
    var hash = (window.location.hash || '').replace(/^#/, '').toLowerCase();
    if (path.indexOf('/progress/on-file.html') === 0) return 'directory';
    if (path.indexOf('/progress/view.html') === 0 || path.indexOf('/progress/report.html') === 0 || path.indexOf('/progress/kttc-') === 0) {
      return 'turns';
    }
    if (path.indexOf('/progress/portal.html') === 0) {
      if (hash === 'profile') return 'profile';
      if (hash === 'security') return 'security';
      var activeTab = document.querySelector('[data-portal-tab].is-active');
      if (activeTab) {
        var tabName = activeTab.getAttribute('data-portal-tab');
        if (tabName === 'profile') return 'profile';
        if (tabName === 'security') return 'security';
      }
      return 'portal';
    }
    return 'portal';
  }

  function syncActiveNavIndicators() {
    var activeKey = resolveActiveNavKey();
    var allNavLinks = document.querySelectorAll('[data-nav-key]');
    for (var i = 0; i < allNavLinks.length; i++) {
      var el = allNavLinks[i];
      var key = el.getAttribute('data-nav-key');
      var isCurrent = key === activeKey || (activeKey === 'security' && key === 'portal' && el.classList.contains('topbar-nav-link'));
      el.classList.toggle('is-active', isCurrent);
      if (isCurrent) {
        el.setAttribute('aria-current', 'page');
      } else {
        el.removeAttribute('aria-current');
      }
    }
  }

  function buildDesktopTopbarNav(topbar, roleKey) {
    var host = topbar.querySelector('[data-topbar-nav]');
    if (!host) return;
    host.textContent = '';

    var navItems = [
      { key: 'portal', label: 'My Portal', href: '/progress/portal.html' },
      { key: 'turns', label: 'Live Turns', href: '/progress/view.html' }
    ];
    if (roleKey === 'admin') {
      navItems.push({ key: 'directory', label: 'Directory', href: '/progress/on-file.html' });
    }
    navItems.push({ key: 'profile', label: 'Profile', href: '/progress/portal.html#profile' });

    navItems.forEach(function (item) {
      var a = document.createElement('a');
      a.className = 'topbar-nav-link';
      a.setAttribute('href', item.href);
      a.setAttribute('data-nav-key', item.key);
      a.textContent = item.label;
      host.appendChild(a);
    });
  }

  function buildMobileBottomNav(roleKey) {
    if (document.querySelector('[data-portal-bottom-nav]')) return;
    // Remove legacy cleaner-only bottom nav if already mounted to prevent overlap
    var legacy = document.querySelector('[data-cleaner-bottom-nav]');
    if (legacy && legacy.parentNode) {
      legacy.parentNode.removeChild(legacy);
      document.body.classList.remove('has-cleaner-bottom-nav');
    }

    var nav = document.createElement('nav');
    nav.className = 'portal-bottom-nav';
    nav.setAttribute('data-portal-bottom-nav', 'true');
    nav.setAttribute('aria-label', 'Portal navigation');

    var items = [
      { key: 'portal', label: 'Portal', href: '/progress/portal.html', icon: 'portal' },
      { key: 'turns', label: 'Turns', href: '/progress/view.html', icon: 'turns' }
    ];
    if (roleKey === 'admin') {
      items.push({ key: 'directory', label: 'Directory', href: '/progress/on-file.html', icon: 'directory' });
    } else {
      items.push({ key: 'security', label: 'Security', href: '/progress/portal.html#security', icon: 'security' });
    }
    items.push({ key: 'profile', label: 'Profile', href: '/progress/portal.html#profile', icon: 'profile' });

    items.forEach(function (item) {
      var a = document.createElement('a');
      a.className = 'portal-bnav-link';
      a.setAttribute('href', item.href);
      a.setAttribute('data-nav-key', item.key);
      a.appendChild(buildNavIconSvg(item.icon));
      var lbl = document.createElement('span');
      lbl.className = 'portal-bnav-label';
      lbl.textContent = item.label;
      a.appendChild(lbl);
      nav.appendChild(a);
    });

    document.body.appendChild(nav);
    document.body.classList.add('has-portal-bottom-nav');
  }

  function initPortalSessionBar() {
    var topbar = document.querySelector('header.topbar');
    if (!topbar || topbar.classList.contains('topbar-public') || topbar.querySelector('[data-portal-session-bar]')) return;
    var mountTarget = topbar.querySelector('.topbar-right') || topbar;

    fetch('/api/progress-auth/session', { method: 'GET', credentials: 'same-origin', headers: { 'Accept': 'application/json' } })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (!data || !data.authenticated || !data.user) return;
        var u = data.user;
        var displayName = u.displayName || u.name || u.email;
        var roleKey = u.role === 'admin' ? 'admin' : u.role === 'manager' ? 'manager' : 'cleaner';
        var roleText = roleLabelText(roleKey);

        buildDesktopTopbarNav(topbar, roleKey);
        buildMobileBottomNav(roleKey);

        var bar = document.createElement('div');
        bar.className = 'topbar-auth profile-menu';
        bar.setAttribute('data-portal-session-bar', 'true');

        var trigger = document.createElement('button');
        trigger.className = 'profile-trigger';
        trigger.setAttribute('type', 'button');
        trigger.setAttribute('aria-haspopup', 'menu');
        trigger.setAttribute('aria-expanded', 'false');
        trigger.setAttribute('aria-label', 'Account menu for ' + displayName);
        trigger.setAttribute('data-profile-trigger', 'true');

        var avatar = document.createElement('span');
        avatar.className = 'profile-avatar is-' + roleKey;
        avatar.setAttribute('aria-hidden', 'true');
        avatar.setAttribute('data-profile-avatar', 'true');
        avatar.textContent = computeInitials(displayName, u.email);

        var nameSpan = document.createElement('span');
        nameSpan.className = 'profile-trigger-name';
        nameSpan.setAttribute('data-profile-trigger-name', 'true');
        nameSpan.textContent = displayName;

        var rolePill = document.createElement('span');
        rolePill.className = 'profile-role-pill is-' + roleKey;
        rolePill.textContent = roleText;

        var caretWrap = document.createElement('span');
        caretWrap.className = 'profile-caret';
        caretWrap.setAttribute('aria-hidden', 'true');
        caretWrap.appendChild(buildChevronSvg());

        trigger.appendChild(avatar);
        trigger.appendChild(nameSpan);
        trigger.appendChild(rolePill);
        trigger.appendChild(caretWrap);

        var dropdown = document.createElement('div');
        dropdown.className = 'profile-dropdown is-hidden';
        dropdown.setAttribute('role', 'menu');
        dropdown.setAttribute('aria-label', 'Account and portal menu');
        dropdown.setAttribute('data-profile-dropdown', 'true');

        var head = document.createElement('div');
        head.className = 'profile-dd-head';

        var headTop = document.createElement('div');
        headTop.className = 'profile-dd-head-row';
        var ddName = document.createElement('strong');
        ddName.className = 'profile-dd-name';
        ddName.setAttribute('data-profile-dd-name', 'true');
        ddName.textContent = displayName;
        var ddRole = document.createElement('span');
        ddRole.className = 'profile-role-pill is-' + roleKey;
        ddRole.textContent = roleText;
        headTop.appendChild(ddName);
        headTop.appendChild(ddRole);

        var ddEmail = document.createElement('span');
        ddEmail.className = 'profile-dd-email';
        ddEmail.textContent = u.email;

        head.appendChild(headTop);
        head.appendChild(ddEmail);
        dropdown.appendChild(head);

        var div1 = document.createElement('div');
        div1.className = 'profile-dd-sep';
        div1.setAttribute('role', 'separator');
        dropdown.appendChild(div1);

        var links = [
          { label: 'Profile & Settings', href: '/progress/portal.html#profile', note: 'Name, contact & preferences' },
          { label: 'My Portal', href: '/progress/portal.html', note: 'Overview & assigned turns' },
          { label: 'Live Turn View', href: '/progress/view.html', note: 'Live status & photo packs' }
        ];
        if (roleKey === 'admin') {
          links.push({ label: 'Admin Directory', href: '/progress/on-file.html', note: 'Managers, cleaners & payouts' });
        }
        links.push({ label: 'Passkeys & Security', href: '/progress/portal.html#security', note: 'Face ID, Touch ID & password' });

        function closeMenu(focusTrigger) {
          dropdown.classList.add('is-hidden');
          trigger.setAttribute('aria-expanded', 'false');
          bar.classList.remove('is-open');
          if (focusTrigger) trigger.focus();
        }

        function openMenu() {
          dropdown.classList.remove('is-hidden');
          trigger.setAttribute('aria-expanded', 'true');
          bar.classList.add('is-open');
        }

        links.forEach(function (item) {
          var a = document.createElement('a');
          a.className = 'profile-dd-item';
          a.setAttribute('role', 'menuitem');
          a.setAttribute('href', item.href);

          var t = document.createElement('span');
          t.className = 'profile-dd-item-title';
          t.textContent = item.label;
          var sub = document.createElement('span');
          sub.className = 'profile-dd-item-note';
          sub.textContent = item.note;
          a.appendChild(t);
          a.appendChild(sub);

          a.addEventListener('click', function () {
            closeMenu(false);
          });
          dropdown.appendChild(a);
        });

        var divSite = document.createElement('div');
        divSite.className = 'profile-dd-sep';
        divSite.setAttribute('role', 'separator');
        dropdown.appendChild(divSite);

        var siteLabel = document.createElement('div');
        siteLabel.className = 'profile-dd-section-label';
        siteLabel.textContent = 'Main site';
        dropdown.appendChild(siteLabel);

        var siteLinks = [
          { label: 'Inner Turn Home', href: 'https://www.innerturn.com.au/' },
          { label: 'Quote a Listing', href: 'https://www.innerturn.com.au/quote' }
        ];
        siteLinks.forEach(function (item) {
          var a = document.createElement('a');
          a.className = 'profile-dd-item profile-dd-site-item';
          a.setAttribute('role', 'menuitem');
          a.setAttribute('href', item.href);
          var t = document.createElement('span');
          t.className = 'profile-dd-item-title';
          t.textContent = item.label;
          a.appendChild(t);
          a.addEventListener('click', function () {
            closeMenu(false);
          });
          dropdown.appendChild(a);
        });

        var div2 = document.createElement('div');
        div2.className = 'profile-dd-sep';
        div2.setAttribute('role', 'separator');
        dropdown.appendChild(div2);

        var outBtn = document.createElement('button');
        outBtn.className = 'profile-dd-item profile-dd-signout';
        outBtn.setAttribute('type', 'button');
        outBtn.setAttribute('role', 'menuitem');
        outBtn.textContent = 'Sign out';
        outBtn.addEventListener('click', function () {
          outBtn.disabled = true;
          outBtn.textContent = 'Signing out...';
          fetch('/api/progress-auth/logout', { method: 'POST', credentials: 'same-origin' })
            .then(function () { window.location.assign('/progress/login.html'); })
            .catch(function () { window.location.assign('/progress/login.html'); });
        });
        dropdown.appendChild(outBtn);

        trigger.addEventListener('click', function (ev) {
          ev.stopPropagation();
          if (dropdown.classList.contains('is-hidden')) {
            openMenu();
          } else {
            closeMenu(false);
          }
        });

        document.addEventListener('click', function (ev) {
          if (!bar.contains(ev.target) && !dropdown.classList.contains('is-hidden')) {
            closeMenu(false);
          }
        });

        document.addEventListener('keydown', function (ev) {
          if (ev.key === 'Escape' && !dropdown.classList.contains('is-hidden')) {
            ev.preventDefault();
            closeMenu(true);
          }
        });

        bar.appendChild(trigger);
        bar.appendChild(dropdown);
        mountTarget.appendChild(bar);

        syncActiveNavIndicators();
        window.addEventListener('hashchange', syncActiveNavIndicators);
        document.addEventListener('click', function (ev) {
          if (ev.target && ev.target.closest && ev.target.closest('[data-portal-tab]')) {
            setTimeout(syncActiveNavIndicators, 0);
          }
        });

        window.InnerTurnProfileMenu = {
          update: function (profile) {
            if (!profile) return;
            var nextName = profile.displayName || profile.name || u.email;
            avatar.textContent = computeInitials(nextName, u.email);
            nameSpan.textContent = nextName;
            ddName.textContent = nextName;
            trigger.setAttribute('aria-label', 'Account menu for ' + nextName);
          }
        };
      })
      .catch(function () {});
  }
  initPortalSessionBar();

})();
