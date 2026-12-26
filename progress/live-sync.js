/* Inner Turn — Live turn status, cleaner job acceptance, multi-photo batch upload/viewer,
   cleaner checklist sync, and server-saved Access/Change & New Turn Requests.
   Strict CSP compliant (zero inline styles/handlers). */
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

    // Row 3: Multi-photo / batch Photo-pack gallery & upload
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
    photoMsg.className = "live-msg" + (initialPhotoErr ? " is-err" : "");
    if (initialPhotoMsg) photoMsg.textContent = initialPhotoMsg;

    if (canEditStatus) {
      var upRow = document.createElement("div");
      upRow.className = "photo-upload-row";

      var capInput = document.createElement("input");
      capInput.type = "text";
      capInput.className = "live-note-input";
      capInput.maxLength = 140;
      capInput.placeholder = "Caption for batch or photo (e.g. Bedroom 1, Kitchen, Keys returned)";

      var fileLabel = document.createElement("label");
      fileLabel.className = "photo-file-label";
      fileLabel.textContent = "Upload Photos";

      var fileInput = document.createElement("input");
      fileInput.type = "file";
      fileInput.accept = "image/jpeg,image/png,image/webp";
      fileInput.multiple = true;
      fileInput.className = "photo-file-input";
      fileLabel.appendChild(fileInput);

      fileInput.addEventListener("change", function () {
        var files = fileInput.files ? Array.prototype.slice.call(fileInput.files) : [];
        if (!files.length) return;

        fileInput.disabled = true;
        fileLabel.classList.add("is-busy");
        photoMsg.classList.remove("is-err");

        var baseCaption = capInput.value.trim();
        var uploaded = [];
        var failed = [];
        var total = files.length;
        var notifiedOnLast = false;

        function uploadNext(idx) {
          if (idx >= total) {
            fileInput.value = "";
            fileInput.disabled = false;
            fileLabel.classList.remove("is-busy");

            var finalize = function () {
              var summaryText = "";
              var hasErr = failed.length > 0;
              if (uploaded.length && !failed.length) {
                summaryText = "Uploaded " + uploaded.length + " of " + total + (total === 1 ? " photo." : " photos.");
              } else if (uploaded.length && failed.length) {
                summaryText = "Uploaded " + uploaded.length + " of " + total + " (" + failed.length + " failed: " + failed.join(", ") + ").";
              } else {
                summaryText = "Upload failed (" + failed.join(", ") + ").";
              }
              if (uploaded.length) {
                var nextTurn = Object.assign({}, turn, { photos: photos.concat(uploaded) });
                renderLivePanel(turnEl, nextTurn, role, canEditStatus, summaryText, hasErr);
              } else {
                photoMsg.classList.add("is-err");
                photoMsg.textContent = summaryText;
              }
            };

            if (uploaded.length > 0 && !notifiedOnLast) {
              apiFetch("/api/progress/photos", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "batch-summary",
                  turnId: turn.id,
                  batchCount: uploaded.length
                })
              }).finally(finalize);
            } else {
              finalize();
            }
            return;
          }

          var file = files[idx];
          var shortName = (file.name || ("photo-" + (idx + 1))).slice(0, 40);
          var isLast = idx === total - 1;
          var perFileCaption = baseCaption
            ? (total > 1 ? baseCaption + " (" + (idx + 1) + "/" + total + ")" : baseCaption)
            : shortName.replace(/\.[^.]+$/, "");

          photoMsg.classList.remove("is-err");
          photoMsg.textContent = "Uploading photo " + (idx + 1) + " of " + total + " (" + shortName + ")...";

          readAndCompressImage(file).then(function (imgPayload) {
            return apiFetch("/api/progress/photos", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                turnId: turn.id,
                caption: perFileCaption,
                contentType: imgPayload.contentType,
                dataBase64: imgPayload.dataBase64,
                notifyDesk: isLast,
                batchCount: isLast ? uploaded.length + 1 : total
              })
            });
          }).then(function (res) {
            if (!res.ok || !res.data || !res.data.ok) {
              failed.push(shortName);
            } else {
              uploaded.push(res.data.photo);
              if (isLast) notifiedOnLast = true;
            }
            uploadNext(idx + 1);
          }).catch(function () {
            failed.push(shortName);
            uploadNext(idx + 1);
          });
        }

        uploadNext(0);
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
      var noPh = document.createElement("div");
      noPh.className = "live-meta";
      noPh.textContent = canEditStatus
        ? "No photos uploaded yet. Select one or multiple room photos to upload your completion pack."
        : "Completion photo pack will appear here once uploaded by the cleaner.";
      photoBox.appendChild(noPh);
    }

    panel.appendChild(photoBox);

    // Row 4: Cleaner server-synced turn checklist (only on cleaner / admin job sheets)
    if (canEditStatus) {
      var scope = "cleaner-turn-" + turn.id;
      var localKey = "it-cl-" + scope;
      var state = {};
      try { state = JSON.parse(window.localStorage.getItem(localKey) || "{}") || {}; } catch (e) { state = {}; }

      var details = document.createElement("details");
      details.className = "cleaner-cl-box";

      var sum = document.createElement("summary");
      sum.className = "cleaner-cl-summary";
      function updateSummary(syncLabel) {
        var done = CLEANER_CHECKLIST_ITEMS.filter(function (it) { return !!state[it.id]; }).length;
        sum.textContent = "Turn Checklist (" + done + "/" + CLEANER_CHECKLIST_ITEMS.length + " done)" + (syncLabel ? " · " + syncLabel : "");
      }
      details.appendChild(sum);

      var clList = document.createElement("ul");
      clList.className = "cleaner-cl-list";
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
    apiFetch: apiFetch
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", hydrateStaticPage);
  } else {
    hydrateStaticPage();
  }
})();
