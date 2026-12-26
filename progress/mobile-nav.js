/* Inner Turn — thumb-first cleaner bottom action bar fallback on mobile viewports. CSP-safe.
   Defers to the unified portal bottom nav rendered by /progress/tracker.js so bars never overlap. */
(function () {
  "use strict";

  function hasUnifiedNav() {
    return !!(
      document.querySelector("[data-portal-bottom-nav]") ||
      document.querySelector('script[src*="/progress/tracker.js"]')
    );
  }

  function isCleanerPortalPage() {
    var path = window.location.pathname || "";
    return path === "/progress/portal.html" ||
      path === "/progress/view.html" ||
      path.indexOf("ricky") !== -1 ||
      path.indexOf("corey") !== -1 ||
      document.body.getAttribute("data-sheet") === "cleaner";
  }

  function signOut() {
    fetch("/api/progress-auth/logout", {
      method: "POST",
      credentials: "same-origin",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: "{}"
    }).finally(function () {
      window.location.assign("/progress/login.html");
    });
  }

  function buildNav() {
    if (hasUnifiedNav() || document.querySelector("[data-cleaner-bottom-nav]")) return;
    var nav = document.createElement("nav");
    nav.className = "cleaner-bottom-nav";
    nav.setAttribute("data-cleaner-bottom-nav", "true");
    nav.setAttribute("aria-label", "Cleaner shortcuts");

    var items = [
      { href: "/progress/view.html", label: "Turns" },
      { href: "/progress/portal.html#availability", label: "Availability" },
      { href: "/progress/portal.html#payouts", label: "Payouts" }
    ];
    items.forEach(function (item) {
      var a = document.createElement("a");
      a.className = "cleaner-bottom-link";
      a.href = item.href;
      a.textContent = item.label;
      nav.appendChild(a);
    });

    var out = document.createElement("button");
    out.type = "button";
    out.className = "cleaner-bottom-link";
    out.textContent = "Sign Out";
    out.addEventListener("click", signOut);
    nav.appendChild(out);
    document.body.appendChild(nav);
    document.body.classList.add("has-cleaner-bottom-nav");
  }

  function boot() {
    if (hasUnifiedNav() || !isCleanerPortalPage()) return;
    fetch("/api/progress-auth/session", {
      method: "GET",
      credentials: "same-origin",
      headers: { Accept: "application/json" }
    }).then(function (res) { return res.json().catch(function () { return {}; }); })
      .then(function (sess) {
        if (sess && sess.authenticated && sess.user && sess.user.role === "cleaner") {
          buildNav();
        }
      }).catch(function () {});
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
