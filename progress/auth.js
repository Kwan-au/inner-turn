/* Inner Turn — /progress/ login, credential reset, and portal client logic.
   CSP-safe: zero inline handlers, zero inline styles. */
(function () {
  "use strict";

  function qs(sel, root) { return (root || document).querySelector(sel); }
  function qsa(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function setStatus(el, kind, message) {
    if (!el) return;
    el.classList.remove("is-hidden", "is-info", "is-ok", "is-err");
    if (!message) {
      el.classList.add("is-hidden");
      el.textContent = "";
      return;
    }
    el.classList.add(kind === "ok" ? "is-ok" : kind === "err" ? "is-err" : "is-info");
    el.textContent = message;
  }

  function wirePasswordToggles() {
    qsa("[data-toggle-pw]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var targetId = btn.getAttribute("data-toggle-pw");
        var input = targetId ? document.getElementById(targetId) : null;
        if (!input) return;
        var showing = input.getAttribute("type") === "text";
        input.setAttribute("type", showing ? "password" : "text");
        btn.textContent = showing ? "Show" : "Hide";
        btn.setAttribute("aria-pressed", showing ? "false" : "true");
      });
    });
  }

  function apiPost(url, payload) {
    return fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify(payload || {})
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { ok: res.ok, status: res.status, data: data };
      });
    });
  }

  function apiSession() {
    return fetch("/api/progress-auth/session", {
      method: "GET",
      credentials: "same-origin",
      headers: { "Accept": "application/json" }
    }).then(function (res) {
      return res.json().catch(function () { return { authenticated: false }; });
    }).catch(function () {
      return { authenticated: false };
    });
  }

  function initLogin() {
    var form = qs("[data-login-form]");
    if (!form) return;

    var statusEl = qs("[data-auth-status]");
    var submitBtn = qs("[data-submit-btn]", form);
    var emailInput = qs("#login-email", form);
    var pwInput = qs("#login-password", form);
    var params = new URLSearchParams(window.location.search);
    var nextPath = params.get("next") || "";

    // Check if already signed in
    apiSession().then(function (sess) {
      if (sess && sess.authenticated && sess.user) {
        var dest = (nextPath && nextPath.indexOf("/progress/") === 0) ? nextPath : (sess.user.home || "/progress/portal.html");
        setStatus(statusEl, "ok", "You are already signed in as " + sess.user.email + ". Opening your dashboard...");
        window.setTimeout(function () { window.location.assign(dest); }, 450);
      }
    });

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var email = (emailInput && emailInput.value || "").trim();
      var password = pwInput ? pwInput.value : "";

      if (!email || !password) {
        setStatus(statusEl, "err", "Please enter both your on-file email address and password.");
        return;
      }

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Signing in...";
      }
      setStatus(statusEl, "info", "Checking your credentials...");

      apiPost("/api/progress-auth/login", { email: email, password: password, next: nextPath })
        .then(function (res) {
          if (res.ok && res.data && res.data.ok) {
            setStatus(statusEl, "ok", "Signed in. Redirecting to your dashboard...");
            window.location.assign(res.data.redirect || "/progress/portal.html");
            return;
          }
          setStatus(statusEl, "err", (res.data && res.data.error) || "Sign-in failed. Please try again.");
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = "Sign in";
          }
        })
        .catch(function () {
          setStatus(statusEl, "err", "Network error while signing in. Please try again.");
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = "Sign in";
          }
        });
    });
  }

  function initReset() {
    var reqSection = qs("[data-reset-request-section]");
    var confirmSection = qs("[data-reset-confirm-section]");
    if (!reqSection || !confirmSection) return;

    var statusEl = qs("[data-auth-status]");
    var params = new URLSearchParams(window.location.search);
    var token = (params.get("token") || "").trim();

    if (token) {
      // Remove token from address bar immediately to avoid leaking it in history/screenshots
      if (window.history && window.history.replaceState) {
        window.history.replaceState({}, document.title, "/progress/reset.html");
      }
      reqSection.classList.add("is-hidden");
      confirmSection.classList.remove("is-hidden");

      var confirmForm = qs("[data-reset-confirm-form]");
      var pw1 = qs("#new-password", confirmForm);
      var pw2 = qs("#confirm-password", confirmForm);
      var strengthHint = qs("[data-pw-strength]");
      var submitBtn = qs("[data-submit-btn]", confirmForm);
      var doneActions = qs("[data-reset-done-actions]");

      function updateHint() {
        if (!strengthHint || !pw1) return;
        var val = pw1.value || "";
        strengthHint.classList.remove("ok", "warn");
        if (!val) {
          strengthHint.textContent = "Minimum 10 characters. A passphrase of 3 or 4 words works great.";
        } else if (val.length < 10) {
          strengthHint.classList.add("warn");
          strengthHint.textContent = (10 - val.length) + " more character(s) needed (minimum 10).";
        } else {
          strengthHint.classList.add("ok");
          strengthHint.textContent = "Good length (" + val.length + " characters).";
        }
      }

      if (pw1) pw1.addEventListener("input", updateHint);

      confirmForm.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var p1 = pw1 ? pw1.value : "";
        var p2 = pw2 ? pw2.value : "";

        if (p1.length < 10) {
          setStatus(statusEl, "err", "Password must be at least 10 characters long.");
          return;
        }
        if (p1 !== p2) {
          setStatus(statusEl, "err", "Passwords do not match. Please re-enter both fields.");
          return;
        }

        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.textContent = "Saving password...";
        }
        setStatus(statusEl, "info", "Saving your new password...");

        apiPost("/api/progress-auth/confirm-reset", { token: token, password: p1 })
          .then(function (res) {
            if (res.ok && res.data && res.data.ok) {
              setStatus(statusEl, "ok", res.data.message || "Your password has been saved.");
              confirmForm.classList.add("is-hidden");
              if (doneActions) doneActions.classList.remove("is-hidden");
              return;
            }
            setStatus(statusEl, "err", (res.data && res.data.error) || "Could not reset password.");
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.textContent = "Save new password";
            }
          })
          .catch(function () {
            setStatus(statusEl, "err", "Network error while saving password. Please try again.");
            if (submitBtn) {
              submitBtn.disabled = false;
              submitBtn.textContent = "Save new password";
            }
          });
      });
      return;
    }

    // Request reset link mode
    var reqForm = qs("[data-reset-request-form]");
    var emailInput = qs("#reset-email", reqForm);
    var reqBtn = qs("[data-submit-btn]", reqForm);

    reqForm.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var email = (emailInput && emailInput.value || "").trim();
      if (!email || email.indexOf("@") === -1) {
        setStatus(statusEl, "err", "Please enter a valid email address.");
        return;
      }

      if (reqBtn) {
        reqBtn.disabled = true;
        reqBtn.textContent = "Sending link...";
      }
      setStatus(statusEl, "info", "Processing your request...");

      apiPost("/api/progress-auth/request-reset", { email: email })
        .then(function (res) {
          if (res.ok && res.data && res.data.ok) {
            setStatus(statusEl, "ok", res.data.message || "If that email is on file with Inner Turn, we have sent a reset link.");
            if (emailInput) emailInput.value = "";
          } else {
            setStatus(statusEl, "err", (res.data && res.data.error) || "Could not send reset link.");
          }
          if (reqBtn) {
            reqBtn.disabled = false;
            reqBtn.textContent = "Email me a reset link";
          }
        })
        .catch(function () {
          setStatus(statusEl, "err", "Network error. Please try again.");
          if (reqBtn) {
            reqBtn.disabled = false;
            reqBtn.textContent = "Email me a reset link";
          }
        });
    });
  }

  function initPortal() {
    var root = qs("[data-portal-root]");
    if (!root) return;

    var statusEl = qs("[data-auth-status]");
    var nameEl = qs("[data-portal-name]");
    var companyEl = qs("[data-portal-company]");
    var roleEl = qs("[data-portal-role]");
    var emailEl = qs("[data-portal-email]");
    var adminLinkEl = qs("[data-portal-admin-link]");
    var kpiGridEl = qs("[data-portal-kpis]");
    var listEl = qs("[data-portal-list]");
    var emptyEl = qs("[data-portal-empty]");
    var emptyManagerEl = qs("[data-portal-empty-manager]");
    var signoutBtn = qs("[data-signout-btn]");

    if (signoutBtn) {
      signoutBtn.addEventListener("click", function () {
        signoutBtn.disabled = true;
        signoutBtn.textContent = "Signing out...";
        apiPost("/api/progress-auth/logout", {}).then(function () {
          window.location.assign("/progress/login.html");
        }).catch(function () {
          window.location.assign("/progress/login.html");
        });
      });
    }

    function activateTab(tabName, updateHash) {
      var tabs = qsa("[data-portal-tab]", root);
      var panels = qsa("[data-portal-panel]", root);
      var targetTab = qs('[data-portal-tab="' + tabName + '"]', root);
      if (!targetTab || targetTab.classList.contains("is-hidden")) {
        tabName = "overview";
      }

      tabs.forEach(function (btn) {
        var active = btn.getAttribute("data-portal-tab") === tabName;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-selected", active ? "true" : "false");
        btn.setAttribute("tabindex", active ? "0" : "-1");
      });
      panels.forEach(function (panel) {
        var active = panel.getAttribute("data-portal-panel") === tabName;
        panel.classList.toggle("is-hidden", !active);
      });

      if (updateHash) {
        var nextHash = "#" + tabName;
        if (window.location.hash !== nextHash) {
          try {
            window.history.replaceState(null, "", nextHash);
          } catch (e) {
            window.location.hash = nextHash;
          }
        }
      }
    }

    function tabFromHash() {
      var h = (window.location.hash || "").replace(/^#/, "").toLowerCase();
      if (h === "profile" || h === "security" || h === "availability" || h === "request-turn" || h === "overview") {
        return h;
      }
      return "overview";
    }

    qsa("[data-portal-tab]", root).forEach(function (btn) {
      btn.addEventListener("click", function () {
        activateTab(btn.getAttribute("data-portal-tab"), true);
      });
      btn.addEventListener("keydown", function (ev) {
        if (ev.key !== "ArrowRight" && ev.key !== "ArrowLeft") return;
        var visibleTabs = qsa("[data-portal-tab]", root).filter(function (b) { return !b.classList.contains("is-hidden"); });
        var idx = visibleTabs.indexOf(btn);
        if (idx === -1) return;
        ev.preventDefault();
        var nextIdx = ev.key === "ArrowRight"
          ? (idx + 1) % visibleTabs.length
          : (idx - 1 + visibleTabs.length) % visibleTabs.length;
        var nextBtn = visibleTabs[nextIdx];
        nextBtn.focus();
        activateTab(nextBtn.getAttribute("data-portal-tab"), true);
      });
    });

    window.addEventListener("hashchange", function () {
      activateTab(tabFromHash(), false);
    });

    function buildKpiCard(label, value, note, href) {
      var el = document.createElement(href ? "a" : "div");
      el.className = "portal-kpi-card" + (href ? " is-link" : "");
      if (href) el.setAttribute("href", href);
      var lbl = document.createElement("span");
      lbl.className = "portal-kpi-label";
      lbl.textContent = label;
      var val = document.createElement("strong");
      val.className = "portal-kpi-value";
      val.textContent = String(value);
      var sub = document.createElement("span");
      sub.className = "portal-kpi-note";
      sub.textContent = note;
      el.appendChild(lbl);
      el.appendChild(val);
      el.appendChild(sub);
      return el;
    }

    function renderRoleKpis(u, turns) {
      if (!kpiGridEl) return;
      kpiGridEl.textContent = "";
      var list = Array.isArray(turns) ? turns : [];
      var upcoming = list.filter(function (t) { return !t.isPast; });
      var complete = list.filter(function (t) { return t.status === "Complete"; });
      var dashCount = Array.isArray(u.dashboards) ? u.dashboards.length : 0;

      if (u.role === "admin") {
        var pendingOffer = list.filter(function (t) { return t.acceptanceStatus === "Offered"; }).length;
        kpiGridEl.appendChild(buildKpiCard("Active Turns", upcoming.length, list.length + " total tracked", "/progress/view.html"));
        kpiGridEl.appendChild(buildKpiCard("Completed", complete.length, "Photo packs & reports", "/progress/view.html"));
        kpiGridEl.appendChild(buildKpiCard("Awaiting Offer", pendingOffer, "Cleaner confirmation", "/progress/on-file.html"));
        kpiGridEl.appendChild(buildKpiCard("Desk Directory", "Open", "Managers, cleaners & payouts", "/progress/on-file.html"));
      } else if (u.role === "manager") {
        var inProgress = upcoming.filter(function (t) { return t.status === "Started"; }).length;
        kpiGridEl.appendChild(buildKpiCard("Upcoming Turns", upcoming.length, inProgress ? inProgress + " in progress now" : "Confirmed on schedule", "/progress/view.html"));
        kpiGridEl.appendChild(buildKpiCard("Guest-Ready", complete.length, "Completed with turn report", "/progress/view.html"));
        kpiGridEl.appendChild(buildKpiCard("Dashboards", dashCount, "Assigned to your account"));
        kpiGridEl.appendChild(buildKpiCard("Need a Turn?", "Request", "Log an overflow changeover", "#request-turn"));
      } else {
        var offered = list.filter(function (t) { return t.acceptanceStatus === "Offered"; }).length;
        var paidCount = list.filter(function (t) { return t.payoutStatus === "Paid"; }).length;
        var pendingPay = list.filter(function (t) { return t.payoutStatus && t.payoutStatus !== "Paid"; }).length;
        kpiGridEl.appendChild(buildKpiCard("Upcoming Turns", upcoming.length, "Assigned to your account", "/progress/view.html"));
        kpiGridEl.appendChild(buildKpiCard("Action Needed", offered, offered ? "Accept or decline below" : "All offers answered"));
        kpiGridEl.appendChild(buildKpiCard("Payouts", paidCount + " paid", pendingPay ? pendingPay + " pending / scheduled" : "Up to date"));
        kpiGridEl.appendChild(buildKpiCard("Availability", "Update", "Set days & suburbs", "#availability"));
      }
    }

    apiSession().then(function (sess) {
      if (!sess || !sess.authenticated || !sess.user) {
        window.location.assign("/progress/login.html?next=%2Fprogress%2Fportal.html");
        return;
      }
      var u = sess.user;
      var displayName = u.displayName || u.name || u.email;
      var roleLabel = u.role === "admin" ? "Desk Admin" : u.role === "manager" ? "Verified Manager" : "Verified Cleaner";

      if (nameEl) nameEl.textContent = "Welcome back, " + displayName;
      if (companyEl) companyEl.textContent = u.company || "Inner Turn";
      if (roleEl) roleEl.textContent = roleLabel;
      if (emailEl) emailEl.textContent = u.email;
      if (adminLinkEl && u.role === "admin") adminLinkEl.classList.remove("is-hidden");

      // Show role-specific tabs
      if (u.role === "cleaner") {
        var avTab = qs('[data-portal-tab="availability"]', root);
        if (avTab) avTab.classList.remove("is-hidden");
      }
      if (u.role === "manager") {
        var reqTab = qs('[data-portal-tab="request-turn"]', root);
        if (reqTab) reqTab.classList.remove("is-hidden");
      }

      // Activate initial tab from URL hash
      activateTab(tabFromHash(), false);

      // Render initial KPIs before turns finish loading
      renderRoleKpis(u, []);

      // ---------- Profile & Settings tab ----------
      var profForm = qs("[data-profile-form]", root);
      var profStatus = qs("[data-profile-status]", root);
      var profUpdated = qs("[data-profile-updated]", root);
      var profSaveBtn = qs("[data-profile-save-btn]", root);
      var lockedEmail = qs("[data-profile-locked-email]", root);
      var lockedRole = qs("[data-profile-locked-role]", root);
      if (lockedEmail) lockedEmail.textContent = u.email;
      if (lockedRole) lockedRole.textContent = roleLabel;

      function fillProfileForm(p) {
        if (!profForm || !p) return;
        if (profForm.elements.displayName) profForm.elements.displayName.value = p.displayName || "";
        if (profForm.elements.company) profForm.elements.company.value = p.company || "";
        if (profForm.elements.phone) profForm.elements.phone.value = p.phone || "";
        if (profForm.elements.preferredContact) profForm.elements.preferredContact.value = p.preferredContact || "email";
        if (profForm.elements.suburbs) profForm.elements.suburbs.value = p.suburbs || "";
        if (profForm.elements.notes) profForm.elements.notes.value = p.notes || "";
        if (profUpdated) {
          profUpdated.textContent = p.updatedAtAedt ? ("Updated " + p.updatedAtAedt) : "Not updated yet";
        }
      }

      if (profForm) {
        fetch("/api/progress/profile", {
          method: "GET",
          credentials: "same-origin",
          headers: { "Accept": "application/json" }
        })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (pdata) {
            if (pdata && pdata.ok && pdata.profile) {
              fillProfileForm(pdata.profile);
            }
          })
          .catch(function () {});

        profForm.addEventListener("submit", function (ev) {
          ev.preventDefault();
          var payload = {
            displayName: profForm.elements.displayName ? profForm.elements.displayName.value.trim() : "",
            company: profForm.elements.company ? profForm.elements.company.value.trim() : "",
            phone: profForm.elements.phone ? profForm.elements.phone.value.trim() : "",
            preferredContact: profForm.elements.preferredContact ? profForm.elements.preferredContact.value : "email",
            suburbs: profForm.elements.suburbs ? profForm.elements.suburbs.value.trim() : "",
            notes: profForm.elements.notes ? profForm.elements.notes.value.trim() : ""
          };

          if (!payload.displayName) {
            setStatus(profStatus, "err", "Display name is required.");
            return;
          }

          if (profSaveBtn) {
            profSaveBtn.disabled = true;
            profSaveBtn.textContent = "Saving...";
          }
          setStatus(profStatus, "info", "Saving your profile settings...");

          fetch("/api/progress/profile", {
            method: "PUT",
            credentials: "same-origin",
            headers: { "Content-Type": "application/json", "Accept": "application/json" },
            body: JSON.stringify(payload)
          })
            .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, data: d }; }); })
            .then(function (res) {
              if (profSaveBtn) {
                profSaveBtn.disabled = false;
                profSaveBtn.textContent = "Save Profile Settings";
              }
              if (!res.ok || !res.data || !res.data.ok || !res.data.profile) {
                setStatus(profStatus, "err", (res.data && res.data.error) || "Could not save profile settings.");
                return;
              }
              var saved = res.data.profile;
              fillProfileForm(saved);
              if (nameEl) nameEl.textContent = "Welcome back, " + (saved.displayName || u.email);
              if (companyEl) companyEl.textContent = saved.company || "Inner Turn";
              if (window.InnerTurnProfileMenu && typeof window.InnerTurnProfileMenu.update === "function") {
                window.InnerTurnProfileMenu.update(saved);
              }
              setStatus(
                profStatus,
                "ok",
                "Profile saved" + (saved.updatedAtAedt ? " (" + saved.updatedAtAedt + ")." : ".")
              );
            })
            .catch(function () {
              if (profSaveBtn) {
                profSaveBtn.disabled = false;
                profSaveBtn.textContent = "Save Profile Settings";
              }
              setStatus(profStatus, "err", "Network error while saving profile. Please try again.");
            });
        });
      }

      // ---------- Turns list ----------
      function renderPortalTurns(role, turns) {
        renderRoleKpis(u, turns);
        var wrap = qs("[data-portal-turns]");
        var upBox = qs("[data-portal-upcoming]");
        var pastBox = qs("[data-portal-past]");
        var headTitle = qs("[data-portal-turns-title]");
        if (!wrap || !upBox || !pastBox || !turns || !turns.length) return;

        wrap.classList.remove("is-hidden");
        if (headTitle) {
          headTitle.textContent = role === "cleaner"
            ? "Your Assigned Turns & Payout Status"
            : role === "manager"
              ? "Your Confirmed Turns (Live Status)"
              : "All Live Turns (Desk Summary)";
        }

        var upcoming = turns.filter(function (t) { return !t.isPast; });
        var past = turns.filter(function (t) { return t.isPast; });

        function fillGroup(container, heading, arr) {
          container.textContent = "";
          if (!arr.length) return;
          var h3 = document.createElement("h3");
          h3.textContent = heading + " (" + arr.length + ")";
          container.appendChild(h3);

          arr.forEach(function (t) {
            var card = document.createElement("div");
            card.className = "portal-turn-card";
            card.setAttribute("data-turn-id", t.id);

            var top = document.createElement("div");
            top.className = "portal-turn-top";
            var prop = document.createElement("strong");
            prop.textContent = t.property + " · " + (t.date || "");

            var badges = document.createElement("div");
            badges.className = "live-row";
            var stPill = document.createElement("span");
            stPill.className = "live-status-pill" +
              (t.status === "Started" ? " is-started" : t.status === "Complete" ? " is-complete" : "");
            stPill.textContent = t.status || "Scheduled";
            badges.appendChild(stPill);

            if ((role === "cleaner" || role === "admin") && t.acceptanceStatus) {
              var accPill = document.createElement("span");
              accPill.className = "acc-pill" +
                (t.acceptanceStatus === "Accepted" ? " is-accepted" : t.acceptanceStatus === "Declined" ? " is-declined" : " is-offered");
              accPill.textContent = "Offer: " + t.acceptanceStatus;
              badges.appendChild(accPill);
            }

            if ((role === "cleaner" || role === "admin") && t.payoutStatus) {
              var payPill = document.createElement("span");
              payPill.className = "payout-pill" +
                (t.payoutStatus === "Paid" ? " is-paid" : t.payoutStatus === "Scheduled" ? " is-scheduled" : "");
              payPill.textContent = "Payout: " + t.payoutStatus + (t.payoutRef ? " · " + t.payoutRef : "");
              badges.appendChild(payPill);
            }

            top.appendChild(prop);
            top.appendChild(badges);
            card.appendChild(top);

            var meta = document.createElement("div");
            meta.className = "portal-turn-meta";

            var winSpan = document.createElement("span");
            winSpan.textContent = "Window: " + (t.window || "Any time");
            meta.appendChild(winSpan);

            var phSpan = document.createElement("span");
            var phCount = Number(t.photoCount || 0);
            phSpan.textContent = "Photos: " + phCount;
            meta.appendChild(phSpan);

            if (role === "cleaner") {
              var clPay = document.createElement("span");
              clPay.textContent = "Agreed pay: " + (t.cleanerPayLabel || "As agreed");
              meta.appendChild(clPay);
            } else if (role === "manager") {
              var clRate = document.createElement("span");
              clRate.textContent = "Card rate: " + (t.clientRateLabel || "Quote");
              meta.appendChild(clRate);
            } else {
              var bothSpan = document.createElement("span");
              bothSpan.textContent = "Client: " + (t.clientRateLabel || "—") + " · Cleaner: " + (t.cleanerPayLabel || "—");
              meta.appendChild(bothSpan);
            }

            card.appendChild(meta);

            if (role === "cleaner") {
              var accBar = document.createElement("div");
              accBar.className = "live-controls acc-controls";

              var noteIn = document.createElement("input");
              noteIn.type = "text";
              noteIn.className = "live-note-input";
              noteIn.maxLength = 200;
              noteIn.placeholder = "Optional note for desk";
              noteIn.value = t.acceptanceNote || "";

              var accMsg = document.createElement("span");
              accMsg.className = "live-msg";

              ["Accepted", "Declined"].forEach(function (accSt) {
                var btn = document.createElement("button");
                btn.type = "button";
                btn.className = "live-btn" +
                  (t.acceptanceStatus === accSt ? (accSt === "Declined" ? " is-danger-active" : " is-active") : "");
                btn.textContent = accSt === "Accepted" ? "Accept turn" : "Decline turn";
                btn.addEventListener("click", function () {
                  btn.disabled = true;
                  accMsg.classList.remove("is-err");
                  accMsg.textContent = "Saving...";
                  apiPost("/api/progress/turn-status", {
                    turnId: t.id,
                    action: "acceptance",
                    acceptanceStatus: accSt,
                    note: noteIn.value.trim()
                  }).then(function (res) {
                    btn.disabled = false;
                    if (!res.ok || !res.data || !res.data.ok) {
                      accMsg.classList.add("is-err");
                      accMsg.textContent = (res.data && res.data.error) || "Could not save.";
                      return;
                    }
                    var updatedTurns = turns.map(function (x) { return x.id === t.id ? res.data.turn : x; });
                    renderPortalTurns(role, updatedTurns);
                  }).catch(function () {
                    btn.disabled = false;
                    accMsg.classList.add("is-err");
                    accMsg.textContent = "Network error.";
                  });
                });
                accBar.appendChild(btn);
              });

              accBar.appendChild(noteIn);
              accBar.appendChild(accMsg);
              card.appendChild(accBar);
            }

            var actionsRow = document.createElement("div");
            actionsRow.className = "portal-turn-actions";

            var cta = document.createElement("a");
            cta.className = "btn btn-primary turn-primary-cta";
            cta.href = role === "cleaner"
              ? (t.cleanerSheetPath || "/progress/view.html")
              : "/progress/view.html";
            cta.textContent = role === "cleaner"
              ? (t.status === "Started" ? "Continue turn" : t.status === "Complete" ? "View turn" : "Open turn")
              : "Open turn";
            actionsRow.appendChild(cta);

            if (role === "manager" || role === "admin") {
              var reportCta = document.createElement("a");
              reportCta.className = "btn turn-report-link";
              reportCta.href = "/progress/report.html?turn=" + encodeURIComponent(t.id);
              reportCta.textContent = "Open Turn Report";
              actionsRow.appendChild(reportCta);
            }

            card.appendChild(actionsRow);
            container.appendChild(card);
          });
        }

        fillGroup(upBox, "Upcoming Turns", upcoming);
        fillGroup(pastBox, "Past / Completed Turns", past);
      }

      fetch("/api/progress/turns", { method: "GET", credentials: "same-origin", headers: { "Accept": "application/json" } })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (tdata) {
          if (tdata && tdata.ok && Array.isArray(tdata.turns) && tdata.turns.length) {
            renderPortalTurns(u.role, tdata.turns);
            if (emptyEl) emptyEl.classList.add("is-hidden");
            if (emptyManagerEl) emptyManagerEl.classList.add("is-hidden");
          }
        })
        .catch(function () {});

      if (u.role === "cleaner") {
        var availForm = qs("[data-avail-form]");
        var availMsg = qs("[data-avail-msg]");
        var availUpdated = qs("[data-avail-updated]");
        var availBtn = qs("[data-avail-submit]");
        if (availForm) {
          fetch("/api/progress/availability", { method: "GET", credentials: "same-origin", headers: { "Accept": "application/json" } })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (adata) {
              if (!adata || !adata.ok || !adata.availability) return;
              var av = adata.availability;
              var daySet = {};
              (av.days || []).forEach(function (d) { daySet[d] = true; });
              Array.prototype.slice.call(availForm.querySelectorAll('input[name="days"]')).forEach(function (cb) {
                cb.checked = !!daySet[cb.value];
              });
              if (availForm.elements.suburbs) availForm.elements.suburbs.value = av.suburbs || "";
              if (availForm.elements.window) availForm.elements.window.value = av.window || "";
              if (availForm.elements.notes) availForm.elements.notes.value = av.notes || "";
              if (availUpdated) {
                availUpdated.textContent = av.updatedAtAedt ? ("Updated " + av.updatedAtAedt) : "Not saved yet";
              }
            }).catch(function () {});

          availForm.addEventListener("submit", function (ev) {
            ev.preventDefault();
            var days = Array.prototype.slice.call(availForm.querySelectorAll('input[name="days"]:checked'))
              .map(function (cb) { return cb.value; });
            if (availBtn) availBtn.disabled = true;
            if (availMsg) { availMsg.classList.remove("is-err"); availMsg.textContent = "Saving availability..."; }
            fetch("/api/progress/availability", {
              method: "PUT",
              credentials: "same-origin",
              headers: { "Content-Type": "application/json", "Accept": "application/json" },
              body: JSON.stringify({
                days: days,
                suburbs: availForm.elements.suburbs ? availForm.elements.suburbs.value.trim() : "",
                window: availForm.elements.window ? availForm.elements.window.value.trim() : "",
                notes: availForm.elements.notes ? availForm.elements.notes.value.trim() : ""
              })
            }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, data: d }; }); })
              .then(function (res) {
                if (availBtn) availBtn.disabled = false;
                if (!res.ok || !res.data || !res.data.ok) {
                  if (availMsg) { availMsg.classList.add("is-err"); availMsg.textContent = (res.data && res.data.error) || "Could not save availability."; }
                  return;
                }
                if (availMsg) availMsg.textContent = "Availability saved for Inner Turn desk.";
                if (availUpdated && res.data.availability && res.data.availability.updatedAtAedt) {
                  availUpdated.textContent = "Updated " + res.data.availability.updatedAtAedt;
                }
              }).catch(function () {
                if (availBtn) availBtn.disabled = false;
                if (availMsg) { availMsg.classList.add("is-err"); availMsg.textContent = "Network error saving availability."; }
              });
          });
        }
      }

      if (u.role === "manager" && window.InnerTurnLive && window.InnerTurnLive.buildNewTurnRequestCard) {
        var mgrReqWrap = qs("[data-portal-new-turn]");
        if (mgrReqWrap) {
          mgrReqWrap.textContent = "";
          mgrReqWrap.appendChild(window.InnerTurnLive.buildNewTurnRequestCard());
        }
      }

      var items = Array.isArray(u.dashboards) ? u.dashboards : [];
      if (items.length === 0) {
        if (listEl) listEl.classList.add("is-hidden");
        if (u.role === "manager" && emptyManagerEl) {
          emptyManagerEl.classList.remove("is-hidden");
        } else if (emptyEl) {
          emptyEl.classList.remove("is-hidden");
        }
        setStatus(statusEl, "", "");
        return;
      }

      if (listEl) {
        listEl.textContent = "";
        items.forEach(function (d) {
          var a = document.createElement("a");
          a.className = "portal-item";
          a.setAttribute("href", d.path);

          var left = document.createElement("div");
          var t = document.createElement("div");
          t.className = "portal-item-title";
          t.textContent = d.title;
          var n = document.createElement("div");
          n.className = "portal-item-note";
          n.textContent = d.note || "";
          left.appendChild(t);
          left.appendChild(n);

          var cta = document.createElement("span");
          cta.className = "btn btn-primary";
          cta.textContent = "Open";

          a.appendChild(left);
          a.appendChild(cta);
          listEl.appendChild(a);
        });
      }
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    wirePasswordToggles();
    initLogin();
    initReset();
    initPortal();
  });
})();
