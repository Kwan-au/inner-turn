/* Inner Turn — Admin controls on /progress/on-file.html:
   1) Dynamic Cleaner Onboarding (/api/progress-auth/admin-cleaners)
   2) Dynamic Turn & Payout Assignment (/api/progress/admin-turns)
   3) Submitted Access & Change Requests Queue (/api/progress/requests)
   Strict CSP compliant (zero inline styles/handlers). */
(function () {
  "use strict";

  function qs(sel, root) { return (root || document).querySelector(sel); }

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

  /* ==================== 1. Dynamic Cleaners on FILE ==================== */
  var cleanerForm = qs("[data-add-cleaner-form]");
  var cleanerBanner = qs("[data-cleaner-banner]");
  var cleanerListEl = qs("[data-dynamic-cleaners-list]");

  function renderCleaners(cleaners) {
    if (!cleanerListEl) return;
    cleanerListEl.textContent = "";
    if (!cleaners || !cleaners.length) {
      var empty = document.createElement("li");
      empty.className = "live-meta";
      empty.textContent = "No dynamically added cleaners yet. Static cleaners on file remain listed in the directory below.";
      cleanerListEl.appendChild(empty);
      return;
    }

    cleaners.forEach(function (c) {
      var li = document.createElement("li");
      li.className = "admin-list-card";

      var top = document.createElement("div");
      top.className = "admin-list-top";
      var title = document.createElement("strong");
      title.textContent = c.name + " — " + (c.businessName || c.company || "");
      var pill = document.createElement("span");
      pill.className = "pill";
      pill.textContent = "FILE · Agreement: " + (c.agreementStatus || "Pending");
      top.appendChild(title);
      top.appendChild(pill);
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

  /* ==================== 2. Dynamic Turns & Cleaner Payouts ==================== */
  var turnForm = qs("[data-add-turn-form]");
  var turnBanner = qs("[data-turn-banner]");
  var turnsListEl = qs("[data-admin-turns-list]");

  function renderAdminTurns(turns) {
    if (!turnsListEl) return;
    turnsListEl.textContent = "";
    if (!turns || !turns.length) {
      var empty = document.createElement("li");
      empty.className = "live-meta";
      empty.textContent = "No turns found.";
      turnsListEl.appendChild(empty);
      return;
    }

    turns.forEach(function (t) {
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
        "Photos: " + Number(t.photoCount || 0)
      ].forEach(function (txt) {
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

      act.appendChild(paySel);
      act.appendChild(refInput);
      act.appendChild(savePayBtn);

      if (t.source === "dynamic") {
        var delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "live-btn";
        delBtn.textContent = "Delete Turn";
        delBtn.addEventListener("click", function () {
          if (!window.confirm("Delete dynamic turn for " + t.property + "?")) return;
          api("/api/progress/admin-turns", {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: t.id })
          }).then(function (res) {
            if (res.ok && res.data && res.data.ok) {
              showBanner(turnBanner, "ok", "Deleted turn " + t.property + ".");
              renderAdminTurns(res.data.turns || []);
            }
          });
        });
        act.appendChild(delBtn);
      }

      li.appendChild(act);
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
      var payload = {
        managerEmail: String(fd.get("managerEmail") || "").trim(),
        cleanerEmail: String(fd.get("cleanerEmail") || "").trim(),
        property: String(fd.get("property") || "").trim(),
        suburb: String(fd.get("suburb") || "").trim(),
        date: String(fd.get("date") || "").trim(),
        dateIso: String(fd.get("dateIso") || "").trim(),
        window: String(fd.get("window") || "").trim(),
        beds: Number(fd.get("beds") || 2),
        baths: Number(fd.get("baths") || 1),
        clientRate: fd.get("clientRate") !== "" ? Number(fd.get("clientRate")) : "",
        cleanerPay: fd.get("cleanerPay") !== "" ? Number(fd.get("cleanerPay")) : "",
        cleanerPayLabel: String(fd.get("cleanerPayLabel") || "").trim(),
        payoutStatus: String(fd.get("payoutStatus") || "Pending"),
        accessNotes: String(fd.get("accessNotes") || "").trim(),
        linenNotes: String(fd.get("linenNotes") || "").trim()
      };

      showBanner(turnBanner, "info", "Creating & assigning turn...");
      api("/api/progress/admin-turns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }).then(function (res) {
        if (!res.ok || !res.data || !res.data.ok) {
          showBanner(turnBanner, "err", (res.data && res.data.error) || "Could not create turn.");
          return;
        }
        showBanner(turnBanner, "ok", "Assigned turn for " + res.data.turn.property + ". Visible immediately on /progress/view.html and /progress/portal.html.");
        turnForm.reset();
        renderAdminTurns(res.data.turns || []);
      });
    });
    loadAdminTurns();
  }

  /* ==================== 3. Submitted Access & Change Requests ==================== */
  var reqListEl = qs("[data-admin-requests-list]");
  var reqBanner = qs("[data-requests-banner]");

  function renderAdminRequests(requests) {
    if (!reqListEl) return;
    reqListEl.textContent = "";
    if (!requests || !requests.length) {
      var empty = document.createElement("li");
      empty.className = "live-meta";
      empty.textContent = "No manager access/change requests logged yet.";
      reqListEl.appendChild(empty);
      return;
    }

    requests.forEach(function (r) {
      var li = document.createElement("li");
      li.className = "admin-list-card";

      var top = document.createElement("div");
      top.className = "admin-list-top";
      var title = document.createElement("strong");
      title.textContent = (r.requestType || "Request") + " · " + (r.property || "");
      var badge = document.createElement("span");
      badge.className = "req-badge" +
        (r.status === "Acknowledged" ? " is-acknowledged" : r.status === "Resolved" ? " is-resolved" : "");
      badge.textContent = r.status || "Logged";
      top.appendChild(title);
      top.appendChild(badge);
      li.appendChild(top);

      var body = document.createElement("div");
      body.textContent = [r.windowChange, r.accessNotes, r.details].filter(Boolean).join(" · ");
      li.appendChild(body);

      var meta = document.createElement("div");
      meta.className = "admin-list-meta";
      meta.textContent = "From: " + (r.submittedByName || r.submittedByEmail) + " (" + r.submittedByEmail + ") · Logged " + (r.createdAtAedt || r.createdAt || "");
      li.appendChild(meta);

      var act = document.createElement("div");
      act.className = "admin-list-actions";
      ["Logged", "Acknowledged", "Resolved"].forEach(function (st) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "live-btn" + (r.status === st ? " is-active" : "");
        b.textContent = st;
        b.addEventListener("click", function () {
          api("/api/progress/requests", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ id: r.id, status: st })
          }).then(function (res) {
            if (res.ok && res.data && res.data.ok) {
              showBanner(reqBanner, "ok", "Marked request as " + st + ".");
              loadAdminRequests();
            }
          });
        });
        act.appendChild(b);
      });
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
})();
