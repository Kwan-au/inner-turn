/* Inner Turn Phase 3 — guest-ready strip, property SOPs, iCal preview. CSP-safe. */
(function () {
  "use strict";

  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  var STATUSES = [
    { id: "guest-ready", label: "Guest-Ready", cls: "is-ready" },
    { id: "in-progress", label: "In Progress", cls: "is-progress" },
    { id: "scheduled", label: "Scheduled", cls: "is-scheduled" },
    { id: "action-needed", label: "Action Needed", cls: "is-action" }
  ];

  var state = { role: "", turns: [], filter: "all", properties: [], timeline: null };

  function api(url, opts) {
    var init = opts || {};
    init.credentials = "same-origin";
    init.headers = Object.assign({ Accept: "application/json" }, init.headers || {});
    return fetch(url, init).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { ok: res.ok, status: res.status, data: data };
      });
    });
  }

  function isManagerSurface() {
    var path = window.location.pathname || "";
    if (document.body.getAttribute("data-sheet") === "cleaner") return false;
    if (path.indexOf("ricky") !== -1 || path.indexOf("corey") !== -1) return false;
    return path === "/progress/portal.html" ||
      path === "/progress/view.html" ||
      path === "/progress/kttc-jan-2027.html" ||
      path === "/progress/on-file.html" ||
      document.body.hasAttribute("data-dynamic-view") ||
      document.body.hasAttribute("data-portal-root");
  }

  function mountPoint() {
    return qs("[data-phase3-root]") || qs("[data-portal-turns]") || qs("#schedule") || qs("#turns") || qs("main");
  }

  function ensureRoot() {
    var existing = qs("[data-phase3-root]");
    if (existing) return existing;
    var root = document.createElement("div");
    root.setAttribute("data-phase3-root", "true");
    var anchor = mountPoint();
    if (!anchor) return null;
    if (anchor.hasAttribute("data-portal-turns") || anchor.id === "schedule" || anchor.id === "turns") {
      anchor.insertAdjacentElement("beforebegin", root);
    } else {
      anchor.insertBefore(root, anchor.firstChild);
    }
    return root;
  }

  function counts() {
    var out = { "guest-ready": 0, "in-progress": 0, scheduled: 0, "action-needed": 0 };
    state.turns.forEach(function (t) {
      var key = t.guestReadyStatus || "scheduled";
      if (out[key] == null) key = "scheduled";
      out[key] += 1;
    });
    return out;
  }

  function applyFilter() {
    var wanted = state.filter;
    qsa("[data-turn], .portal-turn-card").forEach(function (el) {
      var id = el.getAttribute("data-turn-id") || el.getAttribute("data-live-turn-id") || "";
      var match = state.turns.find(function (t) { return t.id === id || t.domTurnId === id; });
      if (!match && el.classList.contains("portal-turn-card")) {
        var text = (el.textContent || "").toLowerCase();
        match = state.turns.find(function (t) { return text.indexOf((t.property || "").toLowerCase()) !== -1; });
      }
      var status = match ? (match.guestReadyStatus || "scheduled") : "";
      var hide = wanted !== "all" && status && status !== wanted;
      el.classList.toggle("is-guest-hidden", !!hide);
    });
    qsa("[data-day-head]").forEach(function (head) {
      var day = head.getAttribute("data-day");
      var visible = qsa('[data-turn][data-day="' + day + '"]').some(function (el) {
        return !el.classList.contains("is-guest-hidden");
      });
      head.classList.toggle("is-guest-hidden", wanted !== "all" && !visible);
    });
  }

  function renderStrip(root) {
    var strip = qs("[data-guest-strip]", root);
    if (!strip) {
      strip = document.createElement("section");
      strip.className = "guest-strip";
      strip.setAttribute("data-guest-strip", "true");
      strip.setAttribute("aria-labelledby", "guest-strip-title");
      root.appendChild(strip);
    }
    strip.textContent = "";
    var h = document.createElement("h2");
    h.id = "guest-strip-title";
    h.textContent = "Guest-Ready portfolio";
    var lead = document.createElement("p");
    lead.className = "guest-strip-lead";
    lead.textContent = "Tap a status to filter the turns below. Guest-Ready means completed and approved.";
    var pills = document.createElement("div");
    pills.className = "guest-pills";
    pills.setAttribute("role", "group");
    pills.setAttribute("aria-label", "Filter turns by guest-ready status");

    var allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "guest-pill";
    allBtn.setAttribute("aria-pressed", state.filter === "all" ? "true" : "false");
    allBtn.textContent = "All";
    var allCount = document.createElement("span");
    allCount.className = "guest-count";
    allCount.textContent = String(state.turns.length);
    allBtn.appendChild(allCount);
    allBtn.addEventListener("click", function () {
      state.filter = "all";
      renderStrip(root);
      applyFilter();
    });
    pills.appendChild(allBtn);

    var tally = counts();
    STATUSES.forEach(function (st) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "guest-pill " + st.cls;
      btn.setAttribute("aria-pressed", state.filter === st.id ? "true" : "false");
      btn.textContent = st.label;
      var c = document.createElement("span");
      c.className = "guest-count";
      c.textContent = String(tally[st.id] || 0);
      btn.appendChild(c);
      btn.addEventListener("click", function () {
        state.filter = st.id;
        renderStrip(root);
        applyFilter();
      });
      pills.appendChild(btn);
    });

    strip.appendChild(h);
    strip.appendChild(lead);
    strip.appendChild(pills);
  }

  function field(label, name, value, multiline) {
    var wrap = document.createElement("label");
    wrap.className = "phase3-field";
    wrap.textContent = label;
    var input = document.createElement(multiline ? "textarea" : "input");
    input.name = name;
    input.value = value || "";
    input.maxLength = multiline ? 500 : 200;
    wrap.appendChild(input);
    return wrap;
  }

  function renderSops(root) {
    var panel = qs("[data-sop-panel]", root);
    if (!panel) {
      panel = document.createElement("section");
      panel.className = "phase3-panel";
      panel.setAttribute("data-sop-panel", "true");
      root.appendChild(panel);
    }
    panel.textContent = "";
    var h = document.createElement("h2");
    h.textContent = "Standing property SOPs";
    var lead = document.createElement("p");
    lead.className = "guest-strip-lead";
    lead.textContent = "Save access, parking, Owners Corp, and linen notes once. Repeat turns reuse these notes for the assigned cleaner.";
    panel.appendChild(h);
    panel.appendChild(lead);

    if (!state.properties.length) {
      var empty = document.createElement("p");
      empty.className = "live-meta";
      empty.textContent = "No properties on file for this account yet.";
      panel.appendChild(empty);
      return;
    }

    state.properties.forEach(function (row) {
      var form = document.createElement("form");
      form.className = "phase3-grid";
      form.noValidate = true;
      var title = document.createElement("h3");
      title.textContent = row.property;
      form.appendChild(title);
      var sop = row.sop || {};
      form.appendChild(field("Standing access instructions", "accessInstructions", sop.accessInstructions, true));
      form.appendChild(field("Parking / lift notes", "parkingLiftNotes", sop.parkingLiftNotes, true));
      form.appendChild(field("Owners Corp rules", "ownersCorpRules", sop.ownersCorpRules, true));
      form.appendChild(field("Linen setup", "linenSetup", sop.linenSetup, true));

      var refs = sop.referencePhotos || {};
      var refLine = document.createElement("p");
      refLine.className = "live-meta";
      var refBits = [];
      Object.keys(refs).forEach(function (zone) {
        if (refs[zone] && refs[zone].url) refBits.push(zone);
      });
      refLine.textContent = refBits.length
        ? "Reference photos on file: " + refBits.join(", ")
        : "No per-property reference photos on file yet.";
      form.appendChild(refLine);

      var actions = document.createElement("div");
      actions.className = "phase3-actions";
      var save = document.createElement("button");
      save.type = "submit";
      save.className = "btn btn-primary";
      save.textContent = "Save standing notes";
      var msg = document.createElement("span");
      msg.className = "phase3-msg";
      actions.appendChild(save);
      actions.appendChild(msg);
      form.appendChild(actions);

      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        msg.classList.remove("is-err");
        msg.textContent = "Saving...";
        api("/api/progress/properties", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            property: row.property,
            accessInstructions: form.elements.accessInstructions.value.trim(),
            parkingLiftNotes: form.elements.parkingLiftNotes.value.trim(),
            ownersCorpRules: form.elements.ownersCorpRules.value.trim(),
            linenSetup: form.elements.linenSetup.value.trim()
          })
        }).then(function (res) {
          if (!res.ok || !res.data || !res.data.ok) {
            msg.classList.add("is-err");
            msg.textContent = (res.data && res.data.error) || "Could not save standing notes.";
            return;
          }
          msg.textContent = "Standing notes saved for repeat turns.";
        }).catch(function () {
          msg.classList.add("is-err");
          msg.textContent = "Network error saving standing notes.";
        });
      });

      panel.appendChild(form);
    });
  }

  function renderIcal(root) {
    var panel = qs("[data-ical-panel]", root);
    if (!panel) {
      panel = document.createElement("section");
      panel.className = "phase3-panel";
      panel.setAttribute("data-ical-panel", "true");
      root.appendChild(panel);
    }
    panel.textContent = "";
    var h = document.createElement("h2");
    h.textContent = "Upcoming checkout preview";
    var lead = document.createElement("p");
    lead.className = "guest-strip-lead";
    lead.textContent = "Paste an https:// Airbnb, Guesty, or iCal link to preview checkout dates. Cover requests stay drafts until the desk confirms in writing.";
    panel.appendChild(h);
    panel.appendChild(lead);

    var notice = document.createElement("p");
    notice.className = "draft-notice";
    notice.textContent = "Draft request only — nothing books without written confirmation";
    panel.appendChild(notice);

    var form = document.createElement("form");
    form.className = "phase3-grid";
    form.noValidate = true;
    var urlField = field("Calendar / iCal URL (https only)", "icalUrl", state.timeline && state.timeline.url, false);
    urlField.querySelector("input").type = "url";
    urlField.querySelector("input").placeholder = "https://";
    form.appendChild(urlField);
    var previewBtn = document.createElement("button");
    previewBtn.type = "submit";
    previewBtn.className = "btn";
    previewBtn.textContent = "Preview checkouts";
    form.appendChild(previewBtn);
    var msg = document.createElement("p");
    msg.className = "phase3-msg";
    form.appendChild(msg);
    panel.appendChild(form);

    var list = document.createElement("ul");
    list.className = "ical-list";
    var checkouts = (state.timeline && state.timeline.checkouts) || [];
    checkouts.forEach(function (row, idx) {
      var li = document.createElement("li");
      li.className = "ical-item";
      var cb = document.createElement("input");
      cb.type = "checkbox";
      cb.name = "checkout";
      cb.value = String(idx);
      var copy = document.createElement("div");
      var strong = document.createElement("strong");
      strong.textContent = row.checkoutIso;
      var meta = document.createElement("div");
      meta.className = "live-meta";
      meta.textContent = row.summary || "Reserved";
      copy.appendChild(strong);
      copy.appendChild(meta);
      li.appendChild(cb);
      li.appendChild(copy);
      list.appendChild(li);
    });
    panel.appendChild(list);

    var coverBtn = document.createElement("button");
    coverBtn.type = "button";
    coverBtn.className = "btn btn-primary";
    coverBtn.textContent = "Request overflow cover";
    panel.appendChild(coverBtn);

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      msg.classList.remove("is-err");
      msg.textContent = "Fetching calendar...";
      api("/api/progress/ical", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview", url: form.elements.icalUrl.value.trim() })
      }).then(function (res) {
        if (!res.ok || !res.data || !res.data.ok) {
          msg.classList.add("is-err");
          msg.textContent = (res.data && res.data.error) || "Could not preview that calendar.";
          return;
        }
        state.timeline = res.data.timeline;
        renderIcal(root);
      }).catch(function () {
        msg.classList.add("is-err");
        msg.textContent = "Network error fetching calendar.";
      });
    });

    coverBtn.addEventListener("click", function () {
      var selected = [];
      qsa('input[name="checkout"]:checked', panel).forEach(function (cb) {
        var row = checkouts[Number(cb.value)];
        if (row) selected.push(row);
      });
      msg.classList.remove("is-err");
      msg.textContent = "Sending draft request...";
      api("/api/progress/ical", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "cover-request",
          property: "Portfolio / General",
          checkouts: selected
        })
      }).then(function (res) {
        if (!res.ok || !res.data || !res.data.ok) {
          msg.classList.add("is-err");
          msg.textContent = (res.data && res.data.error) || "Could not log the draft request.";
          return;
        }
        msg.textContent = res.data.notice || "Draft request only — nothing books without written confirmation";
      }).catch(function () {
        msg.classList.add("is-err");
        msg.textContent = "Network error sending draft request.";
      });
    });
  }

  function addReportLinks() {
    if (state.role !== "manager" && state.role !== "admin") return;
    qsa("[data-turn]").forEach(function (el) {
      if (el.querySelector("[data-turn-report-link]")) return;
      var id = el.getAttribute("data-live-turn-id") || el.getAttribute("data-turn-id") || "";
      var match = state.turns.find(function (t) { return t.id === id || t.domTurnId === id; });
      if (!match) return;
      var a = document.createElement("a");
      a.className = "btn turn-report-link";
      a.setAttribute("data-turn-report-link", "true");
      a.href = "/progress/report.html?turn=" + encodeURIComponent(match.id);
      a.textContent = "Open Turn Report";
      el.appendChild(a);
    });
  }

  function boot() {
    if (!isManagerSurface()) return;
    var root = ensureRoot();
    if (!root) return;

    api("/api/progress/turns", { method: "GET" }).then(function (res) {
      if (!res.ok || !res.data || !res.data.ok) return;
      state.role = res.data.role;
      if (state.role !== "manager" && state.role !== "admin") return;
      state.turns = res.data.turns || [];
      renderStrip(root);
      applyFilter();
      addReportLinks();
      return api("/api/progress/properties", { method: "GET" });
    }).then(function (res) {
      if (res && res.ok && res.data && res.data.ok) {
        state.properties = res.data.properties || [];
        renderSops(root);
      }
      return api("/api/progress/ical", { method: "GET" });
    }).then(function (res) {
      if (res && res.ok && res.data && res.data.ok) {
        state.timeline = res.data.timeline;
      }
      if (state.role === "manager" || state.role === "admin") renderIcal(root);
    }).catch(function () {});
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
