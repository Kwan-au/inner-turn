/* Inner Turn — Reusable dynamic dashboard (/progress/view.html).
   Renders server-filtered turns with strict role & rate separation. CSP-safe. */
(function () {
  "use strict";

  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  var roleEl = qs("[data-view-role]");
  var titleEl = qs("[data-view-title]");
  var subEl = qs("[data-view-sub]");
  var kpiUpcoming = qs("[data-kpi-upcoming]");
  var kpiComplete = qs("[data-kpi-complete]");
  var kpiTotal = qs("[data-kpi-total]");
  var listEl = qs("[data-vturns]");
  var summaryEl = qs("[data-vsummary]");
  var emptyEl = qs("[data-vempty]");
  var searchEl = qs("[data-vsearch]");
  var statusEl = qs("[data-view-status]");
  var copyBtn = qs("[data-view-copy]");

  var state = { role: "", turns: [], filter: "all", query: "", layout: "cards" };

  function buildTurnCard(turn, role) {
    var li = document.createElement("li");
    li.className = "turn" + (role === "cleaner" ? " job" : "");
    li.setAttribute("data-turn", "");
    li.setAttribute("data-turn-id", turn.id);

    var top = document.createElement("div");
    top.className = "turn-top";
    var dayPill = document.createElement("span");
    dayPill.className = "pill day";
    dayPill.textContent = turn.date || "Date TBC";
    top.appendChild(dayPill);

    if (turn.source === "dash-app" && turn.legacyCode) {
      var srcPill = document.createElement("span");
      srcPill.className = "pill";
      srcPill.textContent = "App #" + turn.legacyCode;
      top.appendChild(srcPill);
    }
    li.appendChild(top);

    var prop = document.createElement("div");
    prop.className = "turn-prop";
    var addr = document.createElement("h3");
    addr.className = "addr";
    addr.textContent = turn.property;
    var specs = document.createElement("p");
    specs.className = "meta";
    specs.textContent = (turn.beds || 2) + " bed · " + (turn.baths || 1) + " bath" +
      (turn.suburb ? " · " + turn.suburb : "");
    prop.appendChild(addr);
    prop.appendChild(specs);
    li.appendChild(prop);

    var win = document.createElement("div");
    win.className = "turn-window";
    var winLbl = document.createElement("span");
    winLbl.className = "lbl";
    winLbl.textContent = "Window";
    var winVal = document.createElement("span");
    winVal.textContent = turn.window || "Any time";
    win.appendChild(winLbl);
    win.appendChild(winVal);
    li.appendChild(win);

    var acc = document.createElement("div");
    acc.className = "turn-status";
    var accVal = document.createElement("span");
    accVal.className = "meta";
    accVal.textContent = turn.accessNotes || "Access details via desk";
    acc.appendChild(accVal);
    if (turn.linenNotes) {
      var linenVal = document.createElement("span");
      linenVal.className = "meta";
      linenVal.textContent = "Linen: " + turn.linenNotes;
      acc.appendChild(linenVal);
    }
    li.appendChild(acc);

    // Rate cell — strict role separation
    var rateBox = document.createElement("div");
    rateBox.className = "turn-rate";
    var rateLbl = document.createElement("span");
    rateLbl.className = "lbl";
    var ratePrice = document.createElement("span");
    ratePrice.className = "price";

    if (role === "manager") {
      rateLbl.textContent = "Card rate";
      ratePrice.textContent = turn.clientRateLabel || (turn.clientRate != null ? "$" + turn.clientRate : "Quote");
      if (turn.cleanerName) {
        var clMeta = document.createElement("span");
        clMeta.className = "meta";
        clMeta.textContent = "Cleaner: " + turn.cleanerName + (turn.cleanerCompany ? " (" + turn.cleanerCompany + ")" : "");
        rateBox.appendChild(clMeta);
      }
    } else if (role === "cleaner") {
      rateLbl.textContent = "Your pay";
      ratePrice.textContent = turn.cleanerPayLabel || (turn.cleanerPay != null ? "$" + turn.cleanerPay : "As agreed");
    } else {
      rateLbl.textContent = "Client / Cleaner";
      ratePrice.textContent = (turn.clientRateLabel || "—") + " / " + (turn.cleanerPayLabel || "—");
    }
    rateBox.appendChild(rateLbl);
    rateBox.appendChild(ratePrice);
    li.appendChild(rateBox);

    // Attach live status, photo-pack upload/viewer, payout badge, and cleaner checklist
    if (window.InnerTurnLive && window.InnerTurnLive.renderLivePanel) {
      var canEdit = role === "cleaner" || role === "admin";
      window.InnerTurnLive.renderLivePanel(li, turn, role, canEdit);
    }

    return li;
  }

  function render() {
    var q = state.query.trim().toLowerCase();
    var filtered = state.turns.filter(function (t) {
      if (state.filter === "upcoming" && t.isPast) return false;
      if (state.filter === "past" && !t.isPast) return false;
      if (q) {
        var hay = [t.property, t.suburb, t.date, t.window, t.status, t.legacyCode].join(" ").toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });

    listEl.textContent = "";
    filtered.forEach(function (t) {
      listEl.appendChild(buildTurnCard(t, state.role));
    });

    emptyEl.classList.toggle("is-hidden", filtered.length > 0);
    summaryEl.textContent = "Showing " + filtered.length + " of " + state.turns.length + " assigned turn" + (state.turns.length === 1 ? "" : "s");
  }

  qsa("[data-vfilter]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.filter = btn.getAttribute("data-vfilter") || "all";
      qsa("[data-vfilter]").forEach(function (b) {
        var on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-pressed", on ? "true" : "false");
      });
      render();
    });
  });

  qsa("[data-vlayout]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.layout = btn.getAttribute("data-vlayout") === "table" ? "table" : "cards";
      document.body.setAttribute("data-view", state.layout);
      qsa("[data-vlayout]").forEach(function (b) {
        b.setAttribute("aria-pressed", b === btn ? "true" : "false");
      });
    });
  });

  if (searchEl) {
    searchEl.addEventListener("input", function () {
      state.query = searchEl.value || "";
      render();
    });
  }

  if (copyBtn) {
    copyBtn.addEventListener("click", function () {
      var lines = ["Inner Turn — Live Changeover Schedule", ""];
      state.turns.forEach(function (t, i) {
        var rate = state.role === "cleaner"
          ? ("Your pay: " + (t.cleanerPayLabel || "As agreed") + " · Payout: " + (t.payoutStatus || "Pending"))
          : ("Rate: " + (t.clientRateLabel || "Quote"));
        lines.push((i + 1) + ". " + t.property + " (" + t.date + ") · " + t.window + " · Status: " + t.status + " · " + rate);
      });
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(lines.join("\n")).then(function () {
          if (statusEl) statusEl.textContent = "Schedule copied to clipboard.";
        });
      }
    });
  }

  fetch("/api/progress/turns", { method: "GET", credentials: "same-origin", headers: { "Accept": "application/json" } })
    .then(function (res) { return res.json(); })
    .then(function (data) {
      if (!data || !data.ok) {
        if (titleEl) titleEl.textContent = "Could not load turns";
        return;
      }
      state.role = data.role;
      state.turns = data.turns || [];

      if (roleEl) {
        roleEl.textContent = data.role === "admin" ? "Desk Admin View" : data.role === "manager" ? "Manager View · Client Card Rates" : "Cleaner Job View · Agreed Pay & Payouts";
      }
      if (titleEl) {
        titleEl.textContent = (data.company || data.name || "Inner Turn") + " — Live Changeovers";
      }
      if (subEl) {
        subEl.textContent = data.role === "cleaner"
          ? "Your assigned turns, live status controls, photo-pack uploads, checklists, and payout status."
          : data.role === "manager"
            ? "Your confirmed properties, live changeover status, photo packs, and access/change requests. Client card rates only (GST not charged)."
            : "All seeded, dynamically assigned, and bridged /dash & /app turns.";
      }
      if (kpiUpcoming) kpiUpcoming.textContent = String(data.counts.upcoming || 0);
      if (kpiComplete) kpiComplete.textContent = String(data.counts.complete || 0);
      if (kpiTotal) kpiTotal.textContent = String(data.counts.total || 0);

      render();

      if (window.InnerTurnLive && window.InnerTurnLive.initManagerRequests) {
        window.InnerTurnLive.initManagerRequests(state.turns, state.role);
      }
    })
    .catch(function () {
      if (titleEl) titleEl.textContent = "Unable to load live turns";
    });
})();
