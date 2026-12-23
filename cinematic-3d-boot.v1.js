/* Inner Turn cinematic 3D, boot (23 Dec 2026). Tiny loader added to public pages.
   Loads /cinematic-3d.v1.js only after window load + idle, only when motion is allowed
   (html.js-motion is set by theme-init unless prefers-reduced-motion), and never on the
   desk pages. Nothing here changes content: the page is complete without it. */
(function () {
  'use strict';
  var root = document.documentElement;
  var path = (location.pathname.replace(/\.html$/, '') || '/').replace(/\/+$/, '') || '/';
  if (path === '/app' || path === '/dash' || path === '/login') return;
  if (!root.classList.contains('js-motion')) return;
  if (!('WebGLRenderingContext' in window)) return;
  var conn = navigator.connection;
  if (conn && conn.saveData) return;
  function go() {
    var s = document.createElement('script');
    s.src = '/cinematic-3d.v1.js';
    s.type = 'module';
    document.body.appendChild(s);
  }
  function idle() {
    if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 2500 });
    else setTimeout(go, 900);
  }
  if (document.readyState === 'complete') idle();
  else window.addEventListener('load', idle, { once: true });
})();
