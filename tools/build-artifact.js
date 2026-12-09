// Builds the Claude artifact version of TNet MyNetWorth from app/web, into dist/artifact:
//   node tools/build-artifact.js
// The page is the same one the desktop app shows. The differences:
//  - claude-host.js loads before host.js and connects the page to Claude: the viewer's private storage,
//    Claude for ALO, notifications and "Install app" (see that file)
//  - the desktop app's Content-Security-Policy tag is left out (Claude serves the page under its own)
//  - the claude-artifacts-manifest tag lists the permissions the installed app asks for
//  - docs/thumbnail.png (from tools/thumbnail.js) becomes thumb.png, the picture on its gallery card and link previews
// Publish everything in dist/artifact as one artifact, then declare its capabilities:
//   {db: {}, user: {}, sample: {images: true}, downloads: true, desktop: {}}
'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const src = path.join(root, 'app', 'web');
const out = path.join(root, 'dist', 'artifact');
const SKIP = new Set(['assets/alo-full.png']); // only tools/make_icon.py uses it
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'tnet.json'), 'utf8'));

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const files = [];
(function copy(dir, rel) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const s = path.join(dir, e.name), r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) { fs.mkdirSync(path.join(out, r), { recursive: true }); copy(s, r); continue; }
    if (SKIP.has(r)) continue;
    fs.copyFileSync(s, path.join(out, r));
    files.push(r);
  }
})(src, '');

const must = (text, find, what) => { if (!text.includes(find)) throw new Error(`index.html: ${what} not found`); return text; };
let html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
html = html.replace(/\n<meta http-equiv="Content-Security-Policy"[^>]*>/, '');
must(html, '<title>TNet MyNetWorth</title>', 'title');
const thumb = path.join(root, 'docs', 'thumbnail.png');
if (!fs.existsSync(thumb)) throw new Error('docs/thumbnail.png is missing: run tools/thumbnail.js with the TNet runtime');
fs.copyFileSync(thumb, path.join(out, 'thumb.png'));
files.push('thumb.png');
html = html.replace('<title>TNet MyNetWorth</title>', '<title>TNet MyNetWorth</title>\n<link rel="artifact-thumbnail" href="thumb.png">\n<!-- what the app installed from Claude may ask for: a notification at each new net worth record -->\n<script type="application/json" id="claude-artifacts-manifest">{"permissions": ["notifications"]}</script>');
must(html, '<script src="host.js"></script>', 'host.js');
html = html.replace('<script src="host.js"></script>', '<script src="claude-host.js"></script>\n<script src="host.js"></script>');
fs.writeFileSync(path.join(out, 'index.html'), html);

const hostFile = path.join(out, 'claude-host.js');
fs.writeFileSync(hostFile, fs.readFileSync(hostFile, 'utf8').replace('__VERSION__', version));

const size = files.reduce((n, f) => n + fs.statSync(path.join(out, f)).size, 0);
console.log(`built dist/artifact: ${files.length} files, ${(size / 1024).toFixed(0)} KB, version ${version}`);
console.log(files.join('\n'));
