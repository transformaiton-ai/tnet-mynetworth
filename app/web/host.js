/* The page's link to the app: data file, ALO's AI, Plaid, prices, notifications and the window.
   In the desktop app it uses the preload bridge; inside Claude (the artifact) claude-host.js provides the same
   bridge; in the developer preview the same calls go over HTTP. */
const Host = (() => {
  'use strict';
  const api = window.tnetApi;
  const kind = api ? (api.kind || 'desktop') : 'preview';
  async function call(channel, ...args) {
    if (api) return api.call(channel, ...args);
    const r = await fetch('/api/call', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ channel, args }) });
    const j = await r.json();
    if (!j.ok) throw new Error(j.error || 'failed');
    return j.value;
  }
  const noop = () => {};
  const win = api ? api.win : {
    state: async () => ({ maximized: false, autostart: false, autostartLabel: 'Start with Windows', version: 'preview' }),
    setAutostart: async () => false, minimize: noop, maximize: noop, close: noop, attention: noop, onMaximized: noop,
  };
  // desktop: the TNet desktop app (Electron) · artifact: inside Claude · neither: the developer preview
  return { kind, desktop: kind === 'desktop', artifact: kind === 'claude', call, win };
})();
