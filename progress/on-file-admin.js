/* Inner Turn — Admin controls on /progress/on-file.html:
   1) CoC / Public Liability Expiry Alerts (static + dynamic cleaners)
   2) Dynamic Cleaner Onboarding (/api/progress-auth/admin-cleaners)
   3) Dynamic Turn & Payout Assignment + Edit-in-Place + Payout CSV Export (/api/progress/admin-turns)
   4) Submitted Access, Change & New Turn Requests Queue (/api/progress/requests)
   5) Cleaner Availability Summary (/api/progress/availability)
   Strict CSP compliant (zero inline styles/handlers). */
(function () {
  "use strict";

  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function api(url, opts) {
    var init = opts || {};
    init.credentials = "same-origin";
    init.headers = Object.assign({ "Accept": "application/json" }, init.headers || {});
    return fetch(url, init).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { ok: res.ok, status: res.status, data: data };
      });
    });
  }

  function showBanner(el, kind, msg) {
    if (!el) return;
    el.classList.remove("is-hidden", "is-ok", "is-err", "is-info");
    if (!msg) {
      el.classList.add("is-hidden");
      el.textContent = "";
      return;
    }
    el.classList.add(kind === "ok" ? "is-ok" : kind === "err" ? "is-err" : "is-info");
    el.textContent = msg;
  }

  /* ==================== 0. CoC Expiry Alerts ==================== */
  function melbourneTodayIso() {
    try {
      var parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Australia/Melbourne",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).formatToParts(new Date());
      var get = function (t) {
        for (var i = 0; i < parts.length; i++) if (parts[i].type === t) return parts[i].value;
        return "";
      };
      return get("year") + "-" + get("month") + "-" + get("day");
    } catch (e) {
      return new Date().toISOString().slice(0, 10);
    }
  }

  function parseCocExpiryIso(raw) {
    var s = String(raw || "").trim();
    if (!s) return "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    var m = s.match(/(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+(\d{4})/i);
    if (m) {
      var months = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", sept: "09", oct: "10", nov: "11", dec: "12" };
      var key4 = m[2].toLowerCase().slice(0, 4);
      var key3 = m[2].toLowerCase().slice(0, 3);
      var mm = months[key4] || months[key3];
      if (mm) return m[3] + "-" + mm + "-" + (m[1].length === 1 ? "0" + m[1] : m[1]);
    }
    return "";
  }

  function computeCocAlert(expiryRaw) {
    var iso = parseCocExpiryIso(expiryRaw);
    if (!iso) return { iso: "", daysLeft: null, severity: "unknown" };
    var todayIso = melbourneTodayIso();
    var t0 = Date.parse(todayIso + "T00:00:00Z");
    var t1 = Date.parse(iso + "T00:00:00Z");
    if (isNaN(t0) || isNaN(t1)) return { iso: "", daysLeft: null, severity: "unknown" };
    var daysLeft = Math.round((t1 - t0) / 86400000);
    if (daysLeft < 0) return { iso: iso, daysLeft: daysLeft, severity: "lapsed" };
    if (daysLeft <= 60) return { iso: iso, daysLeft: daysLeft, severity: "expiring" };
    return { iso: iso, daysLeft: daysLeft, severity: "ok" };
  }

  function formatShortDate(iso) {
    if (!iso) return "";
    var parts = iso.split("-");
    if (parts.length !== 3) return iso;
    var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    var mIdx = parseInt(parts[1], 10) - 1;
    var day = parseInt(parts[2], 10);
    return day + " " + (months[mIdx] || parts[1]) + " " + parts[0];
  }

  function makeCocBadge(info) {
    var b = document.createElement("span");
    b.setAttribute("data-coc-inline-badge", "true");
    if (info.severity === "lapsed") {
      b.className = "coc-badge is-lapsed";
      b.textContent = "CoC Lapsed (" + Math.abs(info.daysLeft) + "d ago · " + formatShortDate(info.iso) + ")";
    } else {
      b.className = "coc-badge is-expiring";
      b.textContent = "CoC expires in " + info.daysLeft + "d (" + formatShortDate(info.iso) + ")";
    }
    return b;
  }

  var latestDynamicCleaners = [];

  function refreshCocAlerts() {
    var section = qs("[data-coc-alerts]");
    var listEl = qs("[data-coc-alert-list]");
    var countEl = qs("[data-coc-alert-count]");
    if (!section || !listEl) return;

    var alerts = [];

    // 1) Static cleaner rows in #directory
    qsa("tr[data-coc-expiry]").forEach(function (row) {
      qsa("[data-coc-inline-badge]", row).forEach(function (old) { old.remove(); });
      var exp = row.getAttribute("data-coc-expiry") || "";
      var label = row.getAttribute("data-cleaner-label") || "Cleaner";
      var info = computeCocAlert(exp);
      if (info.severity === "lapsed" || info.severity === "expiring") {
        alerts.push({ label: label, info: info, source: "On-file directory" });
        var statusCell = row.querySelector('td[data-label="Status"]') || row.querySelector("td");
        if (statusCell) {
          statusCell.appendChild(makeCocBadge(info));
        }
      }
    });

    // 2) Dynamic cleaners loaded from Blobs
    latestDynamicCleaners.forEach(function (c) {
      if (!c.cocExpiry) return;
      var info = computeCocAlert(c.cocExpiry);
      if (info.severity === "lapsed" || info.severity === "expiring") {
        alerts.push({
          label: c.name + (c.businessName ? " · " + c.businessName : ""),
          info: info,
          source: "Dynamic FILE"
        });
      }
    });

    alerts.sort(function (a, b) { return (a.info.daysLeft || 0) - (b.info.daysLeft || 0); });

    listEl.textContent = "";
    if (!alerts.length) {
      section.classList.add("is-hidden");
      return;
    }

    section.classList.remove("is-hidden");
    var lapsedCount = alerts.filter(function (a) { return a.info.severity === "lapsed"; }).length;
    if (countEl) {
      countEl.className = "pill " + (lapsedCount ? "coc-pill-danger" : "coc-pill-warn");
      countEl.textContent = alerts.length + (alerts.length === 1 ? " alert" : " alerts") +
        (lapsedCount ? (" · " + lapsedCount + " lapsed") : " · within 60 days");
    }

    alerts.forEach(function (item) {
      var li = document.createElement("li");
      li.className = "coc-alert-item";
      var nameSpan = document.createElement("strong");
      nameSpan.textContent = item.label;
      var badge = makeCocBadge(item.info);
      li.appendChild(nameSpan);
      li.appendChild(badge);
      listEl.appendChild(li);
    });
  }

  /* ==================== 1. Dynamic Cleaners on FILE ==================== */
  var cleanerForm = qs("[data-add-cleaner-form]");
  var cleanerBanner = qs("[data-cleaner-banner]");
  var cleanerListEl = qs("[data-dynamic-cleaners-list]");

  function renderCleaners(cleaners) {
    latestDynamicCleaners = Array.isArray(cleaners) ? cleaners : [];
    refreshCocAlerts();
    if (!cleanerListEl) return;
    cleanerListEl.textContent = "";
    if (!latestDynamicCleaners.length) {
      var empty = document.createElement("li");
      empty.className = "live-meta";
      empty.textContent = "No dynamically added cleaners yet. Static cleaners on file remain listed in the directory below.";
      cleanerListEl.appendChild(empty);
      return;
    }

    latestDynamicCleaners.forEach(function (c) {
      var li = document.createElement("li");
      li.className = "admin-list-card";

      var top = document.createElement("div");
      top.className = "admin-list-top";
      var title = document.createElement("strong");
      title.textContent = c.name + " — " + (c.businessName || c.company || "");
      var badges = document.createElement("div");
      badges.className = "live-row";

      var pill = document.createElement("span");
      pill.className = "pill";
      pill.textContent = "FILE · Agreement: " + (c.agreementStatus || "Pending");
      badges.appendChild(pill);

      if (c.cocExpiry) {
        var cocInfo = computeCocAlert(c.cocExpiry);
        if (cocInfo.severity === "lapsed" || cocInfo.severity === "expiring") {
          badges.appendChild(makeCocBadge(cocInfo));
        }
      }

      top.appendChild(title);
      top.appendChild(badges);
      li.appendChild(top);

      var meta = document.createElement("div");
      meta.className = "admin-list-meta";
      [
        "Email: " + c.email,
        c.phone ? ("Phone: " + c.phone) : "",
        c.abn ? ("ABN: " + c.abn) : "",
        c.suburbs ? ("Suburbs: " + c.suburbs) : "",
        c.cocInsurer ? ("CoC: " + c.cocInsurer + (c.cocExpiry ? " (exp " + c.cocExpiry + ")" : "")) : "",
        (c.rate1 || c.rate2 || c.rate3 || c.rate4)
          ? ("Locked pay: " + [c.rate1 && ("1b " + c.rate1), c.rate2 && ("2b " + c.rate2), c.rate3 && ("3b " + c.rate3), c.rate4 && ("4b " + c.rate4)].filter(Boolean).join(" · "))
          : "",
        "Home: " + (c.dashboardPath || "/progress/portal.html")
      ].filter(Boolean).forEach(function (txt) {
        var sp = document.createElement("span");
        sp.textContent = txt;
        meta.appendChild(sp);
      });
      li.appendChild(meta);

      var act = document.createElement("div");
      act.className = "admin-list-actions";

      var sendBtn = document.createElement("button");
      sendBtn.type = "button";
      sendBtn.className = "live-btn";
      sendBtn.textContent = c.setupEmailSentAt ? "Resend setup email" : "Send setup email";
      sendBtn.addEventListener("click", function () {
        if (!window.confirm("Send a 30-minute set-password email to " + c.email + "?")) return;
        sendBtn.disabled = true;
        api("/api/progress-auth/admin-cleaners", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "send-setup", email: c.email })
        }).then(function (res) {
          sendBtn.disabled = false;
          if (res.ok && res.data && res.data.ok) {
            showBanner(cleanerBanner, res.data.emailSent ? "ok" : "err",
              res.data.emailSent ? ("Setup email sent to " + c.email + ".") : ("Email could not be sent: " + (res.data.emailError || "error")));
            if (res.data.cleaners) renderCleaners(res.data.cleaners);
          } else {
            showBanner(cleanerBanner, "err", (res.data && res.data.error) || "Failed to send setup email.");
          }
        });
      });

      var revBtn = document.createElement("button");
      revBtn.type = "button";
      revBtn.className = "live-btn";
      revBtn.textContent = "Revoke access";
      revBtn.addEventListener("click", function () {
        if (!window.confirm("Revoke portal login access for " + c.name + " (" + c.email + ")?")) return;
        revBtn.disabled = true;
        api("/api/progress-auth/admin-cleaners", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: c.email })
        }).then(function (res) {
          if (res.ok && res.data && res.data.ok) {
            showBanner(cleanerBanner, "ok", "Revoked cleaner access for " + c.email + ".");
            renderCleaners(res.data.cleaners || []);
          } else {
            revBtn.disabled = false;
            showBanner(cleanerBanner, "err", (res.data && res.data.error) || "Could not revoke cleaner.");
          }
        });
      });

      act.appendChild(sendBtn);
      act.appendChild(revBtn);
      li.appendChild(act);
      cleanerListEl.appendChild(li);
    });
  }

  function loadCleaners() {
    api("/api/progress-auth/admin-cleaners", { method: "GET" }).then(function (res) {
      if (res.ok && res.data && res.data.ok) renderCleaners(res.data.cleaners || []);
    });
  }

  if (cleanerForm) {
    cleanerForm.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var fd = new FormData(cleanerForm);
      var payload = {
        action: "upsert",
        name: String(fd.get("name") || "").trim(),
        businessName: String(fd.get("businessName") || "").trim(),
        abn: String(fd.get("abn") || "").trim(),
        email: String(fd.get("email") || "").trim(),
        phone: String(fd.get("phone") || "").trim(),
        suburbs: String(fd.get("suburbs") || "").trim(),
        cocInsurer: String(fd.get("cocInsurer") || "").trim(),
        cocExpiry: String(fd.get("cocExpiry") || "").trim(),
        agreementStatus: String(fd.get("agreementStatus") || "Pending"),
        rate1: String(fd.get("rate1") || "").trim(),
        rate2: String(fd.get("rate2") || "").trim(),
        rate3: String(fd.get("rate3") || "").trim(),
        rate4: String(fd.get("rate4") || "").trim(),
        dashboardPath: String(fd.get("dashboardPath") || "").trim(),
        sendSetupEmail: Boolean(qs("#cl-send-setup") && qs("#cl-send-setup").checked)
      };

      showBanner(cleanerBanner, "info", "Saving cleaner on FILE...");
      api("/api/progress-auth/admin-cleaners", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }).then(function (res) {
        if (!res.ok || !res.data || !res.data.ok) {
          showBanner(cleanerBanner, "err", (res.data && res.data.error) || "Could not save cleaner.");
          return;
        }
        var msg = "Saved " + res.data.cleaner.name + " (" + res.data.cleaner.email + ") with isolated cleaner portal access.";
        if (payload.sendSetupEmail) {
          msg += res.data.emailSent ? " Setup email sent." : (" Setup email failed: " + (res.data.emailError || "error"));
        }
        showBanner(cleanerBanner, "ok", msg);
        cleanerForm.reset();
        renderCleaners(res.data.cleaners || []);
      });
    });
    loadCleaners();
  }

  /* ==================== 2. Dynamic Turns, Edit-in-Place & Payout CSV Export ==================== */
  var turnForm = qs("[data-add-turn-form]");
  var turnBanner = qs("[data-turn-banner]");
  var turnsListEl = qs("[data-admin-turns-list]");
  var exportCsvBtn = qs("[data-export-payouts-csv]");
  var latestAdminTurns = [];

  function csvCell(raw) {
    var s = raw === null || raw === undefined ? "" : String(raw);
    s = s.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    if (/^[=+\-@\t]/.test(s)) s = "'" + s;
    if (/[,"\n]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function exportTurnsCsv(turns) {
    var header = [
      "Turn ID", "Date", "Property", "Cleaner", "Cleaner Email",
      "Status", "Acceptance", "Agreed Cleaner Pay (AUD)",
      "Payout Status", "Payout Reference", "Manager", "Published Client Rate (AUD)"
    ];
    var rows = [header.map(csvCell).join(",")];
    (turns || []).forEach(function (t) {
      var payVal = t.cleanerPay != null ? String(t.cleanerPay) : (t.cleanerPayLabel || "");
      var rateVal = t.clientRate != null ? String(t.clientRate) : (t.clientRateLabel || "");
      var mgrVal = [t.managerName, t.managerCompany ? "(" + t.managerCompany + ")" : "", t.managerEmail].filter(Boolean).join(" ");
      var clVal = [t.cleanerName, t.cleanerCompany ? "(" + t.cleanerCompany + ")" : ""].filter(Boolean).join(" ") || "Unassigned";
      rows.push([
        t.id || "",
        t.dateIso || t.date || "",
        t.property || "",
        clVal,
        t.cleanerEmail || "",
        t.status || "Scheduled",
        t.acceptanceStatus || "Accepted",
        payVal,
        t.payoutStatus || "Pending",
        t.payoutRef || "",
        mgrVal,
        rateVal
      ].map(csvCell).join(","));
    });
    var csv = rows.join("\r\n") + "\r\n";
    var blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "inner-turn-payouts-" + melbourneTodayIso() + ".csv";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  if (exportCsvBtn) {
    exportCsvBtn.addEventListener("click", function () {
      if (!latestAdminTurns.length) {
        showBanner(turnBanner, "err", "No turns loaded to export yet.");
        return;
      }
      exportTurnsCsv(latestAdminTurns);
      showBanner(turnBanner, "ok", "Downloaded inner-turn-payouts-" + melbourneTodayIso() + ".csv (" + latestAdminTurns.length + " turns).");
    });
  }

  function buildEditTurnForm(t, onCancel) {
    var form = document.createElement("form");
    form.className = "admin-edit-panel";
    form.noValidate = true;

    var grid = document.createElement("div");
    grid.className = "admin-edit-grid";

    function field(labelTxt, name, type, value, opts) {
      var wrap = document.createElement("label");
      wrap.className = "req-field" + (opts && opts.full ? " req-field-full" : "");
      wrap.textContent = labelTxt;
      var el;
      if (type === "select") {
        el = document.createElement("select");
        (opts.choices || []).forEach(function (ch) {
          var o = document.createElement("option");
          o.value = ch;
          o.textContent = ch;
          if (String(value || "") === String(ch)) o.selected = true;
          el.appendChild(o);
        });
      } else {
        el = document.createElement("input");
        el.type = type;
        el.value = value != null ? String(value) : "";
        if (opts && opts.placeholder) el.placeholder = opts.placeholder;
        if (opts && opts.maxLength) el.maxLength = opts.maxLength;
      }
      el.name = name;
      wrap.appendChild(el);
      return wrap;
    }

    grid.appendChild(field("Property address", "property", "text", t.property, { maxLength: 200 }));
    grid.appendChild(field("Suburb", "suburb", "text", t.suburb, { maxLength: 100 }));
    grid.appendChild(field("Display date", "date", "text", t.date, { maxLength: 60 }));
    grid.appendChild(field("ISO date (YYYY-MM-DD)", "dateIso", "date", t.dateIso));
    grid.appendChild(field("Window", "window", "text", t.window, { maxLength: 120 }));
    grid.appendChild(field("Bed count", "beds", "select", String(t.beds || 2), { choices: ["1", "2", "3", "4"] }));
    grid.appendChild(field("Manager email", "managerEmail", "email", t.managerEmail, { maxLength: 200 }));
    grid.appendChild(field("Cleaner email", "cleanerEmail", "email", t.cleanerEmail, { maxLength: 200 }));
    grid.appendChild(field("Published client rate (AUD)", "clientRate", "number", t.clientRate != null ? t.clientRate : ""));
    grid.appendChild(field("Agreed cleaner pay (AUD)", "cleanerPay", "number", t.cleanerPay != null ? t.cleanerPay : ""));
    grid.appendChild(field("Cleaner pay label (optional)", "cleanerPayLabel", "text", t.cleanerPayLabel, { maxLength: 100 }));
    grid.appendChild(field("Acceptance status", "acceptanceStatus", "select", t.acceptanceStatus || "Accepted", { choices: ["Offered", "Accepted", "Declined"] }));
    grid.appendChild(field("Access notes", "accessNotes", "text", t.accessNotes, { maxLength: 300, full: true }));
    grid.appendChild(field("Linen notes", "linenNotes", "text", t.linenNotes, { maxLength: 300, full: true }));

    form.appendChild(grid);

    var actions = document.createElement("div");
    actions.className = "admin-list-actions";
    var saveBtn = document.createElement("button");
    saveBtn.type = "submit";
    saveBtn.className = "live-btn is-active";
    saveBtn.textContent = "Save Changes";
    var cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "live-btn";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", onCancel);
    actions.appendChild(saveBtn);
    actions.appendChild(cancelBtn);
    form.appendChild(actions);

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var fd = new FormData(form);
      var payload = {
        id: t.id,
        property: String(fd.get("property") || "").trim(),
        suburb: String(fd.get("suburb") || "").trim(),
        date: String(fd.get("date") || "").trim(),
        dateIso: String(fd.get("dateIso") || "").trim(),
        window: String(fd.get("window") || "").trim(),
        beds: Number(fd.get("beds") || t.beds || 2),
        managerEmail: String(fd.get("managerEmail") || "").trim(),
        cleanerEmail: String(fd.get("cleanerEmail") || "").trim(),
        clientRate: String(fd.get("clientRate") || "").trim(),
        cleanerPay: String(fd.get("cleanerPay") || "").trim(),
        cleanerPayLabel: String(fd.get("cleanerPayLabel") || "").trim(),
        acceptanceStatus: String(fd.get("acceptanceStatus") || "Accepted"),
        accessNotes: String(fd.get("accessNotes") || "").trim(),
        linenNotes: String(fd.get("linenNotes") || "").trim()
      };
      saveBtn.disabled = true;
      api("/api/progress/admin-turns", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }).then(function (res) {
        saveBtn.disabled = false;
        if (res.ok && res.data && res.data.ok) {
          showBanner(turnBanner, "ok", "Updated turn " + payload.property + " in place.");
          renderAdminTurns(res.data.turns || []);
        } else {
          showBanner(turnBanner, "err", (res.data && res.data.error) || "Could not update turn.");
        }
      });
    });

    return form;
  }

  function renderAdminTurns(turns) {
    latestAdminTurns = Array.isArray(turns) ? turns : [];
    if (!turnsListEl) return;
    turnsListEl.textContent = "";
    if (!latestAdminTurns.length) {
      var empty = document.createElement("li");
      empty.className = "live-meta";
      empty.textContent = "No turns found.";
      turnsListEl.appendChild(empty);
      return;
    }

    latestAdminTurns.forEach(function (t) {
      var li = document.createElement("li");
      li.className = "admin-list-card";

      var top = document.createElement("div");
      top.className = "admin-list-top";
      var title = document.createElement("strong");
      title.textContent = t.property + " · " + (t.date || "") + " (" + (t.beds || 2) + " bed)";
      var badges = document.createElement("div");
      badges.className = "live-row";

      var srcPill = document.createElement("span");
      srcPill.className = "pill";
      srcPill.textContent = t.source === "dash-app" ? ("Bridged /app #" + (t.legacyCode || "")) : t.source === "dynamic" ? "Dynamic" : "Seeded KTTC";
      badges.appendChild(srcPill);

      var accPill = document.createElement("span");
      accPill.className = "acc-pill" +
        (t.acceptanceStatus === "Accepted" ? " is-accepted" : t.acceptanceStatus === "Declined" ? " is-declined" : " is-offered");
      accPill.textContent = "Offer: " + (t.acceptanceStatus || "Accepted");
      badges.appendChild(accPill);

      var stPill = document.createElement("span");
      stPill.className = "live-status-pill" +
        (t.status === "Started" ? " is-started" : t.status === "Complete" ? " is-complete" : "");
      stPill.textContent = t.status || "Scheduled";
      badges.appendChild(stPill);

      var payPill = document.createElement("span");
      payPill.className = "payout-pill" +
        (t.payoutStatus === "Paid" ? " is-paid" : t.payoutStatus === "Scheduled" ? " is-scheduled" : "");
      payPill.textContent = "Payout: " + (t.payoutStatus || "Pending");
      badges.appendChild(payPill);

      top.appendChild(title);
      top.appendChild(badges);
      li.appendChild(top);

      var meta = document.createElement("div");
      meta.className = "admin-list-meta";
      [
        "Manager: " + (t.managerEmail || "—"),
        "Cleaner: " + (t.cleanerEmail || "Unassigned"),
        "Window: " + (t.window || "Any time"),
        "Client card: " + (t.clientRateLabel || "—"),
        "Cleaner pay: " + (t.cleanerPayLabel || "—"),
        "Photos: " + Number(t.photoCount || 0),
        t.acceptanceNote ? ("Cleaner note: " + t.acceptanceNote) : ""
      ].filter(Boolean).forEach(function (txt) {
        var sp = document.createElement("span");
        sp.textContent = txt;
        meta.appendChild(sp);
      });
      li.appendChild(meta);

      var act = document.createElement("div");
      act.className = "admin-list-actions";

      var paySel = document.createElement("select");
      paySel.className = "admin-inline-select";
      paySel.setAttribute("aria-label", "Payout status for " + t.property);
      ["Pending", "Scheduled", "Paid"].forEach(function (ps) {
        var opt = document.createElement("option");
        opt.value = ps;
        opt.textContent = "Payout: " + ps;
        if ((t.payoutStatus || "Pending") === ps) opt.selected = true;
        paySel.appendChild(opt);
      });

      var refInput = document.createElement("input");
      refInput.type = "text";
      refInput.className = "admin-inline-input";
      refInput.maxLength = 120;
      refInput.placeholder = "Payout ref / date (optional)";
      refInput.value = t.payoutRef || "";

      var savePayBtn = document.createElement("button");
      savePayBtn.type = "button";
      savePayBtn.className = "live-btn is-active";
      savePayBtn.textContent = "Update Payout";
      savePayBtn.addEventListener("click", function () {
        savePayBtn.disabled = true;
        api("/api/progress/admin-turns", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: t.id, payoutStatus: paySel.value, payoutRef: refInput.value.trim() })
        }).then(function (res) {
          savePayBtn.disabled = false;
          if (res.ok && res.data && res.data.ok) {
            showBanner(turnBanner, "ok", "Updated payout for " + t.property + " to " + paySel.value + ".");
            renderAdminTurns(res.data.turns || []);
          } else {
            showBanner(turnBanner, "err", (res.data && res.data.error) || "Could not update payout.");
          }
        });
      });

      var editSlot = document.createElement("div");
      var editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "live-btn";
      editBtn.textContent = "Edit";
      editBtn.addEventListener("click", function () {
        if (editSlot.firstChild) {
          editSlot.textContent = "";
          editBtn.textContent = "Edit";
          return;
        }
        editBtn.textContent = "Close Edit";
        editSlot.appendChild(buildEditTurnForm(t, function () {
          editSlot.textContent = "";
          editBtn.textContent = "Edit";
        }));
      });

      act.appendChild(paySel);
      act.appendChild(refInput);
      act.appendChild(savePayBtn);
      act.appendChild(editBtn);

      if (t.source === "dynamic") {
        var delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "live-btn";
        delBtn.textContent = "Delete Turn";
        delBtn.addEventListener("click", function () {
          if (!window.confirm("Delete dynamically created turn for " + t.property + "?")) return;
          delBtn.disabled = true;
          api("/api/progress/admin-turns", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: t.id })
          }).then(function (res) {
            if (res.ok && res.data && res.data.ok) {
              showBanner(turnBanner, "ok", "Deleted dynamic turn " + t.property + ".");
              renderAdminTurns(res.data.turns || []);
            } else {
              delBtn.disabled = false;
              showBanner(turnBanner, "err", (res.data && res.data.error) || "Could not delete turn.");
            }
          });
        });
        act.appendChild(delBtn);
      }

      li.appendChild(act);
      li.appendChild(editSlot);
      turnsListEl.appendChild(li);
    });
  }

  function loadAdminTurns() {
    api("/api/progress/admin-turns", { method: "GET" }).then(function (res) {
      if (res.ok && res.data && res.data.ok) renderAdminTurns(res.data.turns || []);
    });
  }

  if (turnForm) {
    turnForm.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var fd = new FormData(turnForm);
      var dateIso = String(fd.get("dateIso") || "").trim();
      var payload = {
        managerEmail: String(fd.get("managerEmail") || "").trim(),
        managerName: String(fd.get("managerName") || "").trim(),
        managerCompany: String(fd.get("managerCompany") || "").trim(),
        cleanerEmail: String(fd.get("cleanerEmail") || "").trim(),
        cleanerName: String(fd.get("cleanerName") || "").trim(),
        cleanerCompany: String(fd.get("cleanerCompany") || "").trim(),
        property: String(fd.get("property") || "").trim(),
        suburb: String(fd.get("suburb") || "").trim(),
        beds: Number(fd.get("beds") || 2),
        dateIso: dateIso,
        date: String(fd.get("date") || "").trim() || dateIso,
        window: String(fd.get("window") || "").trim() || "Any time",
        clientRate: String(fd.get("clientRate") || "").trim(),
        cleanerPay: String(fd.get("cleanerPay") || "").trim(),
        cleanerPayLabel: String(fd.get("cleanerPayLabel") || "").trim(),
        accessNotes: String(fd.get("accessNotes") || "").trim(),
        linenNotes: String(fd.get("linenNotes") || "").trim()
      };

      showBanner(turnBanner, "info", "Assigning turn...");
      api("/api/progress/admin-turns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }).then(function (res) {
        if (!res.ok || !res.data || !res.data.ok) {
          showBanner(turnBanner, "err", (res.data && res.data.error) || "Could not create turn.");
          return;
        }
        showBanner(turnBanner, "ok", "Assigned turn for " + payload.property + ". Visible immediately on /progress/view.html and /progress/portal.html.");
        turnForm.reset();
        renderAdminTurns(res.data.turns || []);
      });
    });
    loadAdminTurns();
  }

  /* ==================== 3. Submitted Access, Change & New Turn Requests ==================== */
  var reqListEl = qs("[data-admin-requests-list]");
  var reqBanner = qs("[data-requests-banner]");

  function renderAdminRequests(requests) {
    if (!reqListEl) return;
    reqListEl.textContent = "";
    if (!requests || !requests.length) {
      var empty = document.createElement("li");
      empty.className = "live-meta";
      empty.textContent = "No manager access, change, or new-turn requests submitted yet.";
      reqListEl.appendChild(empty);
      return;
    }

    requests.forEach(function (r) {
      var li = document.createElement("li");
      li.className = "admin-list-card";

      var top = document.createElement("div");
      top.className = "admin-list-top";
      var title = document.createElement("strong");
      title.textContent = (r.requestType || "Request") + " · " + (r.property || "Portfolio");
      var badge = document.createElement("span");
      badge.className = "req-badge" +
        (r.status === "Acknowledged" ? " is-acknowledged" : r.status === "Resolved" ? " is-resolved" : "");
      badge.textContent = r.status || "Logged";
      top.appendChild(title);
      top.appendChild(badge);
      li.appendChild(top);

      var bodyParts = [
        r.preferredDate ? ("Preferred date: " + r.preferredDate) : "",
        r.beds ? ("Beds: " + r.beds + (r.sameDay ? " (Same-day)" : "")) : "",
        r.windowChange ? ("Window: " + r.windowChange) : "",
        r.accessNotes,
        r.details
      ].filter(Boolean);

      if (bodyParts.length) {
        var body = document.createElement("div");
        body.textContent = bodyParts.join(" · ");
        li.appendChild(body);
      }

      if (r.icalUrl && /^(https?|webcal):\/\//i.test(r.icalUrl)) {
        var icalWrap = document.createElement("div");
        icalWrap.className = "live-meta";
        var lbl = document.createElement("span");
        lbl.textContent = "Calendar / iCal URL (desk drafting): ";
        var link = document.createElement("a");
        link.href = r.icalUrl;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = r.icalUrl;
        icalWrap.appendChild(lbl);
        icalWrap.appendChild(link);
        li.appendChild(icalWrap);
      }

      var meta = document.createElement("div");
      meta.className = "admin-list-meta";
      [
        "From: " + (r.submittedByName || r.submittedByEmail) + " (" + r.submittedByEmail + ")",
        "Logged: " + (r.createdAtAedt || r.createdAt || ""),
        r.adminNote ? ("Desk note: " + r.adminNote) : ""
      ].filter(Boolean).forEach(function (txt) {
        var sp = document.createElement("span");
        sp.textContent = txt;
        meta.appendChild(sp);
      });
      li.appendChild(meta);

      var act = document.createElement("div");
      act.className = "admin-list-actions";

      var stSel = document.createElement("select");
      stSel.className = "admin-inline-select";
      ["Logged", "Acknowledged", "Resolved"].forEach(function (st) {
        var opt = document.createElement("option");
        opt.value = st;
        opt.textContent = st;
        if ((r.status || "Logged") === st) opt.selected = true;
        stSel.appendChild(opt);
      });

      var noteIn = document.createElement("input");
      noteIn.type = "text";
      noteIn.className = "admin-inline-input";
      noteIn.maxLength = 300;
      noteIn.placeholder = "Desk note (visible to submitter)";
      noteIn.value = r.adminNote || "";

      var saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "live-btn is-active";
      saveBtn.textContent = "Update Request";
      saveBtn.addEventListener("click", function () {
        saveBtn.disabled = true;
        api("/api/progress/requests", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: r.id, status: stSel.value, adminNote: noteIn.value.trim() })
        }).then(function (res) {
          saveBtn.disabled = false;
          if (res.ok && res.data && res.data.ok) {
            showBanner(reqBanner, "ok", "Updated request status to " + stSel.value + ".");
            loadAdminRequests();
          } else {
            showBanner(reqBanner, "err", (res.data && res.data.error) || "Could not update request.");
          }
        });
      });

      act.appendChild(stSel);
      act.appendChild(noteIn);
      act.appendChild(saveBtn);
      li.appendChild(act);
      reqListEl.appendChild(li);
    });
  }

  function loadAdminRequests() {
    api("/api/progress/requests", { method: "GET" }).then(function (res) {
      if (res.ok && res.data && res.data.ok) renderAdminRequests(res.data.requests || []);
    });
  }

  if (reqListEl) loadAdminRequests();

  /* ==================== 4. Cleaner Availability Summary ==================== */
  var availListEl = qs("[data-admin-availability-list]");

  function renderAdminAvailability(records) {
    if (!availListEl) return;
    availListEl.textContent = "";
    if (!records || !records.length) {
      var empty = document.createElement("li");
      empty.className = "live-meta";
      empty.textContent = "No cleaners have saved availability in /progress/portal.html yet.";
      availListEl.appendChild(empty);
      return;
    }

    records.forEach(function (av) {
      var li = document.createElement("li");
      li.className = "admin-list-card";

      var top = document.createElement("div");
      top.className = "admin-list-top";
      var title = document.createElement("strong");
      title.textContent = (av.name || av.email) + (av.company ? " · " + av.company : "");
      var ts = document.createElement("span");
      ts.className = "live-meta";
      ts.textContent = av.updatedAtAedt ? ("Updated " + av.updatedAtAedt) : "";
      top.appendChild(title);
      top.appendChild(ts);
      li.appendChild(top);

      var meta = document.createElement("div");
      meta.className = "admin-list-meta";
      [
        "Days: " + (av.days && av.days.length ? av.days.join(", ") : "Not specified"),
        av.suburbs ? ("Suburbs: " + av.suburbs) : "",
        av.window ? ("Window: " + av.window) : "",
        av.notes ? ("Notes: " + av.notes) : "",
        "Email: " + av.email
      ].filter(Boolean).forEach(function (txt) {
        var sp = document.createElement("span");
        sp.textContent = txt;
        meta.appendChild(sp);
      });
      li.appendChild(meta);
      availListEl.appendChild(li);
    });
  }

  function loadAdminAvailability() {
    if (!availListEl) return;
    api("/api/progress/availability", { method: "GET" }).then(function (res) {
      if (res.ok && res.data && res.data.ok) renderAdminAvailability(res.data.availability || []);
    });
  }

  loadAdminAvailability();
  refreshCocAlerts();

  /* ==================== Built-in manager & cleaner disable / restore ==================== */
  var builtinListEl = qs("[data-builtin-access-list]");
  var builtinBanner = qs("[data-builtin-banner]");
  var BUILTIN_ACCOUNTS = [
    { email: "ryan@whelan.tc", name: "Ryan Whelan", role: "manager", endpoint: "/api/progress-auth/admin-managers" },
    { email: "info@ecoquickclean.com.au", name: "Ricky · Eco Quick Clean", role: "cleaner", endpoint: "/api/progress-auth/admin-cleaners" },
    { email: "hello@sparklingcleaningservices.com.au", name: "Corey Le & Anna · Sparkling Cleaning", role: "cleaner", endpoint: "/api/progress-auth/admin-cleaners" },
    { email: "dean@kleenprofessionalservices.com", name: "Dean Whitten · Kleen Professional", role: "cleaner", endpoint: "/api/progress-auth/admin-cleaners" },
    { email: "paidaustralia@prestinecleaningservices.com.au", name: "Saye Brooks · Prestine Cleaning", role: "cleaner", endpoint: "/api/progress-auth/admin-cleaners" },
    { email: "admin@ontimebeyondclean.com.au", name: "John Kalu · OnTime Beyond Clean", role: "cleaner", endpoint: "/api/progress-auth/admin-cleaners" },
    { email: "dreamcleanwarrnambool@outlook.com", name: "Jordan Collins · Dream Clean", role: "cleaner", endpoint: "/api/progress-auth/admin-cleaners" }
  ];

  function renderBuiltinAccess(disabledEmails) {
    if (!builtinListEl) return;
    var disabled = {};
    (disabledEmails || []).forEach(function (em) { disabled[String(em || "").toLowerCase()] = true; });
    builtinListEl.textContent = "";
    BUILTIN_ACCOUNTS.forEach(function (acct) {
      var li = document.createElement("li");
      li.className = "admin-list-card";
      var top = document.createElement("div");
      top.className = "admin-list-top";
      var title = document.createElement("strong");
      title.textContent = acct.name;
      var badge = document.createElement("span");
      badge.className = "pill " + (disabled[acct.email] ? "wait" : "ok");
      badge.textContent = disabled[acct.email] ? "Disabled" : "On file";
      top.appendChild(title);
      top.appendChild(badge);
      li.appendChild(top);

      var meta = document.createElement("div");
      meta.className = "admin-list-meta";
      var emailSpan = document.createElement("span");
      emailSpan.textContent = acct.email + " · " + acct.role;
      meta.appendChild(emailSpan);
      li.appendChild(meta);

      var act = document.createElement("div");
      act.className = "admin-list-actions";
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "live-btn";
      btn.textContent = disabled[acct.email] ? "Re-enable access" : "Disable access";
      btn.addEventListener("click", function () {
        var enable = !!disabled[acct.email];
        var prompt = enable
          ? ("Re-enable portal access for " + acct.email + "?")
          : ("Disable portal access for " + acct.email + "? Existing sessions will stop working.");
        if (!window.confirm(prompt)) return;
        btn.disabled = true;
        var req = enable
          ? api(acct.endpoint, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ action: "enable", email: acct.email })
            })
          : api(acct.endpoint, {
              method: "DELETE",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ email: acct.email })
            });
        req.then(function (res) {
          btn.disabled = false;
          if (res.ok && res.data && res.data.ok) {
            showBanner(builtinBanner, "ok", enable ? ("Re-enabled " + acct.email + ".") : ("Disabled " + acct.email + "."));
            loadBuiltinAccess();
          } else {
            showBanner(builtinBanner, "err", (res.data && res.data.error) || "Could not update built-in access.");
          }
        });
      });
      act.appendChild(btn);
      li.appendChild(act);
      builtinListEl.appendChild(li);
    });
  }

  function loadBuiltinAccess() {
    if (!builtinListEl) return;
    Promise.all([
      api("/api/progress-auth/admin-managers", { method: "GET" }),
      api("/api/progress-auth/admin-cleaners", { method: "GET" })
    ]).then(function (pair) {
      var disabled = [];
      pair.forEach(function (res) {
        if (res.ok && res.data && Array.isArray(res.data.disabled)) {
          disabled = disabled.concat(res.data.disabled);
        }
      });
      renderBuiltinAccess(disabled);
    });
  }

  loadBuiltinAccess();

  /* ==================== Security Activity audit log ==================== */
  var securityCard = qs("[data-security-activity]");
  var securityList = qs("[data-security-list]");
  var securityStatus = qs("[data-security-status]");
  var securityBanner = qs("[data-security-banner]");
  var securityRefresh = qs("[data-security-refresh]");

  function renderSecurityActivity(events) {
    if (!securityList) return;
    securityList.textContent = "";
    if (!events.length) {
      var empty = document.createElement("p");
      empty.className = "security-activity-empty";
      empty.textContent = "No security events recorded yet.";
      securityList.appendChild(empty);
      return;
    }
    events.forEach(function (ev) {
      var li = document.createElement("li");
      li.className = "security-activity-item";

      var top = document.createElement("div");
      top.className = "security-activity-item-top";
      var type = document.createElement("span");
      type.textContent = (ev.event || "event") + (ev.result ? " · " + ev.result : "");
      var when = document.createElement("span");
      when.textContent = ev.atAedt || ev.at || "";
      top.appendChild(type);
      top.appendChild(when);
      li.appendChild(top);

      var meta = document.createElement("div");
      meta.className = "security-activity-item-meta";
      [
        ev.actor || ev.email ? ("Actor: " + (ev.actor || ev.email)) : "",
        ev.role ? ("Role: " + ev.role) : "",
        ev.target ? ("Target: " + ev.target) : "",
        ev.summary || ev.detail || ""
      ].filter(Boolean).forEach(function (txt) {
        var sp = document.createElement("span");
        sp.textContent = txt;
        meta.appendChild(sp);
      });
      li.appendChild(meta);
      securityList.appendChild(li);
    });
  }

  function loadSecurityActivity() {
    if (!securityList) return;
    if (securityStatus) securityStatus.textContent = "Loading recent events...";
    api("/api/progress-auth/audit?limit=80", { method: "GET" }).then(function (res) {
      if (res.ok && res.data && res.data.ok) {
        renderSecurityActivity(res.data.events || []);
        if (securityStatus) {
          securityStatus.textContent = (res.data.count || 0) + " recent event" + ((res.data.count || 0) === 1 ? "" : "s");
        }
        showBanner(securityBanner, "", "");
      } else {
        if (securityStatus) securityStatus.textContent = "Could not load security activity.";
        showBanner(securityBanner, "err", (res.data && res.data.error) || "Admin access is required to view security activity.");
      }
    }).catch(function () {
      if (securityStatus) securityStatus.textContent = "Could not load security activity.";
      showBanner(securityBanner, "err", "Network error loading security activity.");
    });
  }

  if (securityRefresh) {
    securityRefresh.addEventListener("click", function () {
      loadSecurityActivity();
    });
  }
  if (securityCard) {
    securityCard.addEventListener("toggle", function () {
      if (securityCard.open) loadSecurityActivity();
    });
  }

  var refForm = qs("[data-ref-photo-form]");
  var refBanner = qs("[data-ref-banner]");
  var refPreview = qs("[data-ref-preview]");
  var refDelete = qs("[data-ref-delete]");

  function readFileAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error("Could not read photo.")); };
      reader.onload = function () { resolve(String(reader.result || "")); };
      reader.readAsDataURL(file);
    });
  }

  function renderRefPreview(zones) {
    if (!refPreview) return;
    refPreview.textContent = "";
    ["kitchen", "bathroom", "bedrooms", "living", "final"].forEach(function (zone) {
      var col = document.createElement("div");
      col.className = "zone-compare-col";
      var lbl = document.createElement("span");
      lbl.className = "lbl";
      lbl.textContent = zone;
      col.appendChild(lbl);
      var row = zones && zones[zone];
      if (row && row.url) {
        var img = document.createElement("img");
        img.className = "photo-thumb-img";
        img.src = row.url;
        img.alt = "Reference photo for " + zone;
        col.appendChild(img);
      } else {
        var empty = document.createElement("div");
        empty.className = "zone-empty";
        empty.textContent = "No reference photo on file for this zone yet.";
        col.appendChild(empty);
      }
      refPreview.appendChild(col);
    });
  }

  function loadRefPreview() {
    if (!refForm) return;
    var property = (qs("#ref-property", refForm) || {}).value || "";
    if (!property.trim()) return;
    api("/api/progress/ref-photos?property=" + encodeURIComponent(property.trim()), { method: "GET" })
      .then(function (res) {
        if (res.ok && res.data && res.data.ok) renderRefPreview(res.data.zones || {});
      });
  }

  if (refForm) {
    refForm.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var property = (qs("#ref-property", refForm).value || "").trim();
      var zone = qs("#ref-zone", refForm).value;
      var caption = (qs("#ref-caption", refForm).value || "").trim();
      var file = qs("#ref-file", refForm).files && qs("#ref-file", refForm).files[0];
      if (!property || !file) {
        showBanner(refBanner, "err", "Enter the property address and choose a reference photo.");
        return;
      }
      showBanner(refBanner, "info", "Saving reference photo...");
      readFileAsDataUrl(file).then(function (dataUrl) {
        return api("/api/progress/ref-photos", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            property: property,
            zone: zone,
            caption: caption,
            contentType: file.type || "image/jpeg",
            dataBase64: dataUrl
          })
        });
      }).then(function (res) {
        if (!res.ok || !res.data || !res.data.ok) {
          showBanner(refBanner, "err", (res.data && res.data.error) || "Could not save reference photo.");
          return;
        }
        showBanner(refBanner, "ok", "Reference photo saved for " + property + ".");
        renderRefPreview(res.data.zones || {});
      }).catch(function () {
        showBanner(refBanner, "err", "Network error saving reference photo.");
      });
    });
    qs("#ref-property", refForm).addEventListener("change", loadRefPreview);
  }

  if (refDelete) {
    refDelete.addEventListener("click", function () {
      var property = (qs("#ref-property", refForm).value || "").trim();
      var zone = qs("#ref-zone", refForm).value;
      if (!property) {
        showBanner(refBanner, "err", "Enter the property address first.");
        return;
      }
      api("/api/progress/ref-photos?property=" + encodeURIComponent(property) + "&zone=" + encodeURIComponent(zone), {
        method: "DELETE"
      }).then(function (res) {
        if (!res.ok || !res.data || !res.data.ok) {
          showBanner(refBanner, "err", (res.data && res.data.error) || "Could not remove reference photo.");
          return;
        }
        showBanner(refBanner, "ok", "Reference photo removed.");
        renderRefPreview(res.data.zones || {});
      });
    });
  }
})();
