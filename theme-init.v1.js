/* Runs in <head> before first paint: sets data-theme so there is no light/dark flash.
   Stored choice wins; otherwise follow the system. External file so the CSP needs no change.
   js-motion is only added when the visitor has not asked for reduced motion, so reveal
   styles never hide content for those users, or when this script fails to run. */
(function () {
  var t = null;
  try { t = localStorage.getItem('it-theme'); } catch (e) {}
  if (t !== 'light' && t !== 'dark') {
    t = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.setAttribute('data-theme', t);
  document.documentElement.classList.add('has-js-nav');
  // Legacy pages: inner-turn.js injects the event bar at DOMContentLoaded unless it was
  // dismissed this session. Flag it now so CSS can hold its space (no layout shift).
  try {
    var p = (location.pathname.replace(/\.html$/, '') || '/').replace(/\/+$/, '') || '/';
    if (p !== '/' && p !== '/dash' && p !== '/login' && !sessionStorage.getItem('it-event-bar')) document.documentElement.classList.add('eb-pending');
  } catch (e) {}
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduce) document.documentElement.classList.add('js-motion');
})();
