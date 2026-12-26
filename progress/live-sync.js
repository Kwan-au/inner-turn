/* Inner Turn — Live turn status, cleaner job acceptance, multi-photo batch upload/viewer,
   cleaner checklist sync, and server-saved Access/Change & New Turn Requests.
   Strict CSP compliant (zero inline styles/handlers). */
(function () {
  "use strict";

  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  var TURN_ZONES = [
    { id: "kitchen", label: "Kitchen" },
    { id: "bathroom", label: "Bathroom" },
    { id: "bedrooms", label: "Bedrooms / Linens" },
    { id: "living", label: "Living" },
    { id: "final", label: "Final Walkthrough" }
  ];

  var CLEANER_CHECKLIST_ITEMS = [
    { id: "kitchen_surfaces", zone: "kitchen", label: "Kitchen benches, sink, and appliances reset" },
    { id: "kitchen_bins", zone: "kitchen", label: "Kitchen bins emptied and consumables checked" },
    { id: "bath_reset", zone: "bathroom", label: "Bathrooms cleaned, restocked, and guest-ready" },
    { id: "bath_floors", zone: "bathroom", label: "Bathroom floors, mirrors, and fittings finished" },
    { id: "linen_stripped", zone: "bedrooms", label: "Used linen stripped and fresh beds made" },
    { id: "beds_ready", zone: "bedrooms", label: "Bedrooms reset to guest-ready standard" },
    { id: "living_reset", zone: "living", label: "Living areas vacuumed, tidied, and reset" },
    { id: "living_surfaces", zone: "living", label: "Living surfaces wiped and rubbish removed" },
    { id: "access_verified", zone: "final", label: "Access, keys, and door code verified" },
    { id: "locked_keys", zone: "final", label: "Property locked and keys / used linen returned" },
    { id: "photo_pack", zone: "final", label: "Zone photo pack uploaded for every required area" }
  ];

  var ISSUE_CATEGORIES = ["Damage", "Stain", "Missing item", "Low stock", "Maintenance"];
  var ISSUE_SEVERITIES = ["Low", "Medium", "High"];

  function zoneLabel(zoneId) {
    for (var i = 0; i < TURN_ZONES.length; i++) {
      if (TURN_ZONES[i].id === zoneId) return TURN_ZONES[i].label;
    }
    return zoneId || "Unassigned";
  }

  function photosForZone(photos, zoneId) {
    return (photos || []).filter(function (p) { return p && p.zone === zoneId; });
  }

  function clientCompletionGate(turn, checklistState) {
    var photos = Array.isArray(turn.photos) ? turn.photos : [];
    var missingZones = TURN_ZONES.filter(function (z) {
      return photosForZone(photos, z.id).length === 0;
    });
    var items = checklistState || turn.checklistItems || {};
    var missingChecklist = CLEANER_CHECKLIST_ITEMS.filter(function (it) { return items[it.id] !== true; });
    return {
      missingZones: missingZones,
      missingChecklist: missingChecklist,
      canComplete: missingZones.length === 0 && missingChecklist.length === 0
    };
  }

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

  function mutateOrQueue(url, method, body, queueType) {
    var payload = {
      type: queueType || "mutate",
      url: url,
      method: method,
      headers: { "Content-Type": "application/json" },
      body: body
    };
    if (window.InnerTurnOffline && typeof window.InnerTurnOffline.submitOrQueue === "function") {
      return window.InnerTurnOffline.submitOrQueue(payload);
    }
    return apiFetch(url, {
      method: method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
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
        reject(new Error("Unsupported format (" + (file && file.name ? file.name : "file") + "): use JPEG, PNG, or WebP."));
        return;
      }
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error("Could not read " + (file.name || "image") + ".")); };
      reader.onload = function () {
        var dataUrl = String(reader.result || "");
        if (file.size <= 1200000 && /^image\/(jpeg|png|webp)$/i.test(file.type)) {
          resolve({ contentType: file.type.toLowerCase(), dataBase64: dataUrl });
          return;
        }
        var img = new Image();
        img.onerror = function () { reject(new Error("Could not decode " + (file.name || "image") + ".")); };
        img.onload = function () {
          var maxDim = 1600;
          var w = img.naturalWidth || img.width;
          var h = img.naturalHeight || img.height;
          var scale = Math.min(1, maxDim / Math.max(w, h, 1));
          var cw = Math.max(1, Math.round(w * scale));
          var ch = Math.max(1, Math.round(h * scale));
          var canvas = document.createElement("canvas");
          canvas.width = cw;
          canvas.height = ch;
          var ctx = canvas.getContext("2d");
          if (!ctx) {
            resolve({ contentType: file.type.toLowerCase(), dataBase64: dataUrl });
            return;
          }
          ctx.drawImage(img, 0, 0, cw, ch);
          var compressed = canvas.toDataURL("image/jpeg", 0.82);
          resolve({ contentType: "image/jpeg", dataBase64: compressed });
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
    });
  }

  /* ---------- Render live panel inside a turn <li> ---------- */
  function renderLivePanel(turnEl, turn, role, canEditStatus, initialPhotoMsg, initialPhotoErr) {
    var existing = turnEl.querySelector("[data-live-panel]");
    if (existing) existing.remove();

    var panel = document.createElement("div");
    panel.className = "live-panel";
    panel.setAttribute("data-live-panel", turn.id);

    // Row 1: Live status badge + acceptance badge (cleaner/admin only) + payout badge (cleaner/admin only) + timestamp
    var topRow = document.createElement("div");
    topRow.className = "live-row";

    var statusPill = document.createElement("span");
    statusPill.className = "live-status-pill" +
      (turn.status === "Started" ? " is-started" : turn.status === "Complete" ? " is-complete" : "");
    statusPill.textContent = "Live status: " + (turn.status || "Scheduled");
    topRow.appendChild(statusPill);

    if ((role === "cleaner" || role === "admin") && turn.acceptanceStatus) {
      var accPill = document.createElement("span");
      accPill.className = "acc-pill" +
        (turn.acceptanceStatus === "Accepted" ? " is-accepted" : turn.acceptanceStatus === "Declined" ? " is-declined" : " is-offered");
      accPill.textContent = "Offer: " + turn.acceptanceStatus;
      topRow.appendChild(accPill);
    }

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

    if (turn.standingSop) {
      var sopBox = document.createElement("div");
      sopBox.className = "sop-block";
      var sopTitle = document.createElement("strong");
      sopTitle.textContent = "Standing property notes";
      sopBox.appendChild(sopTitle);
      [
        ["Access", turn.standingSop.accessInstructions],
        ["Parking / lift", turn.standingSop.parkingLiftNotes],
        ["Owners Corp", turn.standingSop.ownersCorpRules],
        ["Linen setup", turn.standingSop.linenSetup]
      ].forEach(function (pair) {
        if (!pair[1]) return;
        var line = document.createElement("p");
        line.textContent = pair[0] + ": " + pair[1];
        sopBox.appendChild(line);
      });
      panel.appendChild(sopBox);
    }

    if ((role === "manager" || role === "admin") && turn.id) {
      var reportLink = document.createElement("a");
      reportLink.className = "btn turn-report-link";
      reportLink.setAttribute("data-turn-report-link", "true");
      reportLink.href = "/progress/report.html?turn=" + encodeURIComponent(turn.id);
      reportLink.textContent = "Open Turn Report";
      panel.appendChild(reportLink);
    }

    var msgSpan = document.createElement("span");
    msgSpan.className = "live-msg";

    // Row 1b: Cleaner Job Acceptance controls (cleaner/admin only, NEVER managers)
    if (canEditStatus && (role === "cleaner" || role === "admin")) {
      var accRow = document.createElement("div");
      accRow.className = "live-controls acc-controls";

      var accNoteInput = document.createElement("input");
      accNoteInput.type = "text";
      accNoteInput.className = "live-note-input";
      accNoteInput.maxLength = 200;
      accNoteInput.placeholder = "Optional acceptance/decline note for Inner Turn desk";
      accNoteInput.value = turn.acceptanceNote || "";

      var accMsg = document.createElement("span");
      accMsg.className = "live-msg";

      ["Accepted", "Declined"].forEach(function (accSt) {
        var ab = document.createElement("button");
        ab.type = "button";
        ab.className = "live-btn" +
          (turn.acceptanceStatus === accSt ? (accSt === "Declined" ? " is-danger-active" : " is-active") : "");
        ab.textContent = accSt === "Accepted" ? "Accept turn" : "Decline turn";
        ab.addEventListener("click", function () {
          ab.disabled = true;
          accMsg.classList.remove("is-err");
          accMsg.textContent = "Saving response...";
          apiFetch("/api/progress/turn-status", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              turnId: turn.id,
              action: "acceptance",
              acceptanceStatus: accSt,
              note: accNoteInput.value.trim()
            })
          }).then(function (res) {
            ab.disabled = false;
            if (!res.ok || !res.data || !res.data.ok) {
              accMsg.classList.add("is-err");
              accMsg.textContent = (res.data && res.data.error) || "Could not save response.";
              return;
            }
            renderLivePanel(turnEl, res.data.turn, role, canEditStatus);
          }).catch(function () {
            ab.disabled = false;
            accMsg.classList.add("is-err");
            accMsg.textContent = "Network error saving response.";
          });
        });
        accRow.appendChild(ab);
      });

      accRow.appendChild(accNoteInput);
      accRow.appendChild(accMsg);
      panel.appendChild(accRow);
    }

    // Row 2: Cleaner / Admin live status update controls
    if (canEditStatus) {
      var ctrlRow = document.createElement("div");
      ctrlRow.className = "live-controls";

      var noteInput = document.createElement("input");
      noteInput.type = "text";
      noteInput.className = "live-note-input";
      noteInput.maxLength = 240;
      noteInput.placeholder = "Optional status note (e.g. On site, linen done, keys returned)";
      noteInput.value = turn.statusNote || "";

      var gate = clientCompletionGate(turn, turn.checklistItems);
      ["Scheduled", "Started", "Complete"].forEach(function (st) {
        var b = document.createElement("button");
        b.type = "button";
        b.className = "live-btn" + (turn.status === st ? " is-active" : "");
        if (st === "Complete") b.classList.add("turn-primary-cta");
        b.textContent = st === "Started" ? "Mark Started" : st === "Complete" ? "Mark Complete" : "Scheduled";
        if (st === "Complete" && role === "cleaner" && !gate.canComplete && turn.status !== "Complete") {
          b.disabled = true;
          b.classList.add("is-gated");
        }
        b.addEventListener("click", function () {
          b.disabled = true;
          msgSpan.classList.remove("is-err");
          msgSpan.textContent = "Saving status...";
          var payload = { turnId: turn.id, status: st, note: noteInput.value.trim() };
          if (st === "Complete" && role === "admin") payload.adminOverride = true;
          apiFetch("/api/progress/turn-status", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
          }).then(function (res) {
            b.disabled = false;
            if (!res.ok || !res.data || !res.data.ok) {
              msgSpan.classList.add("is-err");
              var missing = (res.data && res.data.missingZoneLabels) || [];
              msgSpan.textContent = (res.data && res.data.error) || "Could not update status.";
              if (missing.length) msgSpan.textContent += " Missing zones: " + missing.join(", ") + ".";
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

      if (role === "cleaner" && turn.status !== "Complete") {
        var gateBox = document.createElement("div");
        gateBox.className = "zone-gate";
        var gateTitle = document.createElement("strong");
        gateTitle.textContent = gate.canComplete
          ? "Ready to complete — all required zones and checklist items are done."
          : "Complete stays locked until every required zone has a photo and checklist items are ticked.";
        gateBox.appendChild(gateTitle);
        var pills = document.createElement("div");
        pills.className = "zone-pill-row";
        TURN_ZONES.forEach(function (z) {
          var pill = document.createElement("span");
          var done = photosForZone(turn.photos, z.id).length > 0;
          pill.className = "zone-pill" + (done ? " is-done" : " is-missing");
          pill.textContent = (done ? "Done · " : "Need photo · ") + z.label;
          pills.appendChild(pill);
        });
        gateBox.appendChild(pills);
        if (!gate.canComplete && gate.missingChecklist.length) {
          var miss = document.createElement("p");
          miss.className = "live-meta";
          miss.textContent = "Checklist still open: " + gate.missingChecklist.map(function (it) { return it.label; }).join("; ");
          gateBox.appendChild(miss);
        }
        panel.appendChild(gateBox);
      } else if (role === "admin" && turn.status !== "Complete" && !(turn.completionGate && turn.completionGate.canComplete)) {
        var adminHint = document.createElement("p");
        adminHint.className = "live-meta";
        adminHint.textContent = "Admin override is available: Mark Complete will finish this turn even if zone photos or checklist items are still open.";
        panel.appendChild(adminHint);
      }
    }

    // Row 3: Zone photo checklists with optional reference comparison
    var photos = Array.isArray(turn.photos) ? turn.photos : [];
    var zoneWrap = document.createElement("div");
    zoneWrap.className = "zone-stack";
    var zoneHead = document.createElement("div");
    zoneHead.className = "photo-head";
    var zoneTitle = document.createElement("span");
    zoneTitle.className = "photo-title";
    zoneTitle.textContent = "Zone photo checklist (" + photos.length + (photos.length === 1 ? " photo" : " photos") + ")";
    zoneHead.appendChild(zoneTitle);
    zoneWrap.appendChild(zoneHead);

    var photoMsg = document.createElement("span");
    photoMsg.className = "live-msg" + (initialPhotoErr ? " is-err" : "");
    if (initialPhotoMsg) photoMsg.textContent = initialPhotoMsg;
    zoneWrap.appendChild(photoMsg);

    var checklistScope = "turn:" + turn.id;
    var localKey = "it-cl-" + checklistScope;
    var checklistState = {};
    try { checklistState = JSON.parse(window.localStorage.getItem(localKey) || "{}") || {}; } catch (e) { checklistState = {}; }
    if (turn.checklistItems && typeof turn.checklistItems === "object") {
      checklistState = Object.assign({}, checklistState, turn.checklistItems);
    }

    function persistChecklist(syncLabelEl) {
      try { window.localStorage.setItem(localKey, JSON.stringify(checklistState)); } catch (e) {}
      if (syncLabelEl) syncLabelEl.textContent = "Saving...";
      mutateOrQueue("/api/progress/checklists?scope=" + encodeURIComponent(checklistScope), "PUT", { items: checklistState }, "checklist")
        .then(function (res) {
          if (!syncLabelEl) return;
          if (res.queued) syncLabelEl.textContent = "Queued offline";
          else syncLabelEl.textContent = res.ok ? "Synced" : "Saved locally";
        }).catch(function () {
          if (syncLabelEl) syncLabelEl.textContent = "Saved locally";
        });
    }

    function uploadZoneFiles(zoneId, files, caption, fileInput, fileLabel) {
      if (!files.length) return;
      fileInput.disabled = true;
      fileLabel.classList.add("is-busy");
      photoMsg.classList.remove("is-err");
      var uploaded = [];
      var failed = [];
      var total = files.length;

      function uploadNext(idx) {
        if (idx >= total) {
          fileInput.value = "";
          fileInput.disabled = false;
          fileLabel.classList.remove("is-busy");
          var summaryText = uploaded.length
            ? ("Uploaded " + uploaded.length + " of " + total + (failed.length ? (" (" + failed.length + " failed)") : "") + ".")
            : ("Upload failed (" + failed.join(", ") + ").");
          if (uploaded.length) {
            var nextTurn = Object.assign({}, turn, { photos: photos.concat(uploaded) });
            renderLivePanel(turnEl, nextTurn, role, canEditStatus, summaryText, failed.length > 0);
          } else {
            photoMsg.classList.add("is-err");
            photoMsg.textContent = summaryText;
          }
          return;
        }
        var file = files[idx];
        var shortName = (file.name || ("photo-" + (idx + 1))).slice(0, 40);
        photoMsg.textContent = "Uploading " + zoneLabel(zoneId) + " photo " + (idx + 1) + " of " + total + "...";
        readAndCompressImage(file).then(function (imgPayload) {
          var body = {
            turnId: turn.id,
            zone: zoneId,
            caption: caption || shortName.replace(/\.[^.]+$/, ""),
            contentType: imgPayload.contentType,
            dataBase64: imgPayload.dataBase64,
            notifyDesk: idx === total - 1,
            batchCount: total
          };
          if (!navigator.onLine && window.InnerTurnOffline) {
            return window.InnerTurnOffline.enqueue({
              type: "photo",
              url: "/api/progress/photos",
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: body
            }).then(function () {
              return { ok: false, queued: true, data: { error: "Photo queued offline." } };
            });
          }
          return apiFetch("/api/progress/photos", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
          }).catch(function () {
            if (window.InnerTurnOffline) {
              return window.InnerTurnOffline.enqueue({
                type: "photo",
                url: "/api/progress/photos",
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: body
              }).then(function () {
                return { ok: false, queued: true, data: { error: "Photo queued offline." } };
              });
            }
            return { ok: false, data: { error: "Network error" } };
          });
        }).then(function (res) {
          if (res && res.queued) {
            photoMsg.textContent = "Photo saved offline and queued for sync.";
          } else if (!res.ok || !res.data || !res.data.ok) {
            failed.push(shortName);
          } else {
            uploaded.push(res.data.photo);
          }
          uploadNext(idx + 1);
        }).catch(function () {
          failed.push(shortName);
          uploadNext(idx + 1);
        });
      }
      uploadNext(0);
    }

    TURN_ZONES.forEach(function (zone) {
      var card = document.createElement("section");
      card.className = "zone-card";
      card.setAttribute("data-zone", zone.id);

      var head = document.createElement("div");
      head.className = "zone-card-head";
      var h = document.createElement("h3");
      h.textContent = zone.label;
      var count = photosForZone(photos, zone.id).length;
      var badge = document.createElement("span");
      badge.className = "zone-pill" + (count ? " is-done" : " is-missing");
      badge.textContent = count ? (count + " photo" + (count === 1 ? "" : "s")) : "Photo required";
      head.appendChild(h);
      head.appendChild(badge);
      card.appendChild(head);

      var compare = document.createElement("div");
      compare.className = "zone-compare";
      var refCol = document.createElement("div");
      refCol.className = "zone-compare-col";
      var refLbl = document.createElement("span");
      refLbl.className = "lbl";
      refLbl.textContent = "Reference";
      refCol.appendChild(refLbl);
      var ref = turn.referencePhotos && turn.referencePhotos[zone.id];
      if (ref && ref.url) {
        var refBtn = document.createElement("button");
        refBtn.type = "button";
        refBtn.className = "photo-thumb-btn";
        refBtn.setAttribute("aria-label", "View reference photo for " + zone.label);
        var refImg = document.createElement("img");
        refImg.className = "photo-thumb-img";
        refImg.src = ref.url;
        refImg.alt = "Reference photo for " + zone.label + " at " + turn.property;
        refBtn.appendChild(refImg);
        refBtn.addEventListener("click", function () { openLightbox({ url: ref.url, caption: "Reference · " + zone.label }, turn.property); });
        refCol.appendChild(refBtn);
      } else {
        var emptyRef = document.createElement("div");
        emptyRef.className = "zone-empty";
        emptyRef.textContent = "No reference photo on file for this zone yet.";
        refCol.appendChild(emptyRef);
      }

      var mineCol = document.createElement("div");
      mineCol.className = "zone-compare-col";
      var mineLbl = document.createElement("span");
      mineLbl.className = "lbl";
      mineLbl.textContent = "This turn";
      mineCol.appendChild(mineLbl);
      var zonePhotos = photosForZone(photos, zone.id);
      if (zonePhotos.length) {
        zonePhotos.forEach(function (ph) {
          var thumbBtn = document.createElement("button");
          thumbBtn.type = "button";
          thumbBtn.className = "photo-thumb-btn";
          thumbBtn.setAttribute("aria-label", "View " + zone.label + " photo");
          var img = document.createElement("img");
          img.className = "photo-thumb-img";
          img.loading = "lazy";
          img.src = ph.url;
          img.alt = ph.caption || (zone.label + " photo for " + turn.property);
          thumbBtn.appendChild(img);
          thumbBtn.addEventListener("click", function () { openLightbox(ph, turn.property); });
          mineCol.appendChild(thumbBtn);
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
                    renderLivePanel(turnEl, Object.assign({}, turn, {
                      photos: photos.filter(function (x) { return x.id !== ph.id; })
                    }), role, canEditStatus);
                  } else {
                    delBtn.disabled = false;
                  }
                });
            });
            mineCol.appendChild(delBtn);
          }
        });
      } else {
        var emptyMine = document.createElement("div");
        emptyMine.className = "zone-empty";
        emptyMine.textContent = canEditStatus ? "Upload at least one photo for this zone." : "No photo uploaded for this zone yet.";
        mineCol.appendChild(emptyMine);
      }
      compare.appendChild(refCol);
      compare.appendChild(mineCol);
      card.appendChild(compare);

      var toggle = document.createElement("button");
      toggle.type = "button";
      toggle.className = "live-btn zone-compare-toggle";
      toggle.textContent = "Toggle comparison";
      toggle.addEventListener("click", function () {
        var stacked = card.classList.toggle("is-compare-stacked");
        card.classList.toggle("is-compare-side", !stacked);
        toggle.textContent = stacked ? "Show side-by-side" : "Stack comparison";
      });
      card.appendChild(toggle);

      if (canEditStatus) {
        var upRow = document.createElement("div");
        upRow.className = "photo-upload-row";
        var capInput = document.createElement("input");
        capInput.type = "text";
        capInput.className = "live-note-input";
        capInput.maxLength = 140;
        capInput.placeholder = zone.label + " caption (optional)";
        var fileLabel = document.createElement("label");
        fileLabel.className = "photo-file-label";
        fileLabel.textContent = "Add " + zone.label + " photo";
        var fileInput = document.createElement("input");
        fileInput.type = "file";
        fileInput.accept = "image/jpeg,image/png,image/webp";
        fileInput.setAttribute("capture", "environment");
        fileInput.multiple = true;
        fileInput.className = "photo-file-input";
        fileLabel.appendChild(fileInput);
        fileInput.addEventListener("change", function () {
          var files = fileInput.files ? Array.prototype.slice.call(fileInput.files) : [];
          uploadZoneFiles(zone.id, files, capInput.value.trim(), fileInput, fileLabel);
        });
        upRow.appendChild(capInput);
        upRow.appendChild(fileLabel);
        card.appendChild(upRow);

        var clList = document.createElement("ul");
        clList.className = "cleaner-cl-list";
        CLEANER_CHECKLIST_ITEMS.filter(function (it) { return it.zone === zone.id; }).forEach(function (it) {
          var li = document.createElement("li");
          var lbl = document.createElement("label");
          lbl.className = "cleaner-cl-item";
          var cb = document.createElement("input");
          cb.type = "checkbox";
          cb.checked = !!checklistState[it.id];
          cb.addEventListener("change", function () {
            checklistState[it.id] = cb.checked;
            if (!cb.checked) delete checklistState[it.id];
            persistChecklist(photoMsg);
            turn.checklistItems = checklistState;
          });
          var span = document.createElement("span");
          span.textContent = it.label;
          lbl.appendChild(cb);
          lbl.appendChild(span);
          li.appendChild(lbl);
          clList.appendChild(li);
        });
        card.appendChild(clList);
      }

      zoneWrap.appendChild(card);
    });

    var untagged = photos.filter(function (p) { return !p.zone; });
    if (untagged.length) {
      var legacy = document.createElement("div");
      legacy.className = "photo-box";
      var legacyTitle = document.createElement("span");
      legacyTitle.className = "photo-title";
      legacyTitle.textContent = "Earlier photo pack (" + untagged.length + ")";
      legacy.appendChild(legacyTitle);
      var grid = document.createElement("div");
      grid.className = "photo-grid";
      untagged.forEach(function (ph) {
        var card = document.createElement("div");
        card.className = "photo-card";
        var thumbBtn = document.createElement("button");
        thumbBtn.type = "button";
        thumbBtn.className = "photo-thumb-btn";
        var img = document.createElement("img");
        img.className = "photo-thumb-img";
        img.src = ph.url;
        img.alt = ph.caption || ("Photo pack for " + turn.property);
        thumbBtn.appendChild(img);
        thumbBtn.addEventListener("click", function () { openLightbox(ph, turn.property); });
        card.appendChild(thumbBtn);
        grid.appendChild(card);
      });
      legacy.appendChild(grid);
      zoneWrap.appendChild(legacy);
    }

    panel.appendChild(zoneWrap);

    if (canEditStatus) {
      apiFetch("/api/progress/checklists?scope=" + encodeURIComponent(checklistScope), { method: "GET" })
        .then(function (res) {
          if (res.ok && res.data && res.data.ok && res.data.items) {
            checklistState = res.data.items;
            try { window.localStorage.setItem(localKey, JSON.stringify(checklistState)); } catch (e) {}
            turn.checklistItems = checklistState;
          }
        }).catch(function () {});
    }

    // Issue / damage / low-stock reports
    var issueBox = document.createElement("section");
    issueBox.className = "issue-box";
    var issueHead = document.createElement("div");
    issueHead.className = "photo-head";
    var issueTitle = document.createElement("span");
    issueTitle.className = "photo-title";
    issueTitle.textContent = "Issues, damage & low stock";
    issueHead.appendChild(issueTitle);
    issueBox.appendChild(issueHead);

    var issues = Array.isArray(turn.issues) ? turn.issues : [];
    if (issues.length) {
      var issueList = document.createElement("ul");
      issueList.className = "issue-list";
      issues.forEach(function (iss) {
        var li = document.createElement("li");
        li.className = "issue-card";
        var top = document.createElement("strong");
        top.textContent = (iss.category || "Issue") + (iss.severity ? " · " + iss.severity : "");
        li.appendChild(top);
        if (iss.note) {
          var note = document.createElement("p");
          note.textContent = iss.note;
          li.appendChild(note);
        }
        var meta = document.createElement("div");
        meta.className = "live-meta";
        meta.textContent = iss.createdAtAedt || iss.createdAt || "";
        if (role === "admin" && iss.reportedByName) meta.textContent += " · " + iss.reportedByName;
        li.appendChild(meta);
        if (iss.photoUrl) {
          var ibtn = document.createElement("button");
          ibtn.type = "button";
          ibtn.className = "photo-thumb-btn issue-thumb";
          var iimg = document.createElement("img");
          iimg.className = "photo-thumb-img";
          iimg.src = iss.photoUrl;
          iimg.alt = (iss.category || "Issue") + " photo";
          ibtn.appendChild(iimg);
          ibtn.addEventListener("click", function () {
            openLightbox({ url: iss.photoUrl, caption: iss.category || "Issue" }, turn.property);
          });
          li.appendChild(ibtn);
        }
        issueList.appendChild(li);
      });
      issueBox.appendChild(issueList);
    } else {
      var noIss = document.createElement("p");
      noIss.className = "live-meta";
      noIss.textContent = "No issues reported on this turn.";
      issueBox.appendChild(noIss);
    }

    if (canEditStatus && (role === "cleaner" || role === "admin")) {
      var reportBtn = document.createElement("button");
      reportBtn.type = "button";
      reportBtn.className = "live-btn turn-primary-cta";
      reportBtn.textContent = "Report issue / low stock";
      reportBtn.addEventListener("click", function () {
        openIssueSheet(turn, role, function (savedIssue) {
          var nextIssues = issues.concat([savedIssue]);
          renderLivePanel(turnEl, Object.assign({}, turn, { issues: nextIssues }), role, canEditStatus);
        });
      });
      issueBox.appendChild(reportBtn);
    }
    panel.appendChild(issueBox);

    turnEl.appendChild(panel);
  }

  function openIssueSheet(turn, role, onSaved) {
    var existing = document.querySelector("[data-issue-sheet]");
    if (existing) existing.remove();

    var wrap = document.createElement("div");
    wrap.className = "issue-sheet";
    wrap.setAttribute("data-issue-sheet", "true");
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-label", "Report issue or low stock");

    var card = document.createElement("form");
    card.className = "issue-sheet-card";
    card.noValidate = true;

    var head = document.createElement("div");
    head.className = "it-lightbox-head";
    var title = document.createElement("strong");
    title.textContent = "Report issue / low stock";
    var closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "live-btn";
    closeBtn.textContent = "Close";
    closeBtn.addEventListener("click", function () {
      document.body.classList.remove("issue-sheet-open");
      wrap.remove();
    });
    head.appendChild(title);
    head.appendChild(closeBtn);
    card.appendChild(head);

    var catLabel = document.createElement("label");
    catLabel.className = "req-field";
    catLabel.textContent = "Category";
    var catSel = document.createElement("select");
    ISSUE_CATEGORIES.forEach(function (c) {
      var opt = document.createElement("option");
      opt.value = c;
      opt.textContent = c;
      catSel.appendChild(opt);
    });
    catLabel.appendChild(catSel);
    card.appendChild(catLabel);

    var sevLabel = document.createElement("label");
    sevLabel.className = "req-field";
    sevLabel.textContent = "Severity (optional)";
    var sevSel = document.createElement("select");
    var sevNone = document.createElement("option");
    sevNone.value = "";
    sevNone.textContent = "Not set";
    sevSel.appendChild(sevNone);
    ISSUE_SEVERITIES.forEach(function (s) {
      var opt = document.createElement("option");
      opt.value = s;
      opt.textContent = s;
      sevSel.appendChild(opt);
    });
    sevLabel.appendChild(sevSel);
    card.appendChild(sevLabel);

    var noteLabel = document.createElement("label");
    noteLabel.className = "req-field";
    noteLabel.textContent = "Short note";
    var noteInput = document.createElement("textarea");
    noteInput.rows = 3;
    noteInput.maxLength = 300;
    noteInput.required = true;
    noteInput.placeholder = "What did you find, and where?";
    noteLabel.appendChild(noteInput);
    card.appendChild(noteLabel);

    var fileLabel = document.createElement("label");
    fileLabel.className = "photo-file-label";
    fileLabel.textContent = "Optional photo";
    var fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.accept = "image/jpeg,image/png,image/webp";
    fileInput.setAttribute("capture", "environment");
    fileInput.className = "photo-file-input";
    fileLabel.appendChild(fileInput);
    card.appendChild(fileLabel);

    var msg = document.createElement("span");
    msg.className = "live-msg";
    var submit = document.createElement("button");
    submit.type = "submit";
    submit.className = "live-btn is-active turn-primary-cta";
    submit.textContent = "Send report";
    var actions = document.createElement("div");
    actions.className = "live-row";
    actions.appendChild(submit);
    actions.appendChild(msg);
    card.appendChild(actions);

    card.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var note = noteInput.value.trim();
      if (!note) {
        msg.classList.add("is-err");
        msg.textContent = "Add a short note before sending.";
        return;
      }
      submit.disabled = true;
      msg.classList.remove("is-err");
      msg.textContent = "Sending report...";

      var file = fileInput.files && fileInput.files[0];
      var ready = file ? readAndCompressImage(file) : Promise.resolve(null);
      ready.then(function (imgPayload) {
        var body = {
          turnId: turn.id,
          category: catSel.value,
          severity: sevSel.value,
          note: note
        };
        if (imgPayload) {
          body.contentType = imgPayload.contentType;
          body.dataBase64 = imgPayload.dataBase64;
        }
        return mutateOrQueue("/api/progress/issues", "POST", body, "issue");
      }).then(function (res) {
        submit.disabled = false;
        if (res.queued) {
          msg.textContent = "Report queued offline. It will sync when you are back online.";
          return;
        }
        if (!res.ok || !res.data || !res.data.ok) {
          msg.classList.add("is-err");
          msg.textContent = (res.data && res.data.error) || "Could not send report.";
          return;
        }
        document.body.classList.remove("issue-sheet-open");
        wrap.remove();
        if (typeof onSaved === "function") onSaved(res.data.issue);
      }).catch(function () {
        submit.disabled = false;
        msg.classList.add("is-err");
        msg.textContent = "Network error sending report.";
      });
    });

    wrap.appendChild(card);
    wrap.addEventListener("click", function (ev) {
      if (ev.target === wrap) {
        document.body.classList.remove("issue-sheet-open");
        wrap.remove();
      }
    });
    closeBtn.addEventListener("click", function () {
      document.body.classList.remove("issue-sheet-open");
    });
    document.body.classList.add("issue-sheet-open");
    document.body.appendChild(wrap);
  }

  /* ---------- Shared Request New Overflow Changeover Form (Managers) ---------- */
  function buildNewTurnRequestCard(onSubmitted) {
    var card = document.createElement("section");
    card.className = "req-panel new-turn-panel";
    card.setAttribute("data-new-turn-panel", "true");
    card.setAttribute("aria-labelledby", "new-turn-req-title");

    var h = document.createElement("h3");
    h.id = "new-turn-req-title";
    h.textContent = "Request New Overflow Changeover";
    card.appendChild(h);

    var notice = document.createElement("p");
    notice.className = "req-notice";
    notice.textContent = "Request only — nothing books until written OK from the Inner Turn desk. Guest thread stays with you.";
    card.appendChild(notice);

    var form = document.createElement("form");
    form.className = "req-form-grid";
    form.noValidate = true;

    function makeField(labelText, inputEl, full) {
      var wrap = document.createElement("label");
      wrap.className = "req-field" + (full ? " req-field-full" : "");
      wrap.textContent = labelText;
      wrap.appendChild(inputEl);
      return wrap;
    }

    var addrInput = document.createElement("input");
    addrInput.type = "text";
    addrInput.maxLength = 200;
    addrInput.required = true;
    addrInput.placeholder = "e.g. Unit 4, 18 Chapel St, South Yarra";

    var dateInput = document.createElement("input");
    dateInput.type = "date";
    dateInput.required = true;

    var winInput = document.createElement("input");
    winInput.type = "text";
    winInput.maxLength = 120;
    winInput.placeholder = "e.g. 10:00am checkout to 3:00pm check-in";

    var bedSel = document.createElement("select");
    [
      { v: "1-bed", l: "1-bed ($149 card rate, GST not charged)" },
      { v: "2-bed", l: "2-bed ($189 card rate, GST not charged)" },
      { v: "3-bed", l: "3-bed ($229 card rate, GST not charged)" },
      { v: "4-bed", l: "4-bed ($279 card rate, GST not charged)" }
    ].forEach(function (b) {
      var opt = document.createElement("option");
      opt.value = b.v;
      opt.textContent = b.l;
      if (b.v === "2-bed") opt.selected = true;
      bedSel.appendChild(opt);
    });

    var sameDayWrap = document.createElement("label");
    sameDayWrap.className = "req-check-inline req-field-full";
    var sameDayCb = document.createElement("input");
    sameDayCb.type = "checkbox";
    var sameDaySpan = document.createElement("span");
    sameDaySpan.textContent = "Same-day turnaround (+$40 / $50 / $60 / $70 by bed count)";
    sameDayWrap.appendChild(sameDayCb);
    sameDayWrap.appendChild(sameDaySpan);

    var notesInput = document.createElement("textarea");
    notesInput.rows = 2;
    notesInput.maxLength = 600;
    notesInput.placeholder = "Linen instructions, key/door-code access notes, parking, or priority details...";

    var icalInput = document.createElement("input");
    icalInput.type = "url";
    icalInput.maxLength = 400;
    icalInput.placeholder = "Optional Airbnb / Guesty / iCal URL (https:// or webcal:// — desk drafting only)";

    var actRow = document.createElement("div");
    actRow.className = "req-field-full live-row";
    var submitBtn = document.createElement("button");
    submitBtn.type = "submit";
    submitBtn.className = "live-btn is-active";
    submitBtn.textContent = "Send Turn Request to Desk";
    var formMsg = document.createElement("span");
    formMsg.className = "live-msg";
    actRow.appendChild(submitBtn);
    actRow.appendChild(formMsg);

    form.appendChild(makeField("Property address & suburb *", addrInput, false));
    form.appendChild(makeField("Preferred changeover date *", dateInput, false));
    form.appendChild(makeField("Checkout / check-in window", winInput, false));
    form.appendChild(makeField("Bed count (published card rate)", bedSel, false));
    form.appendChild(sameDayWrap);
    form.appendChild(makeField("Linen & access notes", notesInput, true));
    form.appendChild(makeField("Calendar / iCal link (optional, desk drafting only)", icalInput, true));
    form.appendChild(actRow);
    card.appendChild(form);

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var prop = addrInput.value.trim();
      var prefDate = dateInput.value.trim();
      var ical = icalInput.value.trim();
      if (!prop || !prefDate) {
        formMsg.classList.add("is-err");
        formMsg.textContent = "Please enter the property address/suburb and preferred date.";
        return;
      }
      if (ical && !/^(https?|webcal):\/\//i.test(ical)) {
        formMsg.classList.add("is-err");
        formMsg.textContent = "Calendar / iCal URL must start with https://, http://, or webcal://.";
        return;
      }
      submitBtn.disabled = true;
      formMsg.classList.remove("is-err");
      formMsg.textContent = "Sending turn request to desk...";
      apiFetch("/api/progress/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "new-turn",
          requestType: "New Overflow Turn Request",
          property: prop,
          preferredDate: prefDate,
          windowChange: winInput.value.trim(),
          beds: bedSel.value,
          sameDay: sameDayCb.checked,
          accessNotes: notesInput.value.trim(),
          icalUrl: ical,
          dashboardPath: window.location.pathname
        })
      }).then(function (res) {
        submitBtn.disabled = false;
        if (!res.ok || !res.data || !res.data.ok) {
          formMsg.classList.add("is-err");
          formMsg.textContent = (res.data && res.data.error) || "Could not submit turn request.";
          return;
        }
        addrInput.value = "";
        dateInput.value = "";
        winInput.value = "";
        sameDayCb.checked = false;
        notesInput.value = "";
        icalInput.value = "";
        formMsg.textContent = "Logged with Inner Turn desk. Nothing books until written OK.";
        if (typeof onSubmitted === "function") onSubmitted();
      }).catch(function () {
        submitBtn.disabled = false;
        formMsg.classList.add("is-err");
        formMsg.textContent = "Network error sending request.";
      });
    });

    return card;
  }

  /* ---------- Manager Access, Change & New Turn Requests (Server-Saved) ---------- */
  function initManagerRequests(turns, role) {
    if (role !== "manager" && role !== "admin") return;
    var anchor = qs("[data-live-requests-anchor]") || qs("#turns") || qs("main");
    if (!anchor || qs("[data-live-requests-panel]")) return;

    var container = document.createElement("div");
    container.className = "req-stack";
    container.setAttribute("data-live-requests-panel", "true");

    var box = document.createElement("section");
    box.className = "req-panel";
    box.setAttribute("aria-labelledby", "live-req-title");

    var h = document.createElement("h3");
    h.id = "live-req-title";
    h.textContent = "Submitted Access, Change & New Turn Requests (Saved to Desk)";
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
    ["Access / Key Update", "Window / Priority Change", "Linen / Scope Note", "Issue / Damage Report", "Extra Turn / Add-On"].forEach(function (rt) {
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

        var summaryParts = [
          r.preferredDate ? ("Date: " + r.preferredDate) : "",
          r.beds ? (r.beds + (r.sameDay ? " (Same-day)" : "")) : "",
          r.windowChange,
          r.accessNotes,
          r.details
        ].filter(Boolean);
        if (summaryParts.length) {
          var body = document.createElement("div");
          body.textContent = summaryParts.join(" · ");
          li.appendChild(body);
        }

        if (r.icalUrl && /^(https?|webcal):\/\//i.test(r.icalUrl)) {
          var icalRow = document.createElement("div");
          icalRow.className = "live-meta";
          icalRow.textContent = "iCal link supplied for desk drafting: " + r.icalUrl;
          li.appendChild(icalRow);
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

    container.appendChild(buildNewTurnRequestCard(loadList));
    container.appendChild(box);

    if (anchor.hasAttribute("data-live-requests-anchor")) {
      anchor.appendChild(container);
    } else {
      anchor.insertAdjacentElement("afterend", container);
    }
    loadList();
  }

  /* ---------- Bootstrap on static KTTC pages ---------- */
  function hydrateStaticPage() {
    if (document.body.hasAttribute("data-dynamic-view")) return;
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

  window.InnerTurnLive = {
    renderLivePanel: renderLivePanel,
    initManagerRequests: initManagerRequests,
    buildNewTurnRequestCard: buildNewTurnRequestCard,
    apiFetch: apiFetch,
    reloadTurns: function () {
      if (document.body.hasAttribute("data-dynamic-view")) {
        window.location.reload();
        return;
      }
      hydrateStaticPage();
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", hydrateStaticPage);
  } else {
    hydrateStaticPage();
  }
})();
