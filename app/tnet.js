'use strict';
/*
 * tnet.js: shared by every TNet tool (free tools from Transformaiton.net).
 * The same file goes into every tool unchanged.
 *
 * In the main process it:
 *  - names the app and gives it its own Windows identity (AppUserModelID), so its
 *    notifications, Start Menu entry and taskbar button belong to it, not to "Electron"
 *  - opens links to our own sites (Help, "by Transformaiton") in the user's browser,
 *    and nothing else
 *  - turns "start at login" on and off on Windows, macOS and Linux
 *  - removes what it added to the system when the installer runs it with --tnet-uninstall
 *  - runs the footer's "UPDATE TO LATEST" button (enableUpdates, below)
 *
 * It sends nothing anywhere: no analytics, no tracking, no accounts. The only thing it fetches by
 * itself is the tool's tnet.json from GitHub, to see if there is a newer version.
 */
const { app, shell, dialog, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');

const SITE = 'https://www.transformaiton.net';
const OWN_HOSTS = ['transformaiton.net', 'transformaiton.com', 'advertiserobot.com'];

function isOwnUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && OWN_HOSTS.some((h) => u.hostname === h || u.hostname.endsWith('.' + h));
  } catch {
    return false;
  }
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Call once, first thing in main.js.
 * @param {{id: string, name: string, description?: string, icon?: {ico?: string, png?: string}}} o
 */
