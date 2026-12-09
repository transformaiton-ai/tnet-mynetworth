// Renders the README screenshots from the real app page, with made-up sample data and no network:
//   <electron> tools/screenshot.js
// Writes docs/screenshot.png (dashboard), docs/chat.png (ALO chat) and docs/import.png (CSV import preview).
'use strict';
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');

const OUT = path.join(__dirname, '..', 'docs');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'tnet-shot-')));
app.disableHardwareAcceleration();

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1280, height: 800, show: false, frame: false, backgroundColor: '#070c17', useContentSize: true,
    // offscreen rendering paints every frame, so each capture shows the page as it is now
    webPreferences: { preload: path.join(__dirname, 'screenshot-preload.js'), contextIsolation: true, backgroundThrottling: false, offscreen: true },
  });
  win.webContents.setFrameRate(30);
  win.webContents.on('console-message', (e) => { if (e.level === 'error') console.log('[page]', e.message); });
  await win.loadFile(path.join(__dirname, '..', 'app', 'web', 'index.html'));
  // skip the fade-ins so a capture never catches something half drawn
  await win.webContents.insertCSS('#view>*,.msg,.act-card,.rep-card,.rc-row .bar i,.modal,.modal-wrap,.toast,#chat{animation:none!important}');
  const js = (code) => win.webContents.executeJavaScript(code);
  const shot = async (name) => {
    await wait(400);
    const img = await win.webContents.capturePage();
    const size = img.getSize();
    const out = size.width > 1280 ? img.resize({ width: 1280, quality: 'best' }) : img;
    fs.writeFileSync(path.join(OUT, name), out.toPNG());
    console.log('wrote', name, out.getSize());
  };
  fs.mkdirSync(OUT, { recursive: true });
  await wait(800);

  // 1. dashboard with the sample family
  await js(`(() => {
    const s = Core.sampleData();
    App.S.data = { ...App.blank(), ...s, settings: { ...App.S.data.settings, sound: false }, sample: true };
    App.S.dashPeriod = 'lastMonth'; // a full month of spending fills the donut
    App.applySettings(); App.commit({ quiet: true }); App.go('dashboard');
    Alo.say("Drop a bank file on me and I'll sort it all out!", 60000);
  })()`);
  await wait(1500);
  await shot('screenshot.png');

  // 2. the chat: log an expense, then ask a question
  await js(`Alo.say('', 1); document.querySelector('#aloBubble').classList.remove('show'); Chat.open(); Chat.send('I bought a tennis ball for $5.50 and used the card ending at 9902')`);
  await wait(4200);
  await js(`Chat.send('How much did I spend on food last month?')`);
  await wait(1500);
  await js(`document.querySelector('#aloBubble').classList.remove('show')`);
  await shot('chat.png');

  // 3. importing a card's CSV: new rows, rows it already has, categories
  await js(`(() => {
    Chat.close(); App.go('transactions', { account: '' });
    const card = App.S.data.accounts.find((a) => a.last4 === '9902');
    // two rows the app already has from the bank, and the bank's version of the tennis ball typed in the chat
    const ex = App.txOf(card.id).filter((t) => t.category !== 'transfer' && t.bankDescription).sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 2);
    const mdy = (d) => d.slice(5, 7) + '/' + d.slice(8, 10) + '/' + d.slice(0, 4);
    const day = (n) => mdy(Core.addDays(Core.today(), -n));
    let csv = 'Transaction Date,Post Date,Description,Category,Type,Amount,Memo\\n';
    ex.forEach((t) => { csv += mdy(t.date) + ',' + mdy(t.date) + ',' + t.bankDescription + ',,Sale,' + t.amount.toFixed(2) + ',\\n'; });
    csv += day(0) + ',' + day(0) + ',DICKS SPORTING GOODS #812,Shopping,Sale,-5.50,\\n';
    csv += day(0) + ',' + day(0) + ',GAMEFLY.COM 888-247-4263,Entertainment,Sale,-15.95,\\n';
    csv += day(1) + ',' + day(0) + ',TARGET 00012345,Shopping,Sale,-63.18,\\n';
    csv += day(1) + ',' + day(0) + ',ZEPHYRA HOT YOGA STUDIO,Health & Wellness,Sale,-35.00,\\n';
    csv += day(2) + ',' + day(1) + ',NETFLIX.COM,Bills & Utilities,Sale,-15.49,\\n';
    Flows.importText(csv, { fileName: 'Chase9902_Activity.CSV' });
  })()`);
  await wait(1200);
  await shot('import.png');
  app.quit();
}).catch((e) => { console.error(e); app.exit(1); });
