// Renders pictures of the app from the real app page, with made-up sample data and no network:
//   <electron> tools/thumbnail.js
//  - docs/thumbnail.png, 1200×630: the picture Claude shows for the artifact (tools/build-artifact.js adds it as thumb.png),
//    as the app looks inside Claude
//  - docs/site-image.png, tall: the desktop app, for the top of the tool's page on transformaiton.net (tools/site-page.js)
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const SHOTS = [
  { file: 'thumbnail.png', w: 1200, h: 630, claude: true },
  { file: 'site-image.png', w: 900, h: 1180 },
];
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'tnet-thumb-')));
app.disableHardwareAcceleration();

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  for (const { file, w: W, h: H, claude } of SHOTS) {
  const OUT = path.join(__dirname, '..', 'docs', file);
  const win = new BrowserWindow({
    width: W, height: H, show: false, frame: false, backgroundColor: '#070c17', useContentSize: true, enableLargerThanScreen: true,
    webPreferences: { preload: path.join(__dirname, 'screenshot-preload.js'), contextIsolation: true, backgroundThrottling: false, offscreen: true },
  });
  win.webContents.setFrameRate(30);
  win.webContents.on('console-message', (e) => { if (e.level === 'error') console.log('[page]', e.message); });
  await win.loadFile(path.join(__dirname, '..', 'app', 'web', 'index.html'));
  // the page's size, set in Chromium itself: Windows keeps a window (even an offscreen one) no taller than the screen
  const dbg = win.webContents.debugger;
  dbg.attach('1.3');
  await dbg.sendCommand('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await win.webContents.insertCSS('#view>*,.msg,.act-card,.rep-card,.rc-row .bar i,.modal,.modal-wrap,.toast,#chat{animation:none!important}');
  await win.webContents.insertCSS('::-webkit-scrollbar{display:none}');
  // as it looks inside Claude: no window buttons
  if (claude) await win.webContents.insertCSS('.win-btns{display:none!important}');
  await wait(800);
  await win.webContents.executeJavaScript(`(() => {
    const s = Core.sampleData();
    App.S.data = { ...App.blank(), ...s, settings: { ...App.S.data.settings, sound: false }, sample: true };
    App.applySettings(); App.commit({ quiet: true }); App.go('dashboard');
    Alo.say("Drop a bank file on me and I'll sort it all out!", 60000);
  })()`);
  await wait(1800);
  if (claude) await win.webContents.executeJavaScript(`(() => { const b = document.querySelector('#aiBadge'); b.textContent = 'Claude'; b.className = 'ai-badge on'; })()`);
  await wait(300);
  const png = Buffer.from((await dbg.sendCommand('Page.captureScreenshot', { format: 'png' })).data, 'base64');
  const got = { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
  if (got.width !== W || got.height !== H) throw new Error(`${file}: came out ${got.width}×${got.height}, not ${W}×${H}`);
  dbg.detach();
  if (claude && png.length > 1024 * 1024) throw new Error(`thumbnail is ${(png.length / 1024).toFixed(0)} KB; Claude takes at most 1 MB`);
  fs.writeFileSync(OUT, png);
  console.log('wrote docs/' + file, got, (png.length / 1024).toFixed(0) + ' KB');
  win.hide(); // not destroy: with no window left, Electron would quit before the next picture
  }
  app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