function init(o) {
  const t = {
    id: o.id,
    name: o.name,
    description: o.description || '',
    icon: o.icon || {},
    aumid: `Transformaiton.${o.id}`,
    siteUrl: SITE,
    toolsUrl: `${SITE}/tools`,
    helpUrl: `${SITE}/tools/${o.id}`,
    /** true when the installer started us only to clean up; main.js must not start the app */
    uninstalling: process.argv.includes('--tnet-uninstall'),
  };

  app.setName(t.name);
  if (process.platform === 'win32') app.setAppUserModelId(t.aumid);

  // the command that starts this app (the shared runtime + this folder)
  const launchArgs = () => (process.defaultApp ? [app.getAppPath()] : []);

  t.openUrl = (url) => {
    if (isOwnUrl(url)) shell.openExternal(url).catch(() => {});
  };
  t.openHelp = () => t.openUrl(t.helpUrl);
  t.openTools = () => t.openUrl(t.toolsUrl);

  /** Links in the window: our own sites open in the browser, everything else is blocked. */
  t.guardWindow = (win) => {
    win.webContents.setWindowOpenHandler(({ url }) => {
      t.openUrl(url);
      return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (e, url) => {
      e.preventDefault();
      t.openUrl(url);
    });
  };

  // ------------------------------------------------------------ Start Menu --
  const startMenuLnk = () => path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${t.name}.lnk`);

  /** Windows only shows notifications for apps that own a Start Menu shortcut with their AppUserModelID. */
  t.ensureShortcut = () => {
    if (process.platform !== 'win32' || !process.defaultApp) return;
    try {
      const lnk = startMenuLnk();
      const opts = {
        target: process.execPath,
        args: launchArgs().map((a) => `"${a}"`).join(' '),
        cwd: app.getAppPath(),
        appUserModelId: t.aumid,
        icon: t.icon.ico || process.execPath,
        iconIndex: 0,
        description: t.description,
      };
      if (fs.existsSync(lnk)) {
        try {
          const cur = shell.readShortcutLink(lnk);
          if (cur.target === opts.target && cur.args === opts.args && cur.appUserModelId === opts.appUserModelId && cur.icon === opts.icon) return;
        } catch {}
        shell.writeShortcutLink(lnk, 'replace', opts);
      } else shell.writeShortcutLink(lnk, 'create', opts);
    } catch {}
  };

  // -------------------------------------------------------- start at login --
  const macAgent = () => path.join(os.homedir(), 'Library', 'LaunchAgents', `net.transformaiton.${t.id}.plist`);
  const linuxAutostart = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', `${t.id}.desktop`);

  t.setAutostart = (on) => {
    try {
      if (process.platform === 'win32') {
        app.setLoginItemSettings({ openAtLogin: !!on, path: process.execPath, args: launchArgs(), name: t.aumid });
      } else if (process.platform === 'darwin') {
        const f = macAgent();
        if (!on) return void fs.rmSync(f, { force: true });
        const args = [process.execPath, ...launchArgs()].map((a) => `<string>${xml(a)}</string>`).join('');
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>net.transformaiton.${xml(t.id)}</string>
<key>ProgramArguments</key><array>${args}</array>
<key>RunAtLoad</key><true/>
<key>LimitLoadToSessionType</key><string>Aqua</string>
</dict></plist>
`);
      } else {
        const f = linuxAutostart();
        if (!on) return void fs.rmSync(f, { force: true });
        const exec = [process.execPath, ...launchArgs()].map((a) => `"${a}"`).join(' ');
        fs.mkdirSync(path.dirname(f), { recursive: true });
        fs.writeFileSync(f, `[Desktop Entry]\nType=Application\nName=${t.name}\nExec=${exec}\n${t.icon.png ? `Icon=${t.icon.png}\n` : ''}X-GNOME-Autostart-enabled=true\n`);
      }
    } catch {}
  };

  /** Label for the "start at login" menu item. */
  t.autostartLabel = process.platform === 'win32' ? 'Start with Windows' : 'Open at login';

  // ------------------------------------------------------------- uninstall --
  t.runUninstall = () => {
    t.setAutostart(false);
    if (process.platform === 'win32') {
      try { fs.rmSync(startMenuLnk(), { force: true }); } catch {}
    }
    app.exit(0);
  };

  // ---------------------------------------------------------------- update --
  /**
   * "UPDATE TO LATEST" in the footer. The page asks through the preload: window.tnetUpdate.check(manual).
   *  - manual false: a quiet look at GitHub, so the button can light up when a newer version is out
   *  - manual true: says "you have the latest", or offers the update. Updating closes the app and runs a copy of
   *    this tool's installer, which downloads the newest version from GitHub (the same as the one-line install),
   *    keeps the user's data (it lives in the app data folder, not in the app's folder) and opens the app again.
   * A version counts as newer when the "version" in tnet.json on GitHub is higher: raise it with every release.
   * @param {() => Electron.BrowserWindow | null} getWin
   */
  t.enableUpdates = (getWin) => {
    const appDir = app.getAppPath();
    const base = path.join(os.homedir(), '.transformaiton');
    const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
    const installed = same(path.resolve(appDir), path.join(base, 'apps', t.id));
    const manifestFile = [path.join(appDir, 'tnet.json'), path.join(appDir, '..', 'tnet.json')].find((f) => fs.existsSync(f));
    let local = {};
    try { local = JSON.parse(fs.readFileSync(manifestFile, 'utf8')); } catch {}
    const current = local.version || app.getVersion();
    const parse = (v) => (/^\d{1,8}\.\d{1,8}\.\d{1,8}$/.test(v || '') ? v.split('.').map(Number) : null);
    const newer = (a, b) => {
      const x = parse(a), y = parse(b);
      if (!x || !y) return false;
      for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
      return false;
    };
    async function latest() {
      if (!/^transformaiton-ai\/[a-z0-9-]+$/.test(local.repo || '')) throw new Error('this copy has no GitHub address');
      const res = await fetch(`https://raw.githubusercontent.com/${local.repo}/main/tnet.json`, {
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'TNet-update-check' },
      });
      if (!res.ok) throw new Error(res.status === 404 ? 'the tool is not on GitHub yet' : `GitHub answered ${res.status}`);
      const m = await res.json();
      if (m.id !== t.id || !parse(m.version)) throw new Error('GitHub sent something unexpected');
      return m.version;
    }

    /** Quits, then a copy of the installer (in ~/.transformaiton/tmp, so it downloads instead of copying this folder) updates and reopens the app. */
    function runInstaller() {
      const win32 = process.platform === 'win32';
      const tmp = path.join(base, 'tmp');
      fs.mkdirSync(tmp, { recursive: true });
      const script = path.join(tmp, `update-${t.id}.${win32 ? 'ps1' : 'sh'}`);
      const log = path.join(tmp, `update-${t.id}.log`);
      fs.copyFileSync(path.join(appDir, win32 ? 'install.ps1' : 'install.sh'), script);
      let child;
      if (win32) {
        const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
        // if the installer stops early (no internet), the old copy is still there: open it again
        const ps = [
          `Wait-Process -Id ${process.pid} -Timeout 60 -ErrorAction SilentlyContinue`,
          `try { & ${q(script)} *> ${q(log)} } catch { $_ | Out-File -Append ${q(log)} }`,
          `$up = Get-CimInstance Win32_Process -Filter "Name='electron.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf(${q(appDir)}, [StringComparison]::OrdinalIgnoreCase) -ge 0 }`,
          `if (-not $up -and (Test-Path ${q(path.join(appDir, 'tnet.json'))})) { Start-Process -FilePath ${q(process.execPath)} -ArgumentList ${q(`"${appDir}"`)} }`,
        ].join('\n');
        const enc = (s) => Buffer.from(s, 'utf16le').toString('base64');
        // Node puts what it starts on Windows in a job that ends with the app, and PowerShell can't run "detached"
        // (without a console). So a first PowerShell starts the real one, which is outside the job, and exits.
        const launcher = `Start-Process -FilePath powershell.exe -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-EncodedCommand','${enc(ps)}'`;
        child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-EncodedCommand', enc(launcher)], {
          cwd: base, stdio: 'ignore', windowsHide: true,
        });
      } else {
        const sh = `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.5; done; bash "$1" > "$2" 2>&1 || { [ -f "$3/tnet.json" ] && "$4" "$3" >/dev/null 2>&1 & }`;
        child = spawn('/bin/bash', ['-c', sh, 'tnet-update', script, log, appDir, process.execPath], { cwd: base, detached: true, stdio: 'ignore' });
      }
      return new Promise((resolve, reject) => {
        const fail = (msg) => { clearTimeout(timer); reject(new Error(msg)); };
        const timer = setTimeout(() => fail('the updater did not start'), 30000);
        child.once('error', (e) => fail(e.message));
        if (win32) {
          // wait for the first PowerShell to hand over: the app may quit only after that
          child.once('exit', (code) => { if (code === 0) { clearTimeout(timer); resolve(); } else fail(`the updater did not start (${code})`); });
        } else {
          child.once('spawn', () => { clearTimeout(timer); child.unref(); resolve(); });
        }
      });
    }

    let working = false;
    ipcMain.handle('tnet:update', async (e, manual) => {
      const w = getWin();
      if (!w || w.isDestroyed() || e.sender !== w.webContents || working) return null;
      working = true;
      const tell = (message, detail, type = 'info') => dialog.showMessageBox(w, { type, buttons: ['OK'], message, detail, noLink: true });
      try {
        let version;
        try { version = await latest(); } catch (err) {
          if (manual === true) await tell("Couldn't check for updates", `${err.message}. Check the internet connection and try again. ${t.name} ${current} keeps working as it is.`, 'warning');
          return null;
        }
        const status = { current, latest: version, newer: newer(version, current) };
        if (manual !== true) return status;
        if (!status.newer) {
          await tell('You have the latest version', `${t.name} ${current}`);
          return status;
        }
        if (!installed) {
          await tell(`Version ${version} is out`, `This copy runs from a source folder, not from the installed app. Update it with git pull, or install it with the one-line setup at ${t.helpUrl}.`);
          return status;
        }
        const { response } = await dialog.showMessageBox(w, {
          type: 'question', noLink: true, defaultId: 0, cancelId: 1,
          buttons: ['Update now', 'Later'],
          message: `Update ${t.name} to ${version}?`,
          detail: `You have ${current}. ${t.name} closes, downloads the new version from GitHub and opens again, in about a minute. Your data stays as it is.`,
        });
        if (response !== 0) return status;
        try { await runInstaller(); } catch (err) {
          await tell("Couldn't start the update", `${err.message}. Nothing has changed.`, 'warning');
          return status;
        }
        setTimeout(() => app.quit(), 500); // the page has saved by now; quit cleanly so the installer can replace this folder
        return status;
      } finally {
        working = false;
      }
    });
  };

  if (t.uninstalling) app.whenReady().then(t.runUninstall);
  else if (process.platform === 'darwin' && t.icon.png) {
    app.whenReady().then(() => {
      try { if (app.dock && app.dock.isVisible()) app.dock.setIcon(t.icon.png); } catch {}
    });
  }
  return t;
}

module.exports = { init, isOwnUrl, SITE };
