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
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!reduce) document.documentElement.classList.add('js-motion');
})();
