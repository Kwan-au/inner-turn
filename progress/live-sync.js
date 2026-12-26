/* Inner Turn — Live turn status, auth-gated photo-pack upload/viewer, cleaner checklist sync,
   and server-saved Access & Change Requests. Strict CSP compliant (zero inline styles/handlers). */
(function () {
  "use strict";

  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  var CLEANER_CHECKLIST_ITEMS = [
    { id: "access_verified", label: "Access / keys / door code verified on arrival" },
    { id: "linen_stripped", label: "Used linen stripped & fresh beds made" },
    { id: "bath_kitchen", label: "Bathrooms, kitchen & surfaces reset to guest-ready" },
    { id: "consumables", label: "Bins emptied, amenities & essentials checked" },
    { id: "photo_pack", label: "Completion photo pack uploaded" },
    { id: "locked_keys", label: "Property locked & keys/used linen returned per notes" }
  ];

  function apiFetch(url, opts) {
    var init = opts || {};
    init.credentials = "same-origin";
    init.headers = Object.assign({ "Accept": "application/json" }, init.headers || {});
    return fetch(url, init).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { ok: res.ok, status: res.status, data: data };
      });
    });
  }

  /* ---------- Lightbox modal (single shared instance) ---------- */
  var lightbox = null;
  function ensureLightbox() {
    if (lightbox) return lightbox;
    var wrap = document.createElement("div");
    wrap.className = "it-lightbox is-hidden";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-label", "Photo pack viewer");

    var card = document.createElement("div");
    card.className = "it-lightbox-card";

    var head = document.createElement("div");
    head.className = "it-lightbox-head";

    var title = document.createElement("strong");
    var closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "live-btn";
    closeBtn.textContent = "Close";
    closeBtn.addEventListener("click", function () { wrap.classList.add("is-hidden"); });

    head.appendChild(title);
    head.appendChild(closeBtn);

    var img = document.createElement("img");
    img.className = "it-lightbox-img";
    img.alt = "Turn photo pack image";

    var meta = document.createElement("div");
    meta.className = "live-meta";

    card.appendChild(head);
    card.appendChild(img);
    card.appendChild(meta);
    wrap.appendChild(card);

    wrap.addEventListener("click", function (ev) {
      if (ev.target === wrap) wrap.classList.add("is-hidden");
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && !wrap.classList.contains("is-hidden")) {
        wrap.classList.add("is-hidden");
      }
    });
    document.body.appendChild(wrap);
    lightbox = { wrap: wrap, title: title, img: img, meta: meta };
    return lightbox;
  }

  function openLightbox(photo, propertyName) {
    var lb = ensureLightbox();
    lb.title.textContent = (propertyName || "Photo pack") + (photo.caption ? " — " + photo.caption : "");
    lb.img.src = photo.url;
    lb.meta.textContent = "Uploaded " + (photo.uploadedAtAedt || photo.uploadedAt || "") +
      (photo.uploadedByName ? " by " + photo.uploadedByName : "");
    lb.wrap.classList.remove("is-hidden");
  }

  /* ---------- Client-side image resize/compress via <canvas> ---------- */
  function readAndCompressImage(file) {
    return new Promise(function (resolve, reject) {
      if (!file || !/^image\/(jpeg|png|webp)$/i.test(file.type)) {
        reject(new Error("Please select a JPEG, PNG, or WebP image."));
        return;
      }
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error("Could not read image file.")); };
      reader.onload = function () {
        var dataUrl = String(reader.result || "");
        // If small enough (< 1.2 MB), send as-is
        if (file.size <= 1200 * 1024) {
          resolve({ contentType: file.type.toLowerCase(), dataBase64: dataUrl });
          return;
        }
        var img = new Image();
        img.onerror = function () { resolve({ contentType: file.type.toLowerCase(), dataBase64: dataUrl }); };
        img.onload = function () {
          var maxDim = 1600;
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          if (w > maxDim || h > maxDim) {
            if (w >= h) { h = Math.round((h * maxDim) / w); w = maxDim; }
            else { w = Math.round((w * maxDim) / h); h = maxDim; }
          }
          var canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          var ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, w, h);
          var compressed = canvas.toDataURL("image/jpeg", 0.82);
          resolve({ contentType: "image/jpeg", dataBase64: compressed });
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    });
  }

  /* ---------- Render live panel inside a turn <li> ---------- */
  function renderLivePanel(turnEl, turn, role, canEditStatus) {
    var existing = turnEl.querySelector("[data-live-panel]");
    if (existing) existing.remove();

    var panel = document.createElement("div");
    panel.className = "live-panel";
    panel.setAttribute("data-live-panel", turn.id);

    // Row 1: Live status badge + payout badge (cleaner/admin only) + timestamp
    var topRow = document.createElement("div");
    topRow.className = "live-row";

    var statusPill = document.createElement("span");
    statusPill.className = "live-status-pill" +
      (turn.status === "Started" ? " is-started" : turn.status === "Complete" ? " is-complete" : "");
    statusPill.textContent = "Live status: " + (turn.status || "Scheduled");
    topRow.appendChild(statusPill);

    if ((role === "cleaner" || role === "admin") && turn.payoutStatus) {
      var payPill = document.createElement("span");
      payPill.className = "payout-pill" +
        (turn.payoutStatus === "Paid" ? " is-paid" : turn.payoutStatus === "Scheduled" ? " is-scheduled" : "");
      payPill.textContent = "Payout: " + turn.payoutStatus + (turn.payoutRef ? " (" + turn.payoutRef + ")" : "");
      topRow.appendChild(payPill);
    }

    var metaSpan = document.createElement("span");
    metaSpan.className = "live-meta";
    if (turn.statusUpdatedAtAedt) {
      metaSpan.textContent = "Updated " + turn.statusUpdatedAtAedt +
        (turn.statusUpdatedBy ? " · " + turn.statusUpdatedBy : "") +
        (turn.statusNote ? " — " + turn.statusNote : "");
    } else {
      metaSpan.textContent = "Awaiting turn-day status update";
    }
    topRow.appendChild(metaSpan);
    panel.appendChild(topRow);

    var msgSpan = document.createElement("span");
    msgSpan.className = "live-msg";

    // Row 2: Cleaner / Admin status update controls
    if (canEditStatus) {
      var ctrlRow = document.createElement("div");
      ctrlRow.className = "live-controls";

      var noteInput = document.createElement("input");
      noteInput.type = "text";
      noteInput.className = "live-note-input";
      noteInput.maxLength = 240;
      noteInput.placeholder = "Optional status note (e.g. On site, linen done, keys returned)";
      noteInput.value = turn.statusNote || "";

      ["Scheduled", "Started", "Complete"].forEach(function (st) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "live-btn" + (turn.status === st ? " is-active" : "");
        b.textContent = st === "Started" ? "Mark Started" : st === "Complete" ? "Mark Complete" : "Scheduled";
        b.addEventListener("click", function () {
          b.disabled = true;
          msgSpan.classList.remove("is-err");
          msgSpan.textContent = "Saving status...";
          apiFetch("/api/progress/turn-status", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ turnId: turn.id, status: st, note: noteInput.value.trim() })
          }).then(function (res) {
            b.disabled = false;
            if (!res.ok || !res.data || !res.data.ok) {
              msgSpan.classList.add("is-err");
              msgSpan.textContent = (res.data && res.data.error) || "Could not update status.";
              return;
            }
            renderLivePanel(turnEl, res.data.turn, role, canEditStatus);
          }).catch(function () {
            b.disabled = false;
            msgSpan.classList.add("is-err");
            msgSpan.textContent = "Network error updating status.";
          });
        });
        ctrlRow.appendChild(b);
      });

      ctrlRow.appendChild(noteInput);
      ctrlRow.appendChild(msgSpan);
      panel.appendChild(ctrlRow);
    }

    // Row 3: Photo-pack gallery & upload
    var photoBox = document.createElement("div");
    photoBox.className = "photo-box";

    var photoHead = document.createElement("div");
    photoHead.className = "photo-head";
    var photos = Array.isArray(turn.photos) ? turn.photos : [];
    var photoTitle = document.createElement("span");
    photoTitle.className = "photo-title";
    photoTitle.textContent = "Photo Pack (" + photos.length + (photos.length === 1 ? " photo" : " photos") + ")";
    photoHead.appendChild(photoTitle);
    photoBox.appendChild(photoHead);

    var photoMsg = document.createElement("span");
    photoMsg.className = "live-msg";

    if (canEditStatus) {
      var upRow = document.createElement("div");
      upRow.className = "photo-upload-row";

      var capInput = document.createElement("input");
      capInput.type = "text";
      capInput.className = "live-note-input";
      capInput.maxLength = 140;
      capInput.placeholder = "Photo caption (e.g. Bedroom 1, Kitchen, Bathroom, Keys returned)";

      var fileLabel = document.createElement("label");
      fileLabel.className = "photo-file-label";
      fileLabel.textContent = "Upload Photo";

      var fileInput = document.createElement("input");
      fileInput.type = "file";
      fileInput.accept = "image/jpeg,image/png,image/webp";
      fileInput.className = "photo-file-input";
      fileLabel.appendChild(fileInput);

      fileInput.addEventListener("change", function () {
        var file = fileInput.files && fileInput.files[0];
        if (!file) return;
        photoMsg.classList.remove("is-err");
        photoMsg.textContent = "Preparing & uploading photo...";
        readAndCompressImage(file).then(function (imgPayload) {
          return apiFetch("/api/progress/photos", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              turnId: turn.id,
              caption: capInput.value.trim(),
              contentType: imgPayload.contentType,
              dataBase64: imgPayload.dataBase64
            })
          });
        }).then(function (res) {
          fileInput.value = "";
          if (!res.ok || !res.data || !res.data.ok) {
            photoMsg.classList.add("is-err");
            photoMsg.textContent = (res.data && res.data.error) || "Upload failed.";
            return;
          }
          var nextTurn = Object.assign({}, turn, { photos: photos.concat([res.data.photo]) });
          renderLivePanel(turnEl, nextTurn, role, canEditStatus);
        }).catch(function (err) {
          fileInput.value = "";
          photoMsg.classList.add("is-err");
          photoMsg.textContent = (err && err.message) || "Upload failed.";
        });
      });

      upRow.appendChild(capInput);
      upRow.appendChild(fileLabel);
      upRow.appendChild(photoMsg);
      photoBox.appendChild(upRow);
    }

    if (photos.length > 0) {
      var grid = document.createElement("div");
      grid.className = "photo-grid";
      photos.forEach(function (ph) {
        var card = document.createElement("div");
        card.className = "photo-card";

        var thumbBtn = document.createElement("button");
        thumbBtn.type = "button";
        thumbBtn.className = "photo-thumb-btn";
        thumbBtn.setAttribute("aria-label", "View photo: " + (ph.caption || turn.property));
        thumbBtn.addEventListener("click", function () { openLightbox(ph, turn.property); });

        var img = document.createElement("img");
        img.className = "photo-thumb-img";
        img.loading = "lazy";
        img.src = ph.url;
        img.alt = ph.caption || ("Photo pack for " + turn.property);
        thumbBtn.appendChild(img);

        var cap = document.createElement("div");
        cap.className = "photo-cap";
        var capText = document.createElement("strong");
        capText.textContent = ph.caption || "Turn photo";
        var timeText = document.createElement("span");
        timeText.textContent = ph.uploadedAtAedt || "";
        cap.appendChild(capText);
        cap.appendChild(timeText);

        if (canEditStatus) {
          var delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.className = "photo-del-btn";
          delBtn.textContent = "Remove";
          delBtn.addEventListener("click", function () {
            delBtn.disabled = true;
            apiFetch("/api/progress/photos?id=" + encodeURIComponent(ph.id), { method: "DELETE" })
              .then(function (res) {
                if (res.ok && res.data && res.data.ok) {
                  var nextTurn = Object.assign({}, turn, {
                    photos: photos.filter(function (x) { return x.id !== ph.id; })
                  });
                  renderLivePanel(turnEl, nextTurn, role, canEditStatus);
                } else {
                  delBtn.disabled = false;
                }
              });
          });
          cap.appendChild(delBtn);
        }

        card.appendChild(thumbBtn);
        card.appendChild(cap);
        grid.appendChild(card);
      });
      photoBox.appendChild(grid);
    } else {
      var none = document.createElement("span");
      none.className = "live-meta";
      none.textContent = canEditStatus
        ? "No photos uploaded yet. Upload completion photos directly here after each clean."
        : "Completion photo pack will appear here once uploaded by the cleaner.";
      photoBox.appendChild(none);
    }

    panel.appendChild(photoBox);

    // Row 4: Cleaner Turn Checklist (server-synced per turn)
    if (canEditStatus) {
      var details = document.createElement("details");
      details.className = "cleaner-cl";
      var sum = document.createElement("summary");
      sum.textContent = "Cleaner Turn Checklist (0/" + CLEANER_CHECKLIST_ITEMS.length + " done · Syncs across devices)";
      details.appendChild(sum);

      var clList = document.createElement("ul");
      clList.className = "cleaner-cl-list";
      var scope = "turn:" + turn.id;
      var localKey = "innerturn-progress:cl:" + scope;
      var state = {};
      try { state = JSON.parse(window.localStorage.getItem(localKey) || "{}") || {}; } catch (e) { state = {}; }

      function updateSummary(syncedLabel) {
        var done = CLEANER_CHECKLIST_ITEMS.filter(function (it) { return !!state[it.id]; }).length;
        sum.textContent = "Cleaner Turn Checklist (" + done + "/" + CLEANER_CHECKLIST_ITEMS.length + " done" +
          (syncedLabel ? " · " + syncedLabel : "") + ")";
      }

      var checkboxes = {};
      CLEANER_CHECKLIST_ITEMS.forEach(function (it) {
        var li = document.createElement("li");
        var lbl = document.createElement("label");
        lbl.className = "cleaner-cl-item";
        var cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = !!state[it.id];
        checkboxes[it.id] = cb;

        cb.addEventListener("change", function () {
          state[it.id] = cb.checked;
          if (!cb.checked) delete state[it.id];
          try { window.localStorage.setItem(localKey, JSON.stringify(state)); } catch (e) {}
          updateSummary("Saving...");
          apiFetch("/api/progress/checklists?scope=" + encodeURIComponent(scope), {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ items: state })
          }).then(function (res) {
            updateSummary(res.ok ? "Synced" : "Saved locally");
          }).catch(function () {
            updateSummary("Saved locally");
          });
        });

        var span = document.createElement("span");
        span.textContent = it.label;
        lbl.appendChild(cb);
        lbl.appendChild(span);
        li.appendChild(lbl);
        clList.appendChild(li);
      });

      details.appendChild(clList);
      panel.appendChild(details);
      updateSummary("Loading...");

      // Hydrate from server
      apiFetch("/api/progress/checklists?scope=" + encodeURIComponent(scope), { method: "GET" })
        .then(function (res) {
          if (res.ok && res.data && res.data.ok && res.data.items) {
            state = res.data.items;
            try { window.localStorage.setItem(localKey, JSON.stringify(state)); } catch (e) {}
            CLEANER_CHECKLIST_ITEMS.forEach(function (it) {
              if (checkboxes[it.id]) checkboxes[it.id].checked = !!state[it.id];
            });
            updateSummary(res.data.updatedAtAedt ? "Synced " + res.data.updatedAtAedt : "Synced");
          } else {
            updateSummary("Local");
          }
        }).catch(function () { updateSummary("Local"); });
    }

    turnEl.appendChild(panel);
  }

  /* ---------- Manager Access & Change Requests (Server-Saved) ---------- */
  function initManagerRequests(turns, role) {
    if (role !== "manager" && role !== "admin") return;
    var anchor = qs("[data-live-requests-anchor]") || qs("#turns") || qs("main");
    if (!anchor || qs("[data-live-requests-panel]")) return;

    var box = document.createElement("section");
    box.className = "req-panel";
    box.setAttribute("data-live-requests-panel", "true");
    box.setAttribute("aria-labelledby", "live-req-title");

    var h = document.createElement("h3");
    h.id = "live-req-title";
    h.textContent = "Submitted Access & Change Requests (Saved to Desk)";
    box.appendChild(h);

    var sub = document.createElement("p");
    sub.className = "live-meta";
    sub.textContent = "Submit access codes, key pickup instructions, window/priority requests, or issue notes directly to the Inner Turn desk. Requests sync across your devices and require written OK before any booking changes.";
    box.appendChild(sub);

    var form = document.createElement("form");
    form.className = "req-form-grid";
    form.noValidate = true;

    // Property selector
    var propWrap = document.createElement("label");
    propWrap.className = "req-field";
    propWrap.textContent = "Property / Turn";
    var propSel = document.createElement("select");
    var optAll = document.createElement("option");
    optAll.value = "Portfolio / General";
    optAll.textContent = "Portfolio / General";
    propSel.appendChild(optAll);
    (turns || []).forEach(function (t) {
      var opt = document.createElement("option");
      opt.value = t.property + " (" + t.date + ")";
      opt.textContent = t.property + " (" + t.date + ")";
      opt.setAttribute("data-tid", t.id);
      propSel.appendChild(opt);
    });
    propWrap.appendChild(propSel);

    // Request type
    var typeWrap = document.createElement("label");
    typeWrap.className = "req-field";
    typeWrap.textContent = "Request Type";
    var typeSel = document.createElement("select");
    ["Access / Key Update", "Window / Priority Change", "Property Note", "Issue / Damage Report", "General Request"].forEach(function (rt) {
      var opt = document.createElement("option");
      opt.value = rt;
      opt.textContent = rt;
      typeSel.appendChild(opt);
    });
    typeWrap.appendChild(typeSel);

    // Details
    var detWrap = document.createElement("label");
    detWrap.className = "req-field req-field-full";
    detWrap.textContent = "Details";
    var detInput = document.createElement("textarea");
    detInput.rows = 2;
    detInput.maxLength = 800;
    detInput.placeholder = "Key collection details, window change request, linen note, or issue summary...";
    detWrap.appendChild(detInput);

    var actRow = document.createElement("div");
    actRow.className = "req-field-full live-row";
    var submitBtn = document.createElement("button");
    submitBtn.type = "submit";
    submitBtn.className = "live-btn is-active";
    submitBtn.textContent = "Submit Request to Desk";
    var formMsg = document.createElement("span");
    formMsg.className = "live-msg";
    actRow.appendChild(submitBtn);
    actRow.appendChild(formMsg);

    form.appendChild(propWrap);
    form.appendChild(typeWrap);
    form.appendChild(detWrap);
    form.appendChild(actRow);
    box.appendChild(form);

    var listEl = document.createElement("ul");
    listEl.className = "req-list";
    box.appendChild(listEl);

    function renderList(requests) {
      listEl.textContent = "";
      if (!requests || !requests.length) {
        var emptyLi = document.createElement("li");
        emptyLi.className = "live-meta";
        emptyLi.textContent = "No requests submitted yet.";
        listEl.appendChild(emptyLi);
        return;
      }
      requests.forEach(function (r) {
        var li = document.createElement("li");
        li.className = "req-card";

        var top = document.createElement("div");
        top.className = "req-card-top";
        var left = document.createElement("strong");
        left.textContent = (r.requestType || "Request") + " · " + (r.property || "");
        var badge = document.createElement("span");
        badge.className = "req-badge" +
          (r.status === "Acknowledged" ? " is-acknowledged" : r.status === "Resolved" ? " is-resolved" : "");
        badge.textContent = r.status || "Logged";
        top.appendChild(left);
        top.appendChild(badge);
        li.appendChild(top);

        if (r.details || r.accessNotes || r.windowChange) {
          var body = document.createElement("div");
          body.textContent = [r.windowChange, r.accessNotes, r.details].filter(Boolean).join(" · ");
          li.appendChild(body);
        }

        var meta = document.createElement("div");
        meta.className = "live-meta";
        meta.textContent = "Logged " + (r.createdAtAedt || r.createdAt || "") +
          (r.adminNote ? " · Desk note: " + r.adminNote : "");
        li.appendChild(meta);
        listEl.appendChild(li);
      });
    }

    function loadList() {
      apiFetch("/api/progress/requests", { method: "GET" }).then(function (res) {
        if (res.ok && res.data && res.data.ok) renderList(res.data.requests);
      });
    }

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var details = detInput.value.trim();
      if (!details) {
        formMsg.classList.add("is-err");
        formMsg.textContent = "Please enter your request details.";
        return;
      }
      submitBtn.disabled = true;
      formMsg.classList.remove("is-err");
      formMsg.textContent = "Saving request...";
      var selOpt = propSel.options[propSel.selectedIndex];
      var tid = selOpt ? (selOpt.getAttribute("data-tid") || "") : "";
      apiFetch("/api/progress/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          turnId: tid,
          property: propSel.value,
          requestType: typeSel.value,
          details: details,
          dashboardPath: window.location.pathname
        })
      }).then(function (res) {
        submitBtn.disabled = false;
        if (!res.ok || !res.data || !res.data.ok) {
          formMsg.classList.add("is-err");
          formMsg.textContent = (res.data && res.data.error) || "Could not save request.";
          return;
        }
        detInput.value = "";
        formMsg.textContent = "Saved to Inner Turn desk.";
        loadList();
      }).catch(function () {
        submitBtn.disabled = false;
        formMsg.classList.add("is-err");
        formMsg.textContent = "Network error saving request.";
      });
    });

    if (anchor.hasAttribute("data-live-requests-anchor")) {
      anchor.appendChild(box);
    } else {
      anchor.insertAdjacentElement("afterend", box);
    }
    loadList();
  }

  /* ---------- Bootstrap on static KTTC pages ---------- */
  function hydrateStaticPage() {
    if (document.body.hasAttribute("data-dynamic-view")) return; // view.js handles view.html
    var turnNodes = qsa("[data-turn]");
    if (!turnNodes.length) return;

    apiFetch("/api/progress/turns", { method: "GET" }).then(function (res) {
      if (!res.ok || !res.data || !res.data.ok) return;
      var role = res.data.role;
      var turns = res.data.turns || [];
      var byId = {};
      var byAddr = {};
      turns.forEach(function (t) {
        byId[t.id] = t;
        if (t.domTurnId) byId[t.domTurnId] = t;
        byAddr[(t.property || "").toLowerCase().trim()] = t;
      });

      var isCleanerSheet = document.body.getAttribute("data-sheet") === "cleaner" ||
        window.location.pathname.indexOf("ricky") !== -1 ||
        window.location.pathname.indexOf("corey") !== -1;

      turnNodes.forEach(function (el) {
        var tid = el.getAttribute("data-live-turn-id") || el.getAttribute("data-turn-id") || "";
        var addrEl = el.querySelector('[data-field="address"]');
        var addr = addrEl ? (addrEl.textContent || "").replace(/\s+/g, " ").trim().toLowerCase() : "";
        var match = byId[tid] || byAddr[addr];
        if (!match) return;
        var canEdit = (role === "cleaner") || (role === "admin" && isCleanerSheet);
        renderLivePanel(el, match, role, canEdit);
      });

      if (!isCleanerSheet) {
        initManagerRequests(turns, role);
      }
    });
  }

  // Expose helper for view.js
  window.InnerTurnLive = {
    renderLivePanel: renderLivePanel,
    initManagerRequests: initManagerRequests,
    apiFetch: apiFetch
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", hydrateStaticPage);
  } else {
    hydrateStaticPage();
  }
})();
