/* Inner Turn — internal desk directory filters, copy summary, and admin dynamic manager management.
   View toggle and Print are handled by tracker.js. CSP-safe: zero inline styles or event handlers. */
(function () {
  'use strict';
  if (!document.body.classList.contains('dir-page')) return;

  function all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function text(el) { return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : ''; }
  function getEntries() { return all('[data-entry]'); }

  var groups = all('[data-dir-group]');
  var roleButtons = all('[data-role-filter]');
  var statusButtons = all('[data-status-filter]');
  var searchInput = document.querySelector('[data-dir-search]');
  var summary = document.querySelector('[data-dir-summary]');
  var empty = document.querySelector('[data-dir-empty]');
  var managersTbody = document.querySelector('[data-managers-tbody]');
  var kpiManagersEl = document.querySelector('[data-kpi-managers-confirmed]');
  var kpiManagersNoteEl = document.querySelector('[data-kpi-managers-note]');
  var managersGroupMetaEl = document.querySelector('[data-managers-group-meta]');
  var role = 'all';
  var status = 'all';

  function setPressed(buttons, active) {
    buttons.forEach(function (b) {
      var on = b === active;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function visible(entry) {
    return !entry.classList.contains('is-hidden');
  }

  function apply() {
    var entries = getEntries();
    var q = searchInput ? searchInput.value.trim().toLowerCase() : '';
    var terms = q ? q.split(/\s+/) : [];
    var shown = 0;
    entries.forEach(function (entry) {
      var roleOk = role === 'all' || entry.getAttribute('data-role') === role;
      var statusOk = status === 'all' || entry.getAttribute('data-status') === status;
      var hay = ((entry.getAttribute('data-search') || '') + ' ' + text(entry)).toLowerCase();
      var searchOk = terms.every(function (t) { return hay.indexOf(t) !== -1; });
      var show = roleOk && statusOk && searchOk;
      entry.classList.toggle('is-hidden', !show);
      if (show) shown++;
    });
    groups.forEach(function (g) {
      var any = all('[data-entry]', g).some(visible);
      g.classList.toggle('is-hidden', !any);
    });
    if (summary) summary.textContent = 'Showing ' + shown + ' of ' + entries.length + ' entries';
    if (empty) empty.classList.toggle('is-hidden', shown !== 0);
  }

  roleButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      role = btn.getAttribute('data-role-filter') || 'all';
      setPressed(roleButtons, btn);
      apply();
    });
  });
  statusButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      status = btn.getAttribute('data-status-filter') || 'all';
      setPressed(statusButtons, btn);
      apply();
    });
  });
  if (searchInput) {
    searchInput.addEventListener('input', apply);
    searchInput.addEventListener('search', apply);
  }

  function statusLabel(entry) {
    var pill = entry.querySelector('.pill');
    return text(pill) || entry.getAttribute('data-status') || '';
  }

  function buildSummary() {
    var entries = getEntries();
    var lines = [];
    lines.push('Inner Turn — Managers & Cleaners on File');
    lines.push('Internal Desk Directory (Unlisted — do not share with clients or cleaners)');
    lines.push('Updated Melbourne (AEDT)');
    var managers = entries.filter(function (e) { return e.getAttribute('data-role') === 'manager' && visible(e); });
    var cleaners = entries.filter(function (e) { return e.getAttribute('data-role') === 'cleaner' && visible(e); });
    if (managers.length) {
      lines.push('');
      lines.push('Managers (' + managers.length + ')');
      managers.forEach(function (e, i) {
        var name = text(e.querySelector('[data-field="name"]'));
        var biz = text(e.querySelector('[data-field="business"]'));
        lines.push((i + 1) + '. ' + name + (biz ? ' — ' + biz : '') + ' — ' + statusLabel(e));
      });
    }
    if (cleaners.length) {
      lines.push('');
      lines.push('Cleaners (' + cleaners.length + ')');
      cleaners.forEach(function (e, i) {
        var name = text(e.querySelector('[data-field="name"]'));
        var biz = text(e.querySelector('[data-field="business"]'));
        lines.push((i + 1) + '. ' + name + (biz ? ' — ' + biz : '') + ' — ' + statusLabel(e));
      });
    }
    lines.push('');
    lines.push('Inner Turn · desk@innerturn.com.au · 0451 224 857 · ABN 20 235 092 068');
    return lines.join('\n');
  }

  function copyText(str) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(str);
    }
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = str;
      ta.setAttribute('readonly', '');
      ta.className = 'sr-only';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        resolve();
      } catch (err) {
        reject(err);
      } finally {
        document.body.removeChild(ta);
      }
    });
  }

  var copyBtn = document.querySelector('[data-copy-directory]');
  var copyLabel = document.querySelector('[data-copy-directory-label]');
  var copyStatus = document.querySelector('[data-dir-status]');
  if (copyBtn) {
    copyBtn.addEventListener('click', function () {
      var orig = copyLabel ? copyLabel.textContent : 'Copy Summary';
      copyText(buildSummary()).then(function () {
        if (copyLabel) copyLabel.textContent = 'Copied';
        if (copyStatus) copyStatus.textContent = 'Visible directory summary copied to clipboard.';
        setTimeout(function () {
          if (copyLabel) copyLabel.textContent = orig;
        }, 2000);
      }).catch(function () {
        if (copyStatus) copyStatus.textContent = 'Copy unavailable — use Print / Save PDF instead.';
      });
    });
  }

  /* ---------- Admin: Dynamic Confirmed Managers ---------- */

  var bannerEl = document.querySelector('[data-admin-banner]');
  var formEl = document.querySelector('[data-add-manager-form]');
  var submitBtn = document.querySelector('[data-add-manager-submit]');

  function showBanner(kind, message) {
    if (!bannerEl) return;
    bannerEl.classList.remove('is-hidden', 'ok', 'err');
    if (!message) {
      bannerEl.classList.add('is-hidden');
      bannerEl.textContent = '';
      return;
    }
    bannerEl.classList.add(kind === 'err' ? 'err' : 'ok');
    bannerEl.textContent = message;
  }

  function formatMelbourneTime(iso) {
    if (!iso) return '';
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return '';
      return d.toLocaleString('en-AU', {
        timeZone: 'Australia/Melbourne',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true
      }) + ' AEDT';
    } catch (e) {
      return iso;
    }
  }

  function updateManagerCounters(dynamicCount) {
    var baseConfirmed = kpiManagersEl ? Number(kpiManagersEl.getAttribute('data-base-confirmed') || '1') : 1;
    var totalConfirmed = baseConfirmed + dynamicCount;
    var totalManagers = totalConfirmed + 1; // +1 pending lead (Philip)
    if (kpiManagersEl) kpiManagersEl.textContent = String(totalConfirmed);
    if (kpiManagersNoteEl) {
      kpiManagersNoteEl.textContent = dynamicCount > 0
        ? 'Keys to The Castle + ' + dynamicCount + ' added via Admin'
        : 'Keys to The Castle · confirmed lot';
    }
    if (managersGroupMetaEl) {
      managersGroupMetaEl.textContent = totalManagers + ' managers · ' + totalConfirmed + ' confirmed · 1 lead';
    }
  }

  function apiAdmin(method, payload) {
    var opts = {
      method: method,
      credentials: 'same-origin',
      headers: { 'Accept': 'application/json' }
    };
    if (payload !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(payload);
    }
    return fetch('/api/progress-auth/admin-managers', opts).then(function (res) {
      return res.json().catch(function () { return { ok: false, error: 'Invalid server response.' }; }).then(function (data) {
        return { status: res.status, data: data };
      });
    });
  }

  function buildDynamicManagerRow(mgr) {
    var tr = document.createElement('tr');
    tr.className = 'dir-row';
    tr.setAttribute('data-entry', '');
    tr.setAttribute('data-dynamic-manager', mgr.email);
    tr.setAttribute('data-role', 'manager');
    tr.setAttribute('data-status', 'on-file');
    tr.setAttribute(
      'data-search',
      [mgr.name, mgr.company, mgr.email, mgr.phone, mgr.suburbs, mgr.lotSummary, mgr.confirmationRef, 'added via admin confirmed']
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
    );

    // Col 1: Manager
    var tdMgr = document.createElement('td');
    tdMgr.setAttribute('data-label', 'Manager');
    var strongName = document.createElement('strong');
    strongName.className = 'dir-name';
    strongName.setAttribute('data-field', 'name');
    strongName.textContent = mgr.name;
    var spanBiz = document.createElement('span');
    spanBiz.className = 'meta';
    spanBiz.setAttribute('data-field', 'business');
    spanBiz.textContent = mgr.company;
    var badges = document.createElement('div');
    badges.className = 'dir-badges';
    var pillOk = document.createElement('span');
    pillOk.className = 'pill ok';
    pillOk.textContent = 'On File · Confirmed';
    var pillAdm = document.createElement('span');
    pillAdm.className = 'pill pill-admin';
    pillAdm.textContent = 'Added via Admin';
    badges.appendChild(pillOk);
    badges.appendChild(pillAdm);
    var refNote = document.createElement('span');
    refNote.className = 'dir-ref-note';
    refNote.textContent = 'Email ref: ' + mgr.confirmationRef;
    tdMgr.appendChild(strongName);
    tdMgr.appendChild(spanBiz);
    tdMgr.appendChild(badges);
    tdMgr.appendChild(refNote);

    // Col 2: Contact
    var tdContact = document.createElement('td');
    tdContact.setAttribute('data-label', 'Contact');
    var mailA = document.createElement('a');
    mailA.setAttribute('href', 'mailto:' + mgr.email);
    mailA.textContent = mgr.email;
    tdContact.appendChild(mailA);
    tdContact.appendChild(document.createElement('br'));
    if (mgr.phone) {
      var telA = document.createElement('a');
      telA.setAttribute('href', 'tel:' + mgr.phone.replace(/[^\d+]/g, ''));
      telA.textContent = mgr.phone;
      tdContact.appendChild(telA);
    } else {
      var noPhone = document.createElement('span');
      noPhone.className = 'meta';
      noPhone.textContent = 'Phone: Not recorded';
      tdContact.appendChild(noPhone);
    }

    // Col 3: Suburbs / portfolio
    var tdSuburbs = document.createElement('td');
    tdSuburbs.setAttribute('data-label', 'Suburbs / portfolio');
    tdSuburbs.textContent = mgr.suburbs || 'Melbourne inner ring (per written confirmation)';

    // Col 4: Lots / status
    var tdLots = document.createElement('td');
    tdLots.setAttribute('data-label', 'Lots / status');
    var lotsText = mgr.lotSummary ? mgr.lotSummary + '. ' : '';
    lotsText += 'Confirmed in writing (' + mgr.confirmationRef + ').';
    tdLots.textContent = lotsText;
    if (mgr.addedAt) {
      var addedMeta = document.createElement('span');
      addedMeta.className = 'meta';
      addedMeta.textContent = 'Added ' + formatMelbourneTime(mgr.addedAt);
      tdLots.appendChild(addedMeta);
    }

    // Col 5: Card-rate tier / notes
    var tdRates = document.createElement('td');
    tdRates.setAttribute('data-label', 'Card-rate tier / notes');
    tdRates.textContent = 'Published card rates, GST not charged: 1-bed $149 · 2-bed $189 · 3-bed $229 · 4-bed $279.';
    if (mgr.setupEmailSentAt) {
      var sentMeta = document.createElement('span');
      sentMeta.className = 'meta';
      sentMeta.textContent = 'Setup email sent ' + formatMelbourneTime(mgr.setupEmailSentAt);
      tdRates.appendChild(sentMeta);
    }

    // Col 6: Dashboard & Actions
    var tdDash = document.createElement('td');
    tdDash.setAttribute('data-label', 'Dashboard & access');
    var dashLink = document.createElement('a');
    if (mgr.dashboardPath) {
      dashLink.setAttribute('href', mgr.dashboardPath);
      dashLink.textContent = mgr.dashboardPath;
    } else {
      dashLink.setAttribute('href', '/progress/portal.html');
      dashLink.textContent = 'Portal home (dashboard pending)';
    }
    tdDash.appendChild(dashLink);

    var rowActions = document.createElement('div');
    rowActions.className = 'dir-row-actions';

    var setupBtn = document.createElement('button');
    setupBtn.className = 'btn btn-xs';
    setupBtn.setAttribute('type', 'button');
    setupBtn.textContent = 'Send setup email';

    var revokeBtn = document.createElement('button');
    revokeBtn.className = 'btn btn-xs btn-danger';
    revokeBtn.setAttribute('type', 'button');
    revokeBtn.textContent = 'Revoke access';

    rowActions.appendChild(setupBtn);
    rowActions.appendChild(revokeBtn);
    tdDash.appendChild(rowActions);

    // Inline confirmation box (avoids window.confirm and stays CSP-clean)
    var confirmBox = document.createElement('div');
    confirmBox.className = 'dir-confirm-box is-hidden';
    var confirmText = document.createElement('span');
    var confirmBtns = document.createElement('div');
    confirmBtns.className = 'dir-confirm-btns';
    var confirmYes = document.createElement('button');
    confirmYes.className = 'btn btn-xs btn-primary';
    confirmYes.setAttribute('type', 'button');
    var confirmNo = document.createElement('button');
    confirmNo.className = 'btn btn-xs';
    confirmNo.setAttribute('type', 'button');
    confirmNo.textContent = 'Cancel';
    confirmBtns.appendChild(confirmYes);
    confirmBtns.appendChild(confirmNo);
    confirmBox.appendChild(confirmText);
    confirmBox.appendChild(confirmBtns);
    tdDash.appendChild(confirmBox);

    var rowStatus = document.createElement('span');
    rowStatus.className = 'dir-row-status';
    rowStatus.setAttribute('role', 'status');
    rowStatus.setAttribute('aria-live', 'polite');
    tdDash.appendChild(rowStatus);

    var pendingAction = '';

    function closeConfirm() {
      pendingAction = '';
      confirmBox.classList.add('is-hidden');
      confirmYes.disabled = false;
      confirmYes.classList.remove('btn-danger');
      confirmYes.classList.add('btn-primary');
    }

    setupBtn.addEventListener('click', function () {
      pendingAction = 'send-setup';
      confirmText.textContent = 'Send a 30-min set-password email to ' + mgr.email + '?';
      confirmYes.textContent = 'Confirm send';
      confirmYes.classList.remove('btn-danger');
      confirmYes.classList.add('btn-primary');
      confirmBox.classList.remove('is-hidden');
    });

    revokeBtn.addEventListener('click', function () {
      pendingAction = 'revoke';
      confirmText.textContent = 'Revoke portal access and delete stored password for ' + mgr.email + '?';
      confirmYes.textContent = 'Confirm revoke';
      confirmYes.classList.remove('btn-primary');
      confirmYes.classList.add('btn-danger');
      confirmBox.classList.remove('is-hidden');
    });

    confirmNo.addEventListener('click', closeConfirm);

    confirmYes.addEventListener('click', function () {
      if (pendingAction === 'send-setup') {
        confirmYes.disabled = true;
        confirmYes.textContent = 'Sending...';
        rowStatus.classList.remove('err');
        rowStatus.textContent = '';
        apiAdmin('POST', { action: 'send-setup', email: mgr.email }).then(function (res) {
          closeConfirm();
          if (!res.data || !res.data.ok) {
            rowStatus.classList.add('err');
            rowStatus.textContent = (res.data && res.data.error) || 'Could not send setup email.';
            return;
          }
          if (res.data.emailSent) {
            showBanner('ok', 'Set-password email sent to ' + mgr.email + ' (valid 30 minutes, single use).');
            if (Array.isArray(res.data.managers)) renderDynamicManagers(res.data.managers);
          } else {
            rowStatus.classList.add('err');
            rowStatus.textContent = 'Email failed to send (' + (res.data.emailError || 'unknown error') + ').';
          }
        }).catch(function () {
          closeConfirm();
          rowStatus.classList.add('err');
          rowStatus.textContent = 'Network error while sending setup email.';
        });
      } else if (pendingAction === 'revoke') {
        confirmYes.disabled = true;
        confirmYes.textContent = 'Revoking...';
        apiAdmin('DELETE', { email: mgr.email }).then(function (res) {
          closeConfirm();
          if (!res.data || !res.data.ok) {
            rowStatus.classList.add('err');
            rowStatus.textContent = (res.data && res.data.error) || 'Could not revoke access.';
            return;
          }
          showBanner('ok', 'Portal access revoked for ' + mgr.email + '. Stored password and pending reset links were deleted.');
          if (Array.isArray(res.data.managers)) {
            renderDynamicManagers(res.data.managers);
          }
        }).catch(function () {
          closeConfirm();
          rowStatus.classList.add('err');
          rowStatus.textContent = 'Network error while revoking access.';
        });
      }
    });

    tr.appendChild(tdMgr);
    tr.appendChild(tdContact);
    tr.appendChild(tdSuburbs);
    tr.appendChild(tdLots);
    tr.appendChild(tdRates);
    tr.appendChild(tdDash);
    return tr;
  }

  function renderDynamicManagers(managers) {
    if (!managersTbody) return;
    all('[data-dynamic-manager]', managersTbody).forEach(function (row) {
      row.parentNode.removeChild(row);
    });
    var list = Array.isArray(managers) ? managers : [];
    var firstStatic = managersTbody.firstElementChild;
    list.forEach(function (mgr) {
      var row = buildDynamicManagerRow(mgr);
      if (firstStatic) {
        managersTbody.insertBefore(row, firstStatic);
      } else {
        managersTbody.appendChild(row);
      }
    });
    updateManagerCounters(list.length);
    apply();
  }

  function hydrateDynamicManagers() {
    apiAdmin('GET').then(function (res) {
      if (res.status === 200 && res.data && res.data.ok && Array.isArray(res.data.managers)) {
        renderDynamicManagers(res.data.managers);
      }
    }).catch(function () {
      // Static directory remains fully usable if fetch fails
    });
  }

  if (formEl) {
    formEl.addEventListener('submit', function (e) {
      e.preventDefault();
      showBanner('', '');

      var fd = new FormData(formEl);
      var payload = {
        action: 'upsert',
        name: String(fd.get('name') || '').trim(),
        company: String(fd.get('company') || '').trim(),
        email: String(fd.get('email') || '').trim(),
        phone: String(fd.get('phone') || '').trim(),
        suburbs: String(fd.get('suburbs') || '').trim(),
        lotSummary: String(fd.get('lotSummary') || '').trim(),
        confirmationRef: String(fd.get('confirmationRef') || '').trim(),
        dashboardPath: String(fd.get('dashboardPath') || '').trim(),
        sendSetupEmail: Boolean(formEl.querySelector('#mgr-send-setup') && formEl.querySelector('#mgr-send-setup').checked)
      };

      if (!payload.name || !payload.company || !payload.email || !payload.confirmationRef) {
        showBanner('err', 'Please complete Manager full name, Company / agency, Confirmed email, and Written email confirmation reference.');
        return;
      }

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = 'Saving...';
      }

      apiAdmin('POST', payload).then(function (res) {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Save Manager & Grant Access';
        }
        if (!res.data || !res.data.ok) {
          showBanner('err', (res.data && res.data.error) || 'Could not save manager. Please check your entries.');
          return;
        }
        if (Array.isArray(res.data.managers)) {
          renderDynamicManagers(res.data.managers);
        }
        var mgr = res.data.manager || payload;
        var msg = (res.data.created ? 'Added ' : 'Updated ') + mgr.name + ' (' + mgr.email + ') with confirmed manager portal access.';
        if (payload.sendSetupEmail) {
          msg += res.data.emailSent
            ? ' A 30-minute set-password email was sent.'
            : ' Portal access is saved, but the setup email failed (' + (res.data.emailError || 'mail error') + ') — you can retry from their row below.';
        } else {
          msg += ' No setup email was sent (they can use /progress/reset.html or you can click Send setup email on their row when ready).';
        }
        showBanner('ok', msg);
        formEl.reset();
      }).catch(function () {
        if (submitBtn) {
          submitBtn.disabled = false;
          submitBtn.textContent = 'Save Manager & Grant Access';
        }
        showBanner('err', 'Network error while saving manager. Please try again.');
      });
    });
  }

  apply();
  hydrateDynamicManagers();
})();
