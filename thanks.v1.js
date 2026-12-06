/* /thanks: show the "What happens next" list for the path the unified form came from
   (?from=quote|lot-pack|events|photo-pack|cleaners). inner-turn.js still handles the
   from=quote / from=cleaners lede swap. Without a known ?from nothing changes. */
(() => {
  'use strict';
  const from = (location.search.match(/[?&]from=([a-z-]+)/) || [])[1];
  const box = document.getElementById('thanks-next');
  if (!box || !from) return;
  const list = Array.from(box.querySelectorAll('[data-next]')).find((ol) => ol.dataset.next.split(' ').includes(from));
  if (!list) return;
  list.hidden = false;
  box.hidden = false;
  if (from === 'photo-pack') { const lead = document.getElementById('thanks-lead'); if (lead) lead.hidden = true; }
  if (from === 'photo-pack' || from === 'cleaners') document.getElementById('thanks-quote')?.remove();
})();
