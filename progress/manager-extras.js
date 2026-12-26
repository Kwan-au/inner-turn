/* Inner Turn — manager dashboard extras.
   Property Management Checklist (localStorage per page + property) and Property Management History filters.
   CSP-safe: addEventListener only, no inline styles, progress shown with <progress> elements. */
(function () {
  'use strict';

  function all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function text(el) { return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : ''; }

  var pageKey = 'innerturn-progress:' + (window.location.pathname || 'lot') + ':pm';

  function storeGet(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }
  function storeSet(key, value) {
    try { window.localStorage.setItem(key, value); } catch (e) { /* private mode */ }
  }
  function storeDel(key) {
    try { window.localStorage.removeItem(key); } catch (e) { /* private mode */ }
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

  function copyText(str, done) {
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      navigator.clipboard.writeText(str).then(function () { done(true); }, function () { done(fallbackCopy(str)); });
    } else {
      done(fallbackCopy(str));
    }
  }

  function flash(btn, statusNode, build, okMsg) {
    if (!btn) return;
    var label = btn.querySelector('[data-mx-label]') || btn;
    var original = label.textContent;
    var timer = null;
    btn.addEventListener('click', function () {
      copyText(build(), function (ok) {
        label.textContent = ok ? 'Copied!' : 'Copy failed';
        btn.classList.toggle('is-copied', ok);
        if (statusNode) statusNode.textContent = ok ? okMsg : 'Could not copy automatically. Please select and copy the text instead.';
        clearTimeout(timer);
        timer = setTimeout(function () {
          label.textContent = original;
          btn.classList.remove('is-copied');
          if (statusNode) statusNode.textContent = '';
        }, 2600);
      });
    });
  }

  /* Open a closed <details> when a jump link points inside it (e.g. the extra-turn calculator). */
  all('.jump a[href^="#"]').forEach(function (a) {
    a.addEventListener('click', function () {
      var target = document.getElementById(a.getAttribute('href').slice(1));
      if (!target) return;
      var d = target.closest('details');
      if (d) d.open = true;
      all('details', target).forEach(function (inner) { inner.open = true; });
    });
  });

  /* ======================= Property Management Checklist ======================= */
  var checklist = document.querySelector('[data-pm-checklist]');
  if (checklist) {
    var propSelect = checklist.querySelector('[data-pm-property]');
    var boxes = all('[data-pm-item]', checklist);
    var bar = checklist.querySelector('[data-pm-bar]');
    var label = checklist.querySelector('[data-pm-label]');
    var scopeLabel = checklist.querySelector('[data-pm-scope]');
    var statusNode = checklist.querySelector('[data-pm-status]');
    var resetBtn = checklist.querySelector('[data-pm-reset]');
    var rollup = checklist.querySelector('[data-pm-rollup]');
    var factNodes = all('[data-pm-fact]', checklist);
    var current = 'portfolio';

    function propName(id) {
      if (!propSelect) return id;
      var opt = all('option', propSelect).filter(function (o) { return o.value === id; })[0];
      return opt ? text(opt) : id;
    }

    function keyFor(id) { return pageKey + ':checklist:' + id; }
    function serverScope(id) { return (window.location.pathname || '/progress/kttc-jan-2027.html') + ':' + id; }

    function syncFromServer(id) {
      fetch('/api/progress/checklists?scope=' + encodeURIComponent(serverScope(id)), {
        method: 'GET',
        credentials: 'same-origin',
        headers: { 'Accept': 'application/json' }
      }).then(function (res) {
        return res.ok ? res.json() : null;
      }).then(function (data) {
        if (!data || !data.ok || !data.items || typeof data.items !== 'object') return;
        storeSet(keyFor(id), JSON.stringify(data.items));
        render();
        if (id === current && statusNode && data.updatedAtAedt) {
          statusNode.textContent = 'Synced across devices (' + data.updatedAtAedt + ').';
        }
      }).catch(function () { /* keep local fallback */ });
    }

    function syncToServer(id, state) {
      if (statusNode) statusNode.textContent = 'Saving to desk...';
      fetch('/api/progress/checklists?scope=' + encodeURIComponent(serverScope(id)), {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ items: state })
      }).then(function (res) {
        return res.ok ? res.json() : null;
      }).then(function (data) {
        if (statusNode) {
          statusNode.textContent = (data && data.ok)
            ? ('Saved & synced (' + (data.updatedAtAedt || 'just now') + ').')
            : 'Saved on this device (sync pending).';
        }
      }).catch(function () {
        if (statusNode) statusNode.textContent = 'Saved on this device (offline).';
      });
    }

    function loadState(id) {
      var raw = storeGet(keyFor(id));
      if (!raw) return {};
      try {
        var parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
      } catch (e) { return {}; }
    }

    function countDone(state) {
      return boxes.filter(function (b) { return !!state[b.getAttribute('data-pm-item')]; }).length;
    }

    function setBar(el, done, total) {
      if (!el) return;
      el.setAttribute('max', String(total));
      el.setAttribute('value', String(done));
      el.textContent = done + ' of ' + total;
    }

    function renderFacts() {
      if (!propSelect) return;
      var opt = propSelect.options[propSelect.selectedIndex];
      factNodes.forEach(function (node) {
        var name = node.getAttribute('data-pm-fact');
        var v = opt ? opt.getAttribute('data-' + name) : '';
        node.textContent = v || '—';
      });
    }

    function renderRecords() {
      all('[data-pm-record]', checklist).forEach(function (rec) {
        var specific = rec.getAttribute('data-record-' + current);
        var base = rec.getAttribute('data-record-default') || '';
        var value = specific || base;
        rec.textContent = value;
        rec.classList.remove('is-confirmed', 'is-waiting');
        if (/^Confirmed|^Noted|^Locked/i.test(value)) rec.classList.add('is-confirmed');
        else if (/^Waiting|^Expected|^Pending|^Not yet|^Due/i.test(value)) rec.classList.add('is-waiting');
        rec.classList.toggle('is-hidden', !value);
      });
    }

    function renderRollup() {
      if (!rollup || !propSelect) return;
      all('[data-pm-rollup-prop]', rollup).forEach(function (li) {
        var id = li.getAttribute('data-pm-rollup-prop');
        var done = countDone(loadState(id));
        var pct = Math.round((done / boxes.length) * 100);
        var pctEl = li.querySelector('[data-pm-rollup-pct]');
        if (pctEl) pctEl.textContent = done + '/' + boxes.length + ' · ' + pct + '%';
        setBar(li.querySelector('progress'), done, boxes.length);
      });
    }

    function render() {
      var state = loadState(current);
      boxes.forEach(function (b) {
        var on = !!state[b.getAttribute('data-pm-item')];
        b.checked = on;
        var li = b.closest('.pm-item');
        if (li) li.classList.toggle('is-done', on);
      });
      var done = countDone(state);
      var total = boxes.length;
      var pct = total ? Math.round((done / total) * 100) : 0;
      if (label) label.textContent = done + ' of ' + total + ' checked · ' + pct + '%';
      if (scopeLabel) scopeLabel.textContent = propName(current);
      setBar(bar, done, total);
      all('[data-pm-stage]', checklist).forEach(function (stage) {
        var sb = all('[data-pm-item]', stage);
        var sd = sb.filter(function (b) { return b.checked; }).length;
        var c = stage.querySelector('[data-pm-stage-count]');
        if (c) c.textContent = sd + ' of ' + sb.length;
      });
      renderFacts();
      renderRecords();
      renderRollup();
    }

    boxes.forEach(function (b) {
      b.addEventListener('change', function () {
        var state = loadState(current);
        var id = b.getAttribute('data-pm-item');
        if (b.checked) state[id] = true; else delete state[id];
        storeSet(keyFor(current), JSON.stringify(state));
        render();
        syncToServer(current, state);
      });
    });

    if (propSelect) {
      var savedProp = storeGet(pageKey + ':checklist-scope');
      if (savedProp && all('option', propSelect).some(function (o) { return o.value === savedProp; })) {
        propSelect.value = savedProp;
      }
      current = propSelect.value || 'portfolio';
      propSelect.addEventListener('change', function () {
        current = propSelect.value || 'portfolio';
        storeSet(pageKey + ':checklist-scope', current);
        if (statusNode) statusNode.textContent = '';
        render();
        syncFromServer(current);
      });
    }

    all('[data-pm-goto]', checklist).forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!propSelect) return;
        propSelect.value = btn.getAttribute('data-pm-goto');
        current = propSelect.value;
        storeSet(pageKey + ':checklist-scope', current);
        render();
        var head = checklist.querySelector('h2');
        if (head && head.scrollIntoView) head.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });

    if (resetBtn) {
      resetBtn.addEventListener('click', function () {
        var name = propName(current);
        if (!window.confirm('Reset the checklist for ' + name + '? This clears saved ticks across your devices.')) return;
        storeDel(keyFor(current));
        render();
        syncToServer(current, {});
      });
    }

    // Hydrate current scope and all property rollup scopes from Netlify Blobs
    syncFromServer(current);
    if (propSelect) {
      all('option', propSelect).forEach(function (opt) {
        if (opt.value && opt.value !== current) syncFromServer(opt.value);
      });
    }

    function checklistText() {
      var state = loadState(current);
      var done = countDone(state);
      var total = boxes.length;
      var lines = [
        'Keys to The Castle - Property Management Checklist',
        'Scope: ' + propName(current),
        'Progress: ' + done + ' of ' + total + ' checked (' + (total ? Math.round((done / total) * 100) : 0) + '%)'
      ];
      var facts = factNodes.map(function (n) {
        var dt = n.parentNode ? n.parentNode.querySelector('dt') : null;
        return (dt ? text(dt) + ': ' : '') + text(n);
      });
      if (facts.length) lines.push(facts.join(' | '));
      all('[data-pm-stage]', checklist).forEach(function (stage) {
        lines.push('');
        lines.push(text(stage.querySelector('h3')) + ':');
        all('.pm-item', stage).forEach(function (li) {
          var b = li.querySelector('[data-pm-item]');
          var rec = li.querySelector('[data-pm-record]');
          var recText = rec && !rec.classList.contains('is-hidden') ? ' (Desk record: ' + text(rec) + ')' : '';
          lines.push((b && b.checked ? '[x] ' : '[ ] ') + text(li.querySelector('.pm-title')) + recText);
        });
      });
      lines.push('');
      lines.push('Checklist ticks are a personal working list saved on this device. Nothing books or changes without written OK from the Inner Turn desk.');
      return lines.join('\n');
    }

    flash(checklist.querySelector('[data-pm-copy]'), statusNode, checklistText, 'Checklist status copied to your clipboard.');
    render();
  }

  /* ======================= Property Management History ======================= */
  var history = document.querySelector('[data-pm-history]');
  if (history) {
    var hProp = history.querySelector('[data-hist-property]');
    var hChips = all('[data-hist-type]', history);
    var items = all('[data-hist-item]', history);
    var hSummary = history.querySelector('[data-hist-summary]');
    var hEmpty = history.querySelector('[data-hist-empty]');
    var hStatus = history.querySelector('[data-hist-status]');
    var hType = 'all';

    function matches(item) {
      var p = hProp ? hProp.value : 'all';
      var props = (item.getAttribute('data-props') || 'all').split(/\s+/);
      var propOk = p === 'all' || props.indexOf('all') !== -1 || props.indexOf(p) !== -1;
      var typeOk = hType === 'all' || item.getAttribute('data-type') === hType;
      return propOk && typeOk;
    }

    function applyHistory() {
      var shown = 0;
      items.forEach(function (item) {
        var ok = matches(item);
        item.classList.toggle('is-hidden', !ok);
        if (ok) shown++;
      });
      if (hSummary) {
        var pName = hProp && hProp.selectedIndex >= 0 ? text(hProp.options[hProp.selectedIndex]) : 'All properties';
        var tBtn = hChips.filter(function (b) { return b.getAttribute('data-hist-type') === hType; })[0];
        hSummary.textContent = 'Showing ' + shown + ' of ' + items.length + ' entries · ' + pName + ' · ' + (tBtn ? text(tBtn).replace(/\s*\(\d+\)$/, '') : 'All events');
      }
      if (hEmpty) hEmpty.classList.toggle('is-hidden', shown !== 0);
    }

    hChips.forEach(function (btn) {
      btn.addEventListener('click', function () {
        hType = btn.getAttribute('data-hist-type') || 'all';
        hChips.forEach(function (b) { b.setAttribute('aria-pressed', b === btn ? 'true' : 'false'); });
        applyHistory();
      });
    });
    if (hProp) hProp.addEventListener('change', applyHistory);

    function historyText() {
      var visible = items.filter(function (i) { return !i.classList.contains('is-hidden'); });
      var lines = ['Keys to The Castle - Property Management History', hSummary ? text(hSummary) : ''];
      var phase = '';
      visible.forEach(function (item) {
        var ph = item.getAttribute('data-phase') === 'upcoming' ? 'Upcoming / scheduled' : 'Logged milestones';
        if (ph !== phase) { phase = ph; lines.push(''); lines.push(ph + ':'); }
        var ref = text(item.querySelector('.hist-ref'));
        lines.push('- ' + text(item.querySelector('.hist-date')) + ' | ' + text(item.querySelector('.hist-prop')) + ' | ' + text(item.querySelector('.hist-title')) + ' [' + text(item.querySelector('.hist-badge')) + ']');
        lines.push('  ' + text(item.querySelector('.hist-text')) + (ref ? ' (' + ref + ')' : ''));
      });
      lines.push('');
      lines.push('Logged milestones come from the email thread with the Inner Turn desk. Upcoming entries are scheduled, not completed. All times Melbourne (AEDT).');
      return lines.join('\n');
    }

    flash(history.querySelector('[data-hist-copy]'), hStatus, historyText, 'History summary copied to your clipboard.');

    /* Print shows the full history, then restores the filters. */
    var hiddenBeforePrint = null;
    window.addEventListener('beforeprint', function () {
      hiddenBeforePrint = items.filter(function (i) { return i.classList.contains('is-hidden'); });
      hiddenBeforePrint.forEach(function (i) { i.classList.remove('is-hidden'); });
    });
    window.addEventListener('afterprint', function () {
      if (hiddenBeforePrint) hiddenBeforePrint.forEach(function (i) { i.classList.add('is-hidden'); });
      hiddenBeforePrint = null;
    });

    applyHistory();
  }
})();
