/* Inner Turn — optional passkey (WebAuthn) helpers for /progress/.
   Native PublicKeyCredential only. CSP-safe: no inline handlers or styles. */
(function () {
  "use strict";

  function qs(sel, root) { return (root || document).querySelector(sel); }

  function passkeysSupported() {
    return !!(window.PublicKeyCredential && navigator.credentials && navigator.credentials.create && navigator.credentials.get);
  }

  function bufferToBase64Url(buffer) {
    var bytes = new Uint8Array(buffer);
    var binary = "";
    for (var i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  }

  function base64UrlToBuffer(value) {
    var str = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
    var pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
    var binary = atob(str + pad);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  function reviveCredentialDescriptors(list) {
    if (!Array.isArray(list)) return list;
    return list.map(function (item) {
      return {
        type: item.type || "public-key",
        id: typeof item.id === "string" ? base64UrlToBuffer(item.id) : item.id,
        transports: item.transports
      };
    });
  }

  function toCreationOptions(options) {
    if (window.PublicKeyCredential && typeof PublicKeyCredential.parseCreationOptionsFromJSON === "function") {
      return PublicKeyCredential.parseCreationOptionsFromJSON(options);
    }
    var next = Object.assign({}, options);
    next.challenge = base64UrlToBuffer(options.challenge);
    next.user = Object.assign({}, options.user, { id: base64UrlToBuffer(options.user.id) });
    if (options.excludeCredentials) next.excludeCredentials = reviveCredentialDescriptors(options.excludeCredentials);
    return next;
  }

  function toRequestOptions(options) {
    if (window.PublicKeyCredential && typeof PublicKeyCredential.parseRequestOptionsFromJSON === "function") {
      return PublicKeyCredential.parseRequestOptionsFromJSON(options);
    }
    var next = Object.assign({}, options);
    next.challenge = base64UrlToBuffer(options.challenge);
    if (options.allowCredentials) next.allowCredentials = reviveCredentialDescriptors(options.allowCredentials);
    return next;
  }

  function credentialToJSON(cred) {
    if (cred && typeof cred.toJSON === "function") return cred.toJSON();
    var response = cred.response || {};
    var json = {
      id: cred.id,
      rawId: bufferToBase64Url(cred.rawId),
      type: cred.type,
      authenticatorAttachment: cred.authenticatorAttachment || undefined,
      clientExtensionResults: cred.getClientExtensionResults ? cred.getClientExtensionResults() : {},
      response: {
        clientDataJSON: bufferToBase64Url(response.clientDataJSON)
      }
    };
    if (response.attestationObject) {
      json.response.attestationObject = bufferToBase64Url(response.attestationObject);
      if (typeof response.getTransports === "function") json.response.transports = response.getTransports();
    }
    if (response.authenticatorData) {
      json.response.authenticatorData = bufferToBase64Url(response.authenticatorData);
      json.response.signature = bufferToBase64Url(response.signature);
      json.response.userHandle = response.userHandle ? bufferToBase64Url(response.userHandle) : null;
    }
    return json;
  }

  function api(url, method, payload) {
    var init = {
      method: method,
      credentials: "same-origin",
      headers: { Accept: "application/json" }
    };
    if (payload !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(payload);
    }
    return fetch(url, init).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { ok: res.ok, status: res.status, data: data };
      });
    });
  }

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

  function formatWhen(iso) {
    if (!iso) return "Never used";
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    try {
      return d.toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" });
    } catch (e) {
      return iso;
    }
  }

  function initLoginPasskey() {
    var wrap = qs("[data-passkey-login]");
    var btn = qs("[data-passkey-login-btn]");
    if (!wrap || !btn) return;
    if (!passkeysSupported()) {
      wrap.classList.add("is-hidden");
      return;
    }
    wrap.classList.remove("is-hidden");

    var statusEl = qs("[data-auth-status]");
    var emailInput = qs("#login-email");
    var params = new URLSearchParams(window.location.search);
    var nextPath = params.get("next") || "";

    btn.addEventListener("click", function () {
      btn.disabled = true;
      btn.textContent = "Waiting for passkey...";
      setStatus(statusEl, "info", "Use Face ID, Touch ID, or your device passkey to sign in.");

      var email = emailInput && emailInput.value ? emailInput.value.trim() : "";
      api("/api/progress-auth/passkey-login-options", "POST", { email: email, next: nextPath })
        .then(function (res) {
          if (!res.ok || !res.data || !res.data.ok || !res.data.options) {
            throw new Error((res.data && res.data.error) || "Could not start passkey sign-in.");
          }
          return navigator.credentials.get({
            publicKey: toRequestOptions(res.data.options),
            mediation: "optional"
          }).then(function (cred) {
            if (!cred) throw new Error("Passkey sign-in was cancelled.");
            return api("/api/progress-auth/passkey-login-verify", "POST", {
              challengeToken: res.data.challengeToken,
              credential: credentialToJSON(cred),
              next: nextPath
            });
          });
        })
        .then(function (res) {
          if (res.ok && res.data && res.data.ok) {
            setStatus(statusEl, "ok", "Signed in with passkey. Redirecting...");
            window.location.assign(res.data.redirect || "/progress/portal.html");
            return;
          }
          throw new Error((res.data && res.data.error) || "Passkey sign-in failed.");
        })
        .catch(function (err) {
          var cancelled = err && (err.name === "NotAllowedError" || err.name === "AbortError");
          setStatus(statusEl, "err", cancelled
            ? "Passkey sign-in was cancelled. You can still use email and password."
            : ((err && err.message) || "Passkey sign-in failed. You can still use email and password."));
          btn.disabled = false;
          btn.textContent = "Sign in with Passkey (Face ID / Touch ID)";
        });
    });
  }

  function renderPasskeyList(listEl, emptyEl, passkeys, onRemove) {
    if (!listEl) return;
    listEl.textContent = "";
    var items = Array.isArray(passkeys) ? passkeys : [];
    if (emptyEl) emptyEl.classList.toggle("is-hidden", items.length > 0);
    items.forEach(function (item) {
      var row = document.createElement("div");
      row.className = "passkey-item";

      var meta = document.createElement("div");
      meta.className = "passkey-item-meta";
      var title = document.createElement("strong");
      title.textContent = item.label || "Passkey";
      var note = document.createElement("span");
      note.className = "passkey-item-note";
      note.textContent = "Added " + formatWhen(item.createdAt) + " · Last used " + (item.lastUsedAt ? formatWhen(item.lastUsedAt) : "never");
      meta.appendChild(title);
      meta.appendChild(note);

      var removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "btn passkey-remove-btn";
      removeBtn.textContent = "Remove";
      removeBtn.addEventListener("click", function () {
        onRemove(item, removeBtn);
      });

      row.appendChild(meta);
      row.appendChild(removeBtn);
      listEl.appendChild(row);
    });
  }

  function initPortalPasskeys() {
    var card = qs("[data-passkey-card]");
    if (!card) return;

    var unsupported = qs("[data-passkey-unsupported]");
    var manage = qs("[data-passkey-manage]");
    var statusEl = qs("[data-passkey-status]");
    var listEl = qs("[data-passkey-list]");
    var emptyEl = qs("[data-passkey-empty]");
    var form = qs("[data-passkey-register-form]");
    var labelInput = qs("#passkey-label");
    var submitBtn = qs("[data-passkey-register-btn]");

    if (!passkeysSupported()) {
      if (unsupported) unsupported.classList.remove("is-hidden");
      if (manage) manage.classList.add("is-hidden");
    } else {
      if (unsupported) unsupported.classList.add("is-hidden");
      if (manage) manage.classList.remove("is-hidden");
    }

    function loadList() {
      return api("/api/progress-auth/passkeys", "GET").then(function (res) {
        if (!res.ok || !res.data || !res.data.ok) {
          setStatus(statusEl, "err", (res.data && res.data.error) || "Could not load passkeys.");
          return;
        }
        renderPasskeyList(listEl, emptyEl, res.data.passkeys, function (item, btn) {
          btn.disabled = true;
          setStatus(statusEl, "info", "Removing passkey...");
          api("/api/progress-auth/passkeys", "DELETE", { id: item.id, action: "delete" })
            .then(function (del) {
              if (!del.ok || !del.data || !del.data.ok) {
                btn.disabled = false;
                setStatus(statusEl, "err", (del.data && del.data.error) || "Could not remove passkey.");
                return;
              }
              setStatus(statusEl, "ok", "Passkey removed.");
              return loadList();
            })
            .catch(function () {
              btn.disabled = false;
              setStatus(statusEl, "err", "Network error while removing passkey.");
            });
        });
      }).catch(function () {
        setStatus(statusEl, "err", "Network error while loading passkeys.");
      });
    }

    loadList();

    if (!form || !passkeysSupported()) return;

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = "Waiting for device...";
      }
      setStatus(statusEl, "info", "Follow the Face ID, Touch ID, or security-key prompt to add this passkey.");

      api("/api/progress-auth/passkey-register-options", "POST", {})
        .then(function (res) {
          if (!res.ok || !res.data || !res.data.ok || !res.data.options) {
            throw new Error((res.data && res.data.error) || "Could not start passkey registration.");
          }
          return navigator.credentials.create({ publicKey: toCreationOptions(res.data.options) })
            .then(function (cred) {
              if (!cred) throw new Error("Passkey registration was cancelled.");
              return api("/api/progress-auth/passkey-register-verify", "POST", {
                credential: credentialToJSON(cred),
                label: labelInput ? labelInput.value.trim() : ""
              });
            });
        })
        .then(function (res) {
          if (!res.ok || !res.data || !res.data.ok) {
            throw new Error((res.data && res.data.error) || "Could not save this passkey.");
          }
          if (labelInput) labelInput.value = "";
          setStatus(statusEl, "ok", "Passkey saved. You can use it next time you sign in.");
          return loadList();
        })
        .catch(function (err) {
          var cancelled = err && (err.name === "NotAllowedError" || err.name === "AbortError");
          setStatus(statusEl, "err", cancelled
            ? "Passkey registration was cancelled."
            : ((err && err.message) || "Could not register this passkey."));
        })
        .then(function () {
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = "Add a passkey";
          }
        });
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    initLoginPasskey();
    initPortalPasskeys();
  });
})();
