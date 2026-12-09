/* TNet MyNetWorth inside Claude (a Claude artifact, or the app installed from it with "Install as app").
   Loaded only by the artifact build (tools/build-artifact.js), before host.js. It gives the page the same
   window.tnetApi that the desktop app's preload gives it, backed by Claude:
   - your data: saved privately in your own Claude account (db, under data/users/<you>), plus a copy in this browser
   - ALO's brain: Claude, on your own account (sample); PDFs are turned into text (or page pictures) first
   - the installed app: its icon, notifications for new records, an "Install app" button inside Claude
   Things the artifact can't do (no internet access from the page): Plaid and live prices. */
(() => {
  'use strict';
  const VERSION = '__VERSION__';
  const LOCAL = 'tnet-mynetworth:data';
  const HELP = 'https://www.transformaiton.net/tools/tnet-mynetworth';
  const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/';

  /* ------------------------------------------------------------ helpers -- */
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const timeout = (p, ms) => Promise.race([p, wait(ms).then(() => { throw Object.assign(new Error('timeout'), { code: 'timeout' }); })]);
  let claudeP = null;
  function whenClaude() {
    if (!claudeP) {
      claudeP = new Promise((resolve) => {
        let n = 0;
        const tick = () => {
          if (window.claude && typeof window.claude.use === 'function') return resolve(window.claude);
          if (++n > 100) return resolve(null); // about 10 s
          setTimeout(tick, 100);
        };
        tick();
      });
    }
    return claudeP;
  }
  async function use(name) {
    const c = await whenClaude();
    if (!c) return null;
    try { return await c.use(name); } catch { return null; }
  }
  const local = {
    read() { try { const j = JSON.parse(localStorage.getItem(LOCAL) || 'null'); return j && typeof j.text === 'string' ? j : null; } catch { return null; } },
    write(text, savedAt) { try { localStorage.setItem(LOCAL, JSON.stringify({ text, savedAt })); } catch {} },
  };
  const toast = (msg, kind) => { try { UI.toast(msg, kind ? { kind } : undefined); } catch {} };

  /* ----------------------------------------------------- data (Claude db) -- */
  // The data is one JSON text. It is stored in parts of at most ~240 KB (a db document holds 256 KiB),
  // in two alternating sets "a" and "b"; the head document says which set is complete, so a reader
  // never sees half of a save.
  const store = { state: 'starting', col: null, head: null, slot: null, ids: new Set(), lastText: null, savedAt: 0 };
  async function openStore() {
    const [db, user] = await Promise.all([use('db'), use('user')]);
    if (!db || !user) return false;
    const id = await user.id().catch(() => null);
    if (!id) return false;
    store.col = db.collection('data/users/' + id);
    store.head = store.col.doc('nw');
    return true;
  }
  function splitText(text) {
    const parts = [];
    const enc = new TextEncoder();
    let i = 0;
    while (i < text.length) {
      let n = Math.min(110000, text.length - i);
      while (n > 1000 && enc.encode(JSON.stringify(text.slice(i, i + n))).length > 240000) n = Math.floor(n * 0.7);
      parts.push(text.slice(i, i + n));
      i += n;
    }
    return parts.length ? parts : [''];
  }
  async function loadData() {
    const mine = local.read();
    let ok = false;
    try { ok = await timeout(openStore(), 12000); } catch {}
    if (!ok) {
      store.state = 'local';
      setTimeout(() => toast('Sign in to Claude to keep your data safe. For now it is kept in this browser only.', 'bad'), 1500);
      return { data: mine ? JSON.parse(mine.text) : null };
    }
    let snap;
    try { snap = await timeout(store.col.get(), 12000); } catch (e) {
      store.state = 'unreachable';
      setTimeout(() => toast('Your saved data can\'t be reached right now. Changes stay in this browser until it can.', 'bad'), 1500);
      return { data: mine ? JSON.parse(mine.text) : null };
    }
    const docs = new Map(snap.docs.filter((d) => d.exists).map((d) => [d.id, d.data()]));
    store.ids = new Set(docs.keys());
    store.state = 'cloud';
    const h = docs.get('nw');
    let text = null;
    if (h && h.parts > 0 && (h.slot === 'a' || h.slot === 'b')) {
      const parts = [];
      for (let i = 0; i < h.parts; i++) {
        const p = docs.get(`nw-${h.slot}-${i}`);
        if (!p || p.rev !== h.rev || typeof p.s !== 'string') { parts.length = 0; break; }
        parts.push(p.s);
      }
      if (parts.length === h.parts) { text = parts.join(''); store.slot = h.slot; store.lastText = text; store.savedAt = +h.savedAt || 0; }
    }
    // this browser holds a newer copy (saved while the cloud couldn't be reached): keep it and send it up
    if (mine && mine.text !== text && (+mine.savedAt || 0) > store.savedAt) {
      setTimeout(() => saveData(mine.text), 2000);
      return { data: JSON.parse(mine.text) };
    }
    if (text == null) return { data: mine ? JSON.parse(mine.text) : null };
    local.write(text, store.savedAt);
    return { data: JSON.parse(text) };
  }

  let pending = null, writing = false, cloudTimer = 0;
  function saveData(text) {
    if (typeof text !== 'string' || text.length < 2) throw new Error('nothing to save');
    const now = Date.now();
    local.write(text, now);
    if (store.state !== 'cloud') return true;
    pending = { text, savedAt: now };
    clearTimeout(cloudTimer);
    cloudTimer = setTimeout(flush, 1200); // one cloud save per pause in typing
    return true;
  }
  async function flush() {
    if (writing || !pending) return;
    writing = true;
    try {
      while (pending) {
        const { text, savedAt } = pending;
        pending = null;
        if (text === store.lastText) continue;
        await writeCloud(text, savedAt);
      }
    } catch (e) {
      if (e && (e.code === 'revoked' || e.code === 'not_granted' || e.code === 'invalid_argument')) {
        store.state = 'local';
        toast('Saving to your Claude account stopped. Your changes are kept in this browser.', 'bad');
      } else if (e && e.code === 'quota_exceeded') {
        toast('Your Claude storage for this app is full. Download a backup in Settings.', 'bad');
      } else {
        toast('Could not save to your Claude account: ' + ((e && e.message) || e), 'bad');
      }
    } finally { writing = false; }
  }
  async function writeCloud(text, savedAt) {
    const parts = splitText(text);
    const slot = store.slot === 'a' ? 'b' : 'a';
    const rev = Math.random().toString(36).slice(2, 10);
    for (let i = 0; i < parts.length; i++) {
      await store.col.doc(`nw-${slot}-${i}`).set({ rev, i, s: parts[i] });
      store.ids.add(`nw-${slot}-${i}`);
    }
    await store.head.set({ app: 'tnet-mynetworth', v: 1, slot, parts: parts.length, rev, savedAt });
    store.slot = slot; store.lastText = text; store.savedAt = savedAt;
    // parts of this set left over from a longer save
    for (const id of [...store.ids]) {
      const m = id.match(/^nw-([ab])-(\d+)$/);
      if (m && m[1] === slot && +m[2] >= parts.length) { await store.col.doc(id).delete().catch(() => {}); store.ids.delete(id); }
    }
  }
  window.addEventListener('pagehide', () => { if (pending) { clearTimeout(cloudTimer); flush(); } });

  /* ------------------------------------------------------ AI (Claude sample) -- */
  const b64bytes = (b64) => { const s = atob(b64); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
  const loadScript = (src) => new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('The PDF reader could not load. Try a screenshot of the statement instead.'));
    document.head.appendChild(s);
  });
  let pdfLib = null;
  async function pdfjs() {
    if (pdfLib) return pdfLib;
    await loadScript(PDFJS + 'pdf.min.js');
    await loadScript(PDFJS + 'pdf.worker.min.js'); // runs in this page: a page can't start a worker from another site
    pdfLib = window.pdfjsLib;
    if (!pdfLib) throw new Error('The PDF reader could not start.');
    return pdfLib;
  }
  /** A PDF's text, or pictures of its first pages when it is a scan with no text. */
  async function readPdf(bytes) {
    const lib = await pdfjs();
    const doc = await lib.getDocument({ data: bytes, isEvalSupported: false }).promise;
    let text = '';
    for (let n = 1; n <= Math.min(doc.numPages, 40); n++) {
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      text += `\n--- page ${n} ---\n` + tc.items.map((it) => (it.str || '') + (it.hasEOL ? '\n' : ' ')).join('');
    }
    if (text.replace(/\s|-+ page \d+ -+/g, '').length > 150) return { text, images: [] };
    const images = [];
    for (let n = 1; n <= Math.min(doc.numPages, 6); n++) {
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1.6 });
      const cv = document.createElement('canvas');
      cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height);
      await page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      images.push(await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.85)));
    }
    return { text: '', images };
  }
  const AI_ERRORS = {
    not_granted: 'Claude isn\'t allowed for this app yet. Use ALO again and choose Allow when Claude asks.',
    sampling_disabled: 'Claude isn\'t available for your account here.',
    rate_limited: 'Claude is busy or you reached your usage limit. Try again in a little while.',
    session_expired: 'Your Claude sign-in expired. Sign in again, then try once more.',
    prompt_too_large: 'That is too much for Claude at once. Try a shorter file or fewer pages.',
    image_rejected: 'Claude couldn\'t read that picture. Try a clearer photo or a screenshot.',
    images_unavailable: 'Pictures can\'t be sent to Claude from here. Try a CSV or PDF instead.',
    refused: 'Claude declined to read that. Try a different file.',
    empty_completion: 'Claude gave no answer. Try again with less at a time.',
  };
  let aiState = null; // 'claude' | 'none'
  async function aiStatus() {
    const s = await use('sample');
    aiState = s && aiState !== 'none' ? 'claude' : 'none';
    return { engine: aiState, claudeCode: null, hasKey: false, pref: 'auto', model: '', artifact: true };
  }
  async function aiRun(req) {
    const sample = await use('sample');
    if (!sample) throw new Error('ALO needs Claude: open TNet MyNetWorth inside Claude, signed in.');
    const limits = await sample.limits().catch(() => null);
    const docs = [], images = [];
    for (const f of (req && req.files) || []) {
      if (/^image\//.test(f.type)) images.push(new Blob([b64bytes(f.data)], { type: f.type }));
      else if (/pdf/i.test(f.type) || /\.pdf$/i.test(f.name || '')) {
        const r = await readPdf(b64bytes(f.data));
        if (r.text) docs.push(`Text of the file ${f.name || 'statement.pdf'}:\n${r.text}`);
        images.push(...r.images);
      } else docs.push(`The file ${f.name || 'file'}:\n${new TextDecoder().decode(b64bytes(f.data))}`);
    }
    if (images.length && !(limits && limits.images)) throw new Error(AI_ERRORS.images_unavailable);
    const max = (limits && limits.maxPromptBytes) || 262144;
    let extra = docs.join('\n\n');
    const head = `${req.system || ''}\n\n`, tail = `\n\n${req.prompt || ''}`;
    const room = max - new TextEncoder().encode(head + tail).length - 2000;
    if (extra.length > room) extra = extra.slice(0, Math.max(0, room)) + '\n[the rest of the file was cut off]';
    const input = head + (extra ? extra + '\n\n' : '') + tail.trim();
    const opts = { cache: false, modelTier: 'default' };
    if (images.length) opts.images = images.slice(0, (limits.images && limits.images.maxCount) || 5);
    try {
      const r = await sample(input, opts);
      return r.text;
    } catch (e) {
      const code = e && e.code;
      if (code === 'not_granted' || code === 'sampling_disabled') { aiState = 'none'; try { App.S.ai = { engine: 'none', artifact: true }; Flows.aiBadge(); } catch {} }
      throw new Error(AI_ERRORS[code] || 'Claude couldn\'t answer just now. Try again.');
    }
  }

  /* --------------------------------------------- installed app (desktop) -- */
  let desktop = null;
  async function iconUrl(size) {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = 'assets/icon.png'; });
    const c = document.createElement('canvas');
    c.width = c.height = size;
    c.getContext('2d').drawImage(img, 0, 0, size, size);
    return c.toDataURL('image/png');
  }
  function installBar(text, button, onClick) {
    const bar = document.getElementById('installBar');
    if (!bar) return;
    if (!text) { bar.hidden = true; return; }
    document.getElementById('installText').textContent = text;
    const b = document.getElementById('installBtn');
    b.hidden = !button; b.textContent = button || '';
    b.onclick = onClick || null;
    document.getElementById('installX').onclick = () => { bar.hidden = true; try { localStorage.setItem('tnet-mynetworth:installBar', String(Date.now())); } catch {} };
    bar.hidden = false;
  }
  async function offerInstall() {
    let st;
    try { st = await desktop.install.state(); } catch { return; }
    let quiet = 0;
    try { quiet = +localStorage.getItem('tnet-mynetworth:installBar') || 0; } catch {}
    if (Date.now() - quiet < 7 * 864e5) return;
    if (st === 'available') {
      installBar('Install TNet MyNetWorth as a desktop app: its own window and icon, and a notification at every new record.', 'Install app', async () => {
        let r;
        try { r = await desktop.install.request(); } catch { r = 'failed'; }
        if (r === 'installed') offerInstall();
        else if (r === 'failed') installBar('Couldn\'t install right now. Try "Install as app" in this artifact\'s menu.');
      });
    } else if (st === 'installed' && desktop.install.open) {
      installBar('TNet MyNetWorth is installed on this computer.', 'Open app', () => desktop.install.open().catch(() => {}));
    } else installBar(null);
  }
  async function runAsApp() {
    iconUrl(256).then((u) => desktop.app.dock.setIcon(u)).catch(() => {});
    try {
      if (!localStorage.getItem('tnet-mynetworth:placed')) {
        await desktop.window.place({ anchor: 'center', width: 1280, height: 820 });
        localStorage.setItem('tnet-mynetworth:placed', '1');
      }
    } catch {}
  }
  async function notify(title, body) {
    if (!desktop || !desktop.notification) return false;
    try {
      const st = await desktop.permissions.state('notifications');
      if (st === 'denied' || st === 'unavailable') return false;
      await desktop.notification.show({ body: `${title} ${body}`.slice(0, 300) });
      return true;
    } catch { return false; }
  }
  use('desktop').then((d) => {
    desktop = d;
    if (!d) return;
    if (d.window) runAsApp();
    else if (d.install) offerInstall();
  });

  /* ------------------------------------------------------------- bridge -- */
  function openLink(url) {
    if (!/^https:\/\//.test(String(url))) return false;
    const a = document.createElement('a');
    a.href = url; a.target = '_blank'; a.rel = 'noopener';
    document.body.appendChild(a); a.click(); a.remove();
    return true;
  }
  const desktopOnly = () => { throw new Error('Connecting a bank works in the desktop version of TNet MyNetWorth: ' + HELP); };
  const handlers = {
    'data:load': loadData,
    'data:save': saveData,
    'data:openFolder': async () => null,
    'ai:status': aiStatus,
    'ai:run': aiRun,
    'prices:quote': async () => ({}), // the page can't reach price sites from inside Claude
    'plaid:status': async () => ({ configured: false, unavailable: true, env: 'sandbox', items: [] }),
    'plaid:link': desktopOnly, 'plaid:sync': desktopOnly, 'plaid:remove': desktopOnly, 'plaid:setKeys': desktopOnly,
    'plaid:cancel': async () => true,
    'ai:setKey': async () => { throw new Error('Inside Claude, ALO uses your Claude account: no key needed.'); },
    'prefs:get': async () => ({}), 'prefs:set': async () => true,
    'open:external': async (url) => openLink(url),
    notify: async (title, body) => notify(title, body),
    // a backup file: Claude asks the viewer before it saves
    'file:save': async ({ filename, text }) => {
      const dl = await use('downloads');
      if (!dl) throw new Error('Downloads aren\'t available here.');
      try { await dl.save({ filename, data: new Blob([text], { type: 'application/json' }) }); } catch (e) {
        if (e && e.code === 'declined') return false;
        throw new Error((e && e.message) || 'The backup could not be saved.');
      }
      return true;
    },
  };
  const noop = () => {};
  window.tnetApi = {
    kind: 'claude',
    call: async (channel, ...args) => {
      const h = handlers[channel];
      if (!h) throw new Error('Not available inside Claude.');
      return h(...args);
    },
    win: {
      state: async () => ({ maximized: false, autostart: false, autostartLabel: '', version: VERSION }),
      setAutostart: async () => false,
      minimize: noop, maximize: noop, close: noop, onMaximized: noop,
      attention: () => { if (desktop && desktop.window) desktop.window.show().catch(() => {}); },
    },
    storage: () => store.state,
  };
})();
