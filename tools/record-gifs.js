// Records the GIFs for the README and the website page from the real app page, with made-up sample data and no network:
//   <electron> tools/record-gifs.js [chat] [party] [import]     (all three by default; needs ffmpeg on the PATH)
// Writes docs/chat.gif (log an expense and ask a question in plain English), docs/party.gif (a bonus comes in, ALO
// cheers, fireworks at a new net worth record) and docs/import.gif (a bank CSV: new rows, ones it already has, categories).
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { execFileSync } = require('child_process');

const OUT = path.join(__dirname, '..', 'docs');
const W = 1280, H = 800, GIF_WIDTH = 880, FPS = 12;
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'tnet-gif-')));
app.disableHardwareAcceleration();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: W, height: H, show: false, frame: false, backgroundColor: '#070c17', useContentSize: true,
    webPreferences: { preload: path.join(__dirname, 'screenshot-preload.js'), contextIsolation: true, backgroundThrottling: false, offscreen: true },
  });
  win.webContents.setFrameRate(30);
  win.webContents.on('console-message', (e) => { if (e.level === 'error') console.log('[page]', e.message); });
  win.webContents.on('will-navigate', (e) => e.preventDefault()); // as in the app (tnet.js): the page never navigates
  win.webContents.on('render-process-gone', (_e, d) => console.log('[page gone]', d.reason));
  const want = (name) => { const a = process.argv.slice(2).filter((x) => /^[a-z]+$/.test(x)); return !a.length || a.includes(name); };
  await win.loadFile(path.join(__dirname, '..', 'app', 'web', 'index.html'));
  const js = (code) => win.webContents.executeJavaScript(code);
  const fresh = (period) => js(`(() => {
    Chat.close && Chat.close();
    Chat.clear();
    const s = Core.sampleData();
    App.S.data = { ...App.blank(), ...s, settings: { ...App.S.data.settings, sound: false }, sample: true };
    App.S.dashPeriod = ${JSON.stringify(period || null)};
    App.applySettings(); App.commit({ quiet: true }); App.go('dashboard');
    document.querySelectorAll('.modal-wrap').forEach((m) => m.remove());
  })()`);
  /** types into the chat box one letter at a time, then sends */
  const type = async (text) => {
    await js(`Chat.open()`);
    for (let i = 1; i <= text.length; i++) {
      await js(`(() => { const t = document.querySelector('#chatInput'); t.value = ${JSON.stringify(text)}.slice(0, ${i}); t.dispatchEvent(new Event('input')); })()`);
      await wait(28);
    }
    await wait(250);
    await js(`document.querySelector('#chatForm').requestSubmit()`);
  };

  /** captures frames while `script` runs, then turns them into docs/<name> with ffmpeg */
  async function record(name, script) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tnet-frames-'));
    let n = 0, on = true;
    const start = Date.now(), slot = () => Math.floor((Date.now() - start) / (1000 / FPS));
    const loop = (async () => {
      while (on && !process.env.NOREC) {
        const img = (await win.webContents.capturePage()).toPNG();
        // a slow capture fills the time it took with the same frame, so the GIF plays at real speed
        do fs.writeFileSync(path.join(dir, `f${String(n++).padStart(4, '0')}.png`), img); while (n <= slot());
        await wait(Math.max(0, (n * 1000) / FPS - (Date.now() - start)));
      }
    })();
    await script();
    on = false;
    await loop;
    const out = path.join(OUT, name);
    if (process.env.NOREC) return console.log('ran', name, 'without recording');
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(FPS), '-i', path.join(dir, 'f%04d.png'),
      '-vf', `scale=${GIF_WIDTH}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=160:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
      '-loop', '0', out]);
    fs.rmSync(dir, { recursive: true, force: true });
    console.log('wrote', name, n, 'frames', (fs.statSync(out).size / 1024 / 1024).toFixed(1) + ' MB');
  }

  // skip the page's fade-ins only where a capture could catch them half drawn
  await win.webContents.insertCSS('.modal,.modal-wrap{animation:none!important}');
  await wait(800);

  // 1. plain-English chat: log an expense, then ask a question
  if (want('chat')) {
  await fresh('lastMonth');
  await wait(600);
  await record('chat.gif', async () => {
    await wait(500);
    await type('I bought a tennis ball for $5.50 and used the card ending at 9902');
    await wait(2600);
    await type('How much did I spend on food last month?');
    await wait(3200);
  });

  }

  // 2. a bonus comes in: ALO cheers, and a new $10,000 record means fireworks
  if (want('party')) {
  await fresh('lastMonth');
  await wait(600);
  await record('party.gif', async () => {
    await wait(500);
    await type('Got my $10,000 bonus in checking!');
    await wait(5200);
  });

  }

  // 3. importing a card's CSV: new rows, ones it already has, and categories
  if (want('import')) {
  await fresh('lastMonth');
  await wait(600);
  await record('import.gif', async () => {
    await wait(600);
    await js(`(() => {
      App.go('import');
      const card = App.S.data.accounts.find((a) => a.last4 === '9902');
      const ex = App.txOf(card.id).filter((t) => t.category !== 'transfer' && t.bankDescription).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 2);
      const mdy = (d) => d.slice(5, 7) + '/' + d.slice(8, 10) + '/' + d.slice(0, 4);
      const day = (n) => mdy(Core.addDays(Core.today(), -n));
      let csv = 'Transaction Date,Post Date,Description,Category,Type,Amount,Memo\\n';
      ex.forEach((t) => { csv += mdy(t.date) + ',' + mdy(t.date) + ',' + t.bankDescription + ',,Sale,' + t.amount.toFixed(2) + ',\\n'; });
      csv += day(0) + ',' + day(0) + ',GAMEFLY.COM 888-247-4263,Entertainment,Sale,-15.95,\\n';
      csv += day(1) + ',' + day(0) + ',TARGET 00012345,Shopping,Sale,-63.18,\\n';
      csv += day(1) + ',' + day(0) + ',ZEPHYRA HOT YOGA STUDIO,Health & Wellness,Sale,-35.00,\\n';
      csv += day(2) + ',' + day(1) + ',NETFLIX.COM,Bills & Utilities,Sale,-15.49,\\n';
      window.__csv = csv;
    })()`);
    await wait(1000);
    await js(`Flows.importText(window.__csv, { fileName: 'Chase9902_Activity.CSV' }), 1`); // not its promise: it ends when the preview closes
    await wait(2600);
    await js(`document.querySelector('#pvGo') && document.querySelector('#pvGo').click()`);
    await wait(2800);
  });
  }

  app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
