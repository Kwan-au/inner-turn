/* Inner Turn — IndexedDB offline queue for cleaner checklist ticks, issue reports, and photos.
   CSP-safe. Queued items survive re-login. */
(function () {
  "use strict";

  var DB_NAME = "inner-turn-offline";
  var DB_VERSION = 1;
  var STORE = "queue";
  var dbPromise = null;
  var syncing = false;
  var badgeRoot = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) {
        reject(new Error("IndexedDB unavailable"));
        return;
      }
      var req = window.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: "id" });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error("IndexedDB open failed")); };
    });
    return dbPromise;
  }

  function withStore(mode, fn) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, mode);
        var store = tx.objectStore(STORE);
        var result = fn(store);
        tx.oncomplete = function () { resolve(result && result._value !== undefined ? result._value : result); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function listItems() {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, "readonly");
        var req = tx.objectStore(STORE).getAll();
        req.onsuccess = function () {
          var rows = Array.isArray(req.result) ? req.result : [];
          rows.sort(function (a, b) { return (a.createdAt || 0) - (b.createdAt || 0); });
          resolve(rows);
        };
        req.onerror = function () { reject(req.error); };
      });
    }).catch(function () { return []; });
  }

  function putItem(item) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).put(item);
        tx.oncomplete = function () { resolve(item); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function deleteItem(id) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, "readwrite");
        tx.objectStore(STORE).delete(id);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function ensureBadge() {
    if (badgeRoot) return badgeRoot;
    var host = document.querySelector("[data-offline-badge]");
    if (!host) {
      host = document.createElement("div");
      host.className = "offline-badge-wrap";
      host.setAttribute("data-offline-badge", "true");
      var header = document.querySelector(".topbar");
      if (header && header.parentNode) {
        header.parentNode.insertBefore(host, header.nextSibling);
      } else {
        var main = document.querySelector("main") || document.body;
        main.insertBefore(host, main.firstChild);
      }
    }
    var status = document.createElement("span");
    status.className = "offline-badge";
    status.setAttribute("data-offline-status", "true");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    var retry = document.createElement("button");
    retry.type = "button";
    retry.className = "live-btn offline-sync-btn";
    retry.setAttribute("data-offline-sync", "true");
    retry.textContent = "Sync now";
    retry.addEventListener("click", function () { drainQueue(true); });
    host.textContent = "";
    host.appendChild(status);
    host.appendChild(retry);
    badgeRoot = { host: host, status: status, retry: retry };
    return badgeRoot;
  }

  function setBadge(kind, text) {
    var ui = ensureBadge();
    ui.status.className = "offline-badge is-" + kind;
    ui.status.textContent = text;
    ui.retry.classList.toggle("is-hidden", kind === "synced" && navigator.onLine);
  }

  function refreshBadge(pendingCount, syncingNow) {
    if (syncingNow) {
      setBadge("syncing", "Syncing…");
      return;
    }
    if (!navigator.onLine) {
      setBadge("offline", pendingCount ? ("Offline — " + pendingCount + " item" + (pendingCount === 1 ? "" : "s") + " queued") : "Offline");
      return;
    }
    if (pendingCount) {
      setBadge("pending", pendingCount + " item" + (pendingCount === 1 ? "" : "s") + " queued");
      return;
    }
    setBadge("synced", "All synced");
  }

  function promptRelogin() {
    var next = encodeURIComponent(window.location.pathname + window.location.search);
    var ui = ensureBadge();
    ui.status.className = "offline-badge is-auth";
    ui.status.textContent = "Session expired — sign in to sync queued items";
    var link = ui.host.querySelector("[data-offline-login]");
    if (!link) {
      link = document.createElement("a");
      link.className = "btn";
      link.setAttribute("data-offline-login", "true");
      ui.host.appendChild(link);
    }
    link.href = "/progress/login.html?next=" + next;
    link.textContent = "Sign in";
  }

  function enqueue(item) {
    var row = {
      id: item.id || ("q-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8)),
      type: item.type,
      url: item.url,
      method: item.method || "POST",
      headers: item.headers || { "Content-Type": "application/json" },
      body: item.body || null,
      createdAt: Date.now()
    };
    return putItem(row).then(function () {
      return listItems();
    }).then(function (rows) {
      refreshBadge(rows.length, false);
      return row;
    });
  }

  function sendItem(item) {
    return fetch(item.url, {
      method: item.method,
      credentials: "same-origin",
      headers: Object.assign({ Accept: "application/json" }, item.headers || {}),
      body: item.body ? JSON.stringify(item.body) : undefined
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { ok: res.ok, status: res.status, data: data };
      });
    });
  }

  function drainQueue(manual) {
    if (syncing) return Promise.resolve();
    if (!navigator.onLine) {
      return listItems().then(function (rows) { refreshBadge(rows.length, false); });
    }
    syncing = true;
    refreshBadge(0, true);
    return listItems().then(function (rows) {
      var chain = Promise.resolve({ authFailed: false });
      rows.forEach(function (item) {
        chain = chain.then(function (state) {
          if (state.authFailed) return state;
          return sendItem(item).then(function (res) {
            if (res.status === 401) {
              promptRelogin();
              return { authFailed: true };
            }
            if (res.status === 403 && res.data && /cross-site|origin/i.test(String(res.data.error || ""))) {
              return state;
            }
            if (!res.ok && res.status >= 500) return state;
            if (!res.ok && res.status !== 400 && res.status !== 403 && res.status !== 404) return state;
            return deleteItem(item.id).then(function () { return state; });
          }).catch(function () {
            return state;
          });
        });
      });
      return chain;
    }).then(function () {
      syncing = false;
      return listItems();
    }).then(function (rows) {
      refreshBadge(rows.length, false);
      if (manual && rows.length === 0 && window.InnerTurnLive && typeof window.InnerTurnLive.reloadTurns === "function") {
        window.InnerTurnLive.reloadTurns();
      }
    }).catch(function () {
      syncing = false;
      return listItems().then(function (rows) { refreshBadge(rows.length, false); });
    });
  }

  function submitOrQueue(item) {
    if (!navigator.onLine) {
      return enqueue(item).then(function () {
        return { ok: false, queued: true, status: 0, data: { error: "Saved offline. Will sync when you are back online." } };
      });
    }
    return sendItem(item).then(function (res) {
      if (res.status === 401) {
        return enqueue(item).then(function () {
          promptRelogin();
          return { ok: false, queued: true, status: 401, data: { error: "Session expired. Queued until you sign in again." } };
        });
      }
      return res;
    }).catch(function () {
      return enqueue(item).then(function () {
        return { ok: false, queued: true, status: 0, data: { error: "Network dropped. Saved offline and queued." } };
      });
    });
  }

  function boot() {
    if (!document.querySelector("[data-live-panel], [data-dynamic-view], [data-sheet='cleaner'], [data-portal-root]")) {
      if (!/\/progress\//.test(window.location.pathname)) return;
    }
    ensureBadge();
    listItems().then(function (rows) { refreshBadge(rows.length, false); });
    drainQueue(false);
  }

  window.addEventListener("online", function () { drainQueue(false); });
  window.addEventListener("offline", function () {
    listItems().then(function (rows) { refreshBadge(rows.length, false); });
  });

  window.InnerTurnOffline = {
    enqueue: enqueue,
    drainQueue: drainQueue,
    submitOrQueue: submitOrQueue,
    listItems: listItems,
    refreshBadge: function () {
      return listItems().then(function (rows) { refreshBadge(rows.length, false); });
    }
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
