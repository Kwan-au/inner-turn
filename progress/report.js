/* Inner Turn — two-minute Turn Report. CSP-safe. */
(function () {
  "use strict";

  function qs(sel, root) { return (root || document).querySelector(sel); }

  var titleEl = qs("[data-report-title]");
  var subEl = qs("[data-report-sub]");
  var metaEl = qs("[data-report-meta]");
  var sopEl = qs("[data-report-sop]");
  var photosEl = qs("[data-report-photos]");
  var checkEl = qs("[data-report-check]");
  var issuesEl = qs("[data-report-issues]");
  var statusEl = qs("[data-report-status]");
  var noteEl = qs("[data-report-note]");
  var printBtn = qs("[data-report-print]");
  var approveBtn = qs("[data-report-approve]");
  var flagBtn = qs("[data-report-flag]");

  var params = new URLSearchParams(window.location.search);
  var turnId = params.get("turn") || params.get("turnId") || "";
  var report = null;

  function setStatus(msg, isErr) {
    if (!statusEl) return;
    statusEl.textContent = msg || "";
    statusEl.classList.toggle("is-err", !!isErr);
  }

  function addMeta(label, value) {
    var box = document.createElement("div");
    box.className = "report-meta-box";
    var l = document.createElement("span");
    l.className = "report-meta-label";
    l.textContent = label;
    var v = document.createElement("div");
    v.className = "report-meta-value";
    v.textContent = value || "—";
    box.appendChild(l);
    box.appendChild(v);
    metaEl.appendChild(box);
  }

  function renderSop(sop) {
    sopEl.textContent = "";
    if (!sop) {
      sopEl.textContent = "No standing notes saved for this property yet.";
      return;
    }
    [
      ["Access", sop.accessInstructions],
      ["Parking / lift", sop.parkingLiftNotes],
      ["Owners Corp", sop.ownersCorpRules],
      ["Linen setup", sop.linenSetup]
    ].forEach(function (pair) {
      var p = document.createElement("p");
      p.textContent = pair[0] + ": " + (pair[1] || "Not recorded");
      sopEl.appendChild(p);
    });
  }

  function renderPhotos(data) {
    photosEl.textContent = "";
    (data.zones || []).forEach(function (zone) {
      var wrap = document.createElement("div");
      wrap.className = "report-zone";
      var h = document.createElement("h3");
      h.textContent = zone.label;
      wrap.appendChild(h);
      var photos = (data.photosByZone && data.photosByZone[zone.id]) || [];
      if (!photos.length) {
        var empty = document.createElement("p");
        empty.className = "live-meta";
        empty.textContent = "No photo uploaded for this zone yet.";
        wrap.appendChild(empty);
      } else {
        var grid = document.createElement("div");
        grid.className = "report-photos";
        photos.forEach(function (photo) {
          var fig = document.createElement("figure");
          var img = document.createElement("img");
          img.src = photo.url;
          img.alt = (zone.label + " " + (photo.caption || "photo")).trim();
          var cap = document.createElement("figcaption");
          cap.className = "live-meta";
          cap.textContent = (photo.uploadedAtAedt || photo.uploadedAt || "") +
            (photo.caption ? " · " + photo.caption : "");
          fig.appendChild(img);
          fig.appendChild(cap);
          grid.appendChild(fig);
        });
        wrap.appendChild(grid);
      }
      photosEl.appendChild(wrap);
    });
  }

  function renderChecklist(items) {
    checkEl.textContent = "";
    (items || []).forEach(function (item) {
      var li = document.createElement("li");
      li.className = item.done ? "is-done" : "";
      li.textContent = (item.done ? "Done · " : "Open · ") + item.label;
      checkEl.appendChild(li);
    });
  }

  function renderIssues(issues) {
    issuesEl.textContent = "";
    if (!issues || !issues.length) {
      issuesEl.textContent = "No manager-visible condition or issue reports on this turn.";
      return;
    }
    issues.forEach(function (issue) {
      var box = document.createElement("div");
      box.className = "report-issue";
      var title = document.createElement("strong");
      title.textContent = issue.category + (issue.severity ? " · " + issue.severity : "");
      var note = document.createElement("p");
      note.textContent = issue.note || "";
      var time = document.createElement("p");
      time.className = "live-meta";
      time.textContent = issue.createdAtAedt || issue.createdAt || "";
      box.appendChild(title);
      box.appendChild(note);
      box.appendChild(time);
      if (issue.photoUrl) {
        var img = document.createElement("img");
        img.src = issue.photoUrl;
        img.alt = issue.category + " photo";
        box.appendChild(img);
      }
      issuesEl.appendChild(box);
    });
  }

  function render(data) {
    report = data;
    if (titleEl) titleEl.textContent = data.property || "Turn report";
    if (subEl) {
      subEl.textContent = (data.guestReadyLabel || data.status || "") +
        " · Published client card rate " + (data.clientRateLabel || "Quote on file") +
        " · GST not charged.";
    }
    metaEl.textContent = "";
    addMeta("Date", data.date);
    addMeta("Beds", String(data.beds || "—") + " bed");
    addMeta("Window", data.window);
    addMeta("Status", data.status);
    addMeta("Card rate", data.clientRateLabel || "Quote on file");
    addMeta("Review", data.managerReview ? data.managerReview.status : "Awaiting approval");
    renderSop(data.standingSop);
    renderPhotos(data);
    renderChecklist(data.checklist);
    renderIssues(data.issues);
  }

  function load() {
    if (!turnId) {
      if (titleEl) titleEl.textContent = "Turn report needs a turn id";
      return;
    }
    fetch("/api/progress/turn-report?turnId=" + encodeURIComponent(turnId), {
      method: "GET",
      credentials: "same-origin",
      headers: { Accept: "application/json" }
    }).then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
      .then(function (res) {
        if (!res.ok || !res.data || !res.data.ok) {
          if (titleEl) titleEl.textContent = (res.data && res.data.error) || "Could not load this turn report";
          return;
        }
        render(res.data.report);
      }).catch(function () {
        if (titleEl) titleEl.textContent = "Unable to load this turn report";
      });
  }

  function mutate(action) {
    var note = noteEl ? noteEl.value.trim() : "";
    setStatus("Saving...");
    fetch("/api/progress/turn-report", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ turnId: turnId, action: action, note: note })
    }).then(function (res) { return res.json().then(function (data) { return { ok: res.ok, data: data }; }); })
      .then(function (res) {
        if (!res.ok || !res.data || !res.data.ok) {
          setStatus((res.data && res.data.error) || "Could not save review.", true);
          return;
        }
        render(res.data.report);
        setStatus(action === "approve" ? "Turn approved as guest-ready." : "Issue flagged for the Inner Turn desk.");
      }).catch(function () {
        setStatus("Network error saving review.", true);
      });
  }

  if (printBtn) printBtn.addEventListener("click", function () { window.print(); });
  if (approveBtn) approveBtn.addEventListener("click", function () { mutate("approve"); });
  if (flagBtn) flagBtn.addEventListener("click", function () { mutate("flag"); });

  load();
})();
