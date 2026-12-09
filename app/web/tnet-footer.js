/* The TNet footer: the same file in every TNet tool (free tools from Transformaiton.net).
   It runs "UPDATE TO LATEST": a quiet look at GitHub shortly after the app opens (and once a day) lights the
   button up when a newer version is out; a click checks now and offers the update (tnet.js does the work).
   Inside Claude (the artifact) and in the developer preview there is no window.tnetUpdate, so the button stays hidden. */
(() => {
  'use strict';
  const btn = document.getElementById('tnetUpdate');
  const api = window.tnetUpdate;
  if (!btn) return;
  if (!api || typeof api.check !== 'function') { btn.hidden = true; return; }
  btn.hidden = false;
  const LABEL = 'UPDATE TO LATEST';
  let busy = false;
  const show = (s) => {
    const ready = !!(s && s.newer);
    btn.classList.toggle('ready', ready);
    btn.title = ready ? `Version ${s.latest} is ready (you have ${s.current}). Click to update.` : 'Check GitHub for a newer version';
  };
  async function check(manual) {
    if (busy) return;
    busy = true;
    if (manual) { btn.disabled = true; btn.textContent = 'CHECKING…'; }
    try {
      const s = await api.check(manual);
      if (s) show(s);
    } catch {
      // no answer: leave the button as it was
    } finally {
      btn.disabled = false;
      btn.textContent = LABEL;
      busy = false;
    }
  }
  btn.addEventListener('click', () => check(true));
  setTimeout(() => check(false), 15000);
  setInterval(() => check(false), 24 * 60 * 60 * 1000);
})();
