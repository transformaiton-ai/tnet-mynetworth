'use strict';
/*
 * Everything the page asks the app to do, as plain async handlers (main.js wires them to IPC).
 * Data lives in one JSON file in the app's data folder, with a daily backup.
 * Secrets (API key, Plaid keys and bank tokens) are kept apart and encrypted by the OS when possible.
 */
const fs = require('fs');
const path = require('path');
const ai = require('./ai');
const plaid = require('./plaid');
const prices = require('./prices');

// Links the app may open in the browser besides our own sites (Help, by Transformaiton).
const EXTERNAL_OK = ['plaid.com', 'claude.com', 'claude.ai', 'anthropic.com', 'console.anthropic.com', 'dashboard.plaid.com'];

function writeAtomic(file, text) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

/**
 * @param {{dataDir: string, safeStorage?: any, openExternal: (url: string) => void, notify?: (title: string, body: string) => void, openPath?: (p: string) => void}} o
 */
function create(o) {
  fs.mkdirSync(o.dataDir, { recursive: true });
  const dataFile = path.join(o.dataDir, 'data.json');
  const backupDir = path.join(o.dataDir, 'backups');
  const secretFile = path.join(o.dataDir, 'secrets.json');
  const prefsFile = path.join(o.dataDir, 'prefs.json');
  const ss = o.safeStorage && o.safeStorage.isEncryptionAvailable && o.safeStorage.isEncryptionAvailable() ? o.safeStorage : null;

  // ---------------------------------------------------------------- secrets --
  let secrets = null;
  function loadSecrets() {
    if (secrets) return secrets;
    secrets = { anthropicKey: null, plaid: null, items: {} };
    try {
      const raw = JSON.parse(fs.readFileSync(secretFile, 'utf8'));
      const json = raw.enc ? (ss ? ss.decryptString(Buffer.from(raw.blob, 'base64')) : null) : raw.plain;
      if (json) secrets = { ...secrets, ...JSON.parse(json) };
    } catch {}
    return secrets;
  }
  function saveSecrets() {
    const json = JSON.stringify(secrets || {});
    const out = ss ? { enc: true, blob: ss.encryptString(json).toString('base64') } : { enc: false, plain: json };
    writeAtomic(secretFile, JSON.stringify(out));
  }

  let prefs = null;
  function getPrefs() {
    if (!prefs) { try { prefs = JSON.parse(fs.readFileSync(prefsFile, 'utf8')); } catch { prefs = {}; } }
    return prefs;
  }

  const brain = ai.create({ getKey: () => loadSecrets().anthropicKey, getPrefs: () => ({ engine: getPrefs().aiEngine, model: getPrefs().aiModel }) });
  const bank = plaid.create({
    getKeys: () => loadSecrets().plaid,
    getItems: () => loadSecrets().items || (secrets.items = {}),
    saveItems: (items) => { loadSecrets().items = items; saveSecrets(); },
    openExternal: (url) => { if (/^https:\/\/([a-z0-9-]+\.)*plaid\.com\//i.test(url)) o.openExternal(url); },
  });

  // ------------------------------------------------------------------- data --
  function backup(text) {
    try {
      fs.mkdirSync(backupDir, { recursive: true });
      const f = path.join(backupDir, `data-${new Date().toISOString().slice(0, 10)}.json`);
      if (!fs.existsSync(f)) {
        fs.writeFileSync(f, text);
        const old = fs.readdirSync(backupDir).filter((n) => /^data-\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort();
        old.slice(0, Math.max(0, old.length - 30)).forEach((n) => { try { fs.rmSync(path.join(backupDir, n)); } catch {} });
      }
    } catch {}
  }

  const handlers = {
    'data:load': async () => {
      try {
        const text = fs.readFileSync(dataFile, 'utf8');
        return { data: JSON.parse(text), path: dataFile };
      } catch (e) {
        if (e.code === 'ENOENT') return { data: null, path: dataFile };
        // a damaged file: keep it aside, start from the newest backup
        try { fs.copyFileSync(dataFile, dataFile + '.damaged-' + Date.now()); } catch {}
        try {
          const b = fs.readdirSync(backupDir).sort().pop();
          if (b) return { data: JSON.parse(fs.readFileSync(path.join(backupDir, b), 'utf8')), path: dataFile, restored: b };
        } catch {}
        return { data: null, path: dataFile };
      }
    },
    'data:save': async (text) => {
      if (typeof text !== 'string' || text.length < 2) throw new Error('nothing to save');
      if (fs.existsSync(dataFile)) backup(fs.readFileSync(dataFile, 'utf8'));
      writeAtomic(dataFile, text);
      return true;
    },
    'data:openFolder': async () => { if (o.openPath) o.openPath(o.dataDir); return o.dataDir; },

    'ai:status': async () => brain.status(),
    'ai:run': async (req) => brain.run(req || {}),
    'ai:setKey': async (key) => {
      loadSecrets().anthropicKey = key ? String(key).trim() : null;
      saveSecrets();
      return brain.status();
    },
    'prefs:get': async () => ({ ...getPrefs() }),
    'prefs:set': async (p) => {
      prefs = { ...getPrefs(), ...(p || {}) };
      writeAtomic(prefsFile, JSON.stringify(prefs, null, 2));
      return { ...prefs };
    },

    'plaid:status': async () => {
      const k = loadSecrets().plaid;
      return { configured: !!(k && k.clientId && k.secret), env: (k && k.env) || 'sandbox', clientId: k && k.clientId ? k.clientId.slice(0, 4) + '…' : '', items: bank.list() };
    },
    'plaid:setKeys': async (k) => {
      loadSecrets().plaid = k && k.clientId ? { clientId: String(k.clientId).trim(), secret: String(k.secret || '').trim(), env: k.env === 'production' ? 'production' : 'sandbox' } : null;
      saveSecrets();
      return handlers['plaid:status']();
    },
    'plaid:link': async () => bank.link(),
    'plaid:cancel': async () => { bank.cancelLink(); return true; },
    'plaid:sync': async (itemId) => bank.sync(itemId),
    'plaid:remove': async (itemId) => bank.remove(itemId),

    'prices:quote': async (list) => prices.quote(list),

    'notify': async (title, body) => { if (o.notify) o.notify(String(title || ''), String(body || '')); return true; },
    'open:external': async (url) => {
      try {
        const u = new URL(url);
        if (u.protocol === 'https:' && EXTERNAL_OK.some((h) => u.hostname === h || u.hostname.endsWith('.' + h))) { o.openExternal(url); return true; }
      } catch {}
      return false;
    },
  };

  return { handlers, dataFile };
}

module.exports = { create };
