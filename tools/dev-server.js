// Developer preview: serves app/web in a normal browser and answers the same calls the desktop app does
// (AI, Plaid, prices, data) through /api/call. Data goes to the folder given as the first argument.
//   node tools/dev-server.js <data-folder> [port]
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const WEB = path.join(__dirname, '..', 'app', 'web');
const dataDir = path.resolve(process.argv[2] || path.join(__dirname, '..', '.devdata'));
const port = Number(process.argv[3] || 5180);
const backend = require('../app/lib/backend').create({
  dataDir,
  openExternal: (url) => console.log('[open in browser]', url),
  notify: (t, b) => console.log('[notification]', t, '-', b),
});

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };

http.createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/api/call') {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', async () => {
      let out;
      try {
        const { channel, args } = JSON.parse(body);
        const fn = backend.handlers[channel];
        if (!fn) throw new Error('unknown call ' + channel);
        out = { ok: true, value: await fn(...(args || [])) };
      } catch (e) { out = { ok: false, error: e.message }; }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(out));
    });
    return;
  }
  const rel = decodeURIComponent((req.url || '/').split('?')[0]);
  const file = path.join(WEB, rel === '/' ? 'index.html' : rel);
  if (!file.startsWith(WEB)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, buf) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(buf);
  });
}).listen(port, '127.0.0.1', () => console.log(`TNet MyNetWorth preview: http://127.0.0.1:${port}  (data: ${dataDir})`));
