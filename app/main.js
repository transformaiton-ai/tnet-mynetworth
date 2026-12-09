// TNet MyNetWorth: desktop shell. A frameless dashboard window; the page does the rest.
const { app, BrowserWindow, ipcMain, screen, Menu, shell, safeStorage, Notification } = require('electron');
const path = require('path');
const fs = require('fs');

// TNet MyNetWorth: a free tool from Transformaiton.net (see tnet.js)
const tnet = require('./tnet').init({
  id: 'tnet-mynetworth',
  name: 'TNet MyNetWorth',
  description: 'Your net worth, spending and income in one place, with ALO and AI',
  icon: { ico: path.join(__dirname, 'build', 'icon.ico'), png: path.join(__dirname, 'build', 'icon.png') },
});

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (!tnet.uninstalling && !app.requestSingleInstanceLock()) app.quit();

let win = null;
let backend = null;
const stateFile = () => path.join(app.getPath('userData'), 'window.json');
let state = { bounds: null, maximized: false, autostart: false };

function loadState() {
  try { state = { ...state, ...JSON.parse(fs.readFileSync(stateFile(), 'utf8')) }; } catch {}
}
function saveState() {
  try {
    if (win && !win.isDestroyed()) {
      state.maximized = win.isMaximized();
      if (!state.maximized && !win.isMinimized()) state.bounds = win.getBounds();
    }
    fs.mkdirSync(path.dirname(stateFile()), { recursive: true });
    fs.writeFileSync(stateFile(), JSON.stringify(state, null, 2));
  } catch {}
}
function onScreen(b) {
  if (!b) return false;
  return screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return b.x < a.x + a.width - 80 && b.x + b.width > a.x + 80 && b.y >= a.y - 10 && b.y < a.y + a.height - 60;
  });
}

function createWindow() {
  loadState();
  const wa = screen.getPrimaryDisplay().workArea;
  const w = Math.min(1360, wa.width - 40), h = Math.min(880, wa.height - 40);
  const b = onScreen(state.bounds) ? state.bounds : { x: wa.x + Math.round((wa.width - w) / 2), y: wa.y + Math.round((wa.height - h) / 2), width: w, height: h };

  win = new BrowserWindow({
    ...b,
    minWidth: 960,
    minHeight: 620,
    frame: false,
    backgroundColor: '#070c17',
    show: false,
    title: tnet.name,
    icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  win.loadFile(path.join(__dirname, 'web', 'index.html'));
  win.once('ready-to-show', () => { if (state.maximized) win.maximize(); win.show(); });
  tnet.guardWindow(win); // Help and "by Transformaiton" open in the browser; nothing else can navigate

  let t = null;
  const later = () => { clearTimeout(t); t = setTimeout(saveState, 400); };
  win.on('move', later);
  win.on('resize', later);
  const sendMax = () => win && win.webContents.send('win:maximized', win.isMaximized());
  win.on('maximize', sendMax);
  win.on('unmaximize', sendMax);
  win.on('close', saveState);
  win.on('closed', () => { win = null; });
}

function setupBackend() {
  backend = require('./lib/backend').create({
    dataDir: app.getPath('userData'),
    safeStorage,
    openExternal: (url) => shell.openExternal(url).catch(() => {}),
    openPath: (p) => shell.openPath(p),
    notify: (title, body) => {
      if (!Notification.isSupported()) return;
      const n = new Notification({ title, body, icon: path.join(__dirname, 'build', 'icon.png') });
      n.on('click', () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });
      n.show();
    },
  });
  for (const [name, fn] of Object.entries(backend.handlers)) {
    ipcMain.handle(name, async (_e, ...args) => {
      try { return { ok: true, value: await fn(...args) }; } catch (e) { return { ok: false, error: (e && e.message) || String(e) }; }
    });
  }
}

ipcMain.handle('win:state', () => ({ maximized: !!(win && win.isMaximized()), autostart: !!state.autostart, autostartLabel: tnet.autostartLabel, version: app.getVersion() }));
ipcMain.handle('win:autostart', (_e, on) => {
  state.autostart = !!on;
  tnet.setAutostart(state.autostart);
  saveState();
  return state.autostart;
});
ipcMain.on('win:minimize', () => win && win.minimize());
ipcMain.on('win:maximize', () => { if (win) (win.isMaximized() ? win.unmaximize() : win.maximize()); });
ipcMain.on('win:close', () => win && win.close());
ipcMain.on('win:attention', () => { if (win && !win.isFocused()) win.flashFrame(true); });

app.on('second-instance', () => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

if (!tnet.uninstalling) {
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    tnet.ensureShortcut();
    setupBackend();
    createWindow();
    tnet.enableUpdates(() => win); // the footer's "UPDATE TO LATEST"
    if (state.autostart) tnet.setAutostart(true); // keeps the login entry pointing at this copy
  });
}

app.on('window-all-closed', () => app.quit());
