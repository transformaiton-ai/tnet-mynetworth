/* Starts the app: draws the icons in the static page, unlocks sound on the first click, then boots. */
(() => {
  'use strict';
  document.querySelectorAll('[data-ico]').forEach((el) => { el.innerHTML = UI.ICON[el.dataset.ico] || ''; });
  const unlock = () => { try { Sound.unlock(); } catch {} };
  document.addEventListener('pointerdown', unlock, { once: true });
  document.addEventListener('keydown', unlock, { once: true });
  App.boot();
})();
