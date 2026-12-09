// Builds the tool's page for transformaiton.net/tools/<id> as a zip, for the site's Admin → Tools → Import a zip:
//   node tools/site-page.js                      → dist/<id>-site-page.zip
//   node tools/site-page.js --capture <site>      refreshes tools/site-page/ from the running website (see below)
//
// The page looks the same as the site's built-in tool pages (TNet Timer, TNet TokenTracker): the same markup as
// apps/web/src/app/tools/[slug]/page.tsx, the site's own CSS and font, and the AdvertiseRobot.com advert in the same
// place. The words come from docs/site.json (the same fields as a Tool in the site's src/content/tools.ts) and
// tnet.json; the picture is docs/site-image.png (tools/thumbnail.js makes it).
//
// The site shows an imported page inside its own menu and footer, in a sealed frame, and adds "More free tools" under
// it. It also adds the AdvertiseRobot advert under the page unless "Show the AdvertiseRobot.com advert under the page"
// is unticked: this page has the advert in its usual place already, so untick that box after importing.
//
// --capture <site> (e.g. http://localhost:3005, the site's dev server): copies the site's CSS, its font files and the
// advert from /tools/tnet-timer into tools/site-page/. Run it when the site's design changes; every tool can then
// rebuild its zip.
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = path.join(__dirname, '..');
const kit = path.join(__dirname, 'site-page');
const ORG = 'transformaiton-ai';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;');

// ------------------------------------------------------------------ capture --
async function capture(site) {
  const get = async (u) => { const r = await fetch(new URL(u, site)); if (!r.ok) throw new Error(`${u}: ${r.status}`); return r; };
  const html = await (await get('/tools/tnet-timer')).text();
  const cssHrefs = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map((m) => m[1]);
  if (!cssHrefs.length) throw new Error('no stylesheet on the page');
  let css = '';
  for (const h of cssHrefs) css += (await (await get(h)).text()) + '\n';
  css = css.replace(/\/\*[\s\S]*?\*\//g, ''); // the dev server's build comments
  fs.mkdirSync(path.join(kit, 'fonts'), { recursive: true });
  for (const f of fs.readdirSync(path.join(kit, 'fonts'))) fs.rmSync(path.join(kit, 'fonts', f));
  const fonts = [...new Set([...css.matchAll(/url\((\/_next\/static\/media\/[^)]+\.woff2)\)/g)].map((m) => m[1]))];
  for (const f of fonts) {
    fs.writeFileSync(path.join(kit, 'fonts', path.basename(f)), Buffer.from(await (await get(f)).arrayBuffer()));
    css = css.split(`url(${f})`).join(`url(fonts/${path.basename(f)})`);
  }
  fs.writeFileSync(path.join(kit, 'site.css'), css.trim() + '\n');
  const htmlClass = (html.match(/<html[^>]*class="([^"]*)"/) || [])[1] || '';
  // the advert, as the site renders it; the video opens on YouTube (a sealed frame can't play it inline)
  const a = html.indexOf('<section id="advertiserobot"'), b = html.indexOf('<section id="install"');
  if (a < 0 || b < a) throw new Error('advert not found on the page');
  let ad = html.slice(a, b);
  ad = ad.replace(/<button type="button" aria-label="Play video: ([^"]*)" class="group absolute inset-0 h-full w-full">([\s\S]*?)<\/button>/,
    (_m, title, inner) => `<a href="https://www.youtube.com/watch?v=__YT__" target="_blank" rel="noopener" aria-label="Play video: ${title}" class="group absolute inset-0 block h-full w-full">${inner}</a>`);
  const yt = (ad.match(/i\.ytimg\.com\/vi\/([\w-]+)\//) || [])[1];
  if (!yt || !ad.includes('__YT__')) throw new Error('advert video not found');
  ad = ad.replace('__YT__', yt).replace(/<!-- -->/g, '');
  fs.writeFileSync(path.join(kit, 'advert.html'), ad + '\n');
  fs.writeFileSync(path.join(kit, 'site.json'), JSON.stringify({ capturedFrom: new URL('/tools/tnet-timer', site).href, capturedAt: new Date().toISOString(), htmlClass, fonts: fonts.map((f) => path.basename(f)) }, null, 2) + '\n');
  console.log(`captured site.css (${(css.length / 1024).toFixed(0)} KB), ${fonts.length} fonts, advert.html into tools/site-page/`);
}

// ------------------------------------------------------------------- the page --
const COPY_BIG = 'flex items-center gap-2 rounded-2xl border border-black/10 bg-[#0b1020] pl-4 text-left text-white shadow-[0_10px_30px_rgba(10,16,40,.18)] dark:border-white/10 py-2 pr-2';
const COPY_SMALL = 'flex items-center gap-2 rounded-2xl border border-black/10 bg-[#0b1020] pl-4 text-left text-white shadow-[0_10px_30px_rgba(10,16,40,.18)] dark:border-white/10 py-1.5 pr-1.5';
/** components/tools/CopyLine.tsx */
function copyLine(text, { big = false, label = '' } = {}) {
  return `<div class="${big ? COPY_BIG : COPY_SMALL}">${label ? `<span class="shrink-0 text-xs font-bold uppercase tracking-wide text-white/50">${esc(label)}</span>` : ''}<code class="min-w-0 flex-1 select-all font-mono [overflow-wrap:anywhere] ${big ? 'text-[15px]' : 'text-[13px]'}">${esc(text)}</code><button type="button" aria-label="Copy: ${esc(text)}" class="shrink-0 rounded-xl font-bold transition ${big ? 'px-4 py-2.5 text-sm' : 'px-3 py-1.5 text-xs'} bg-white/10 text-white hover:bg-white/20" data-copy>Copy</button></div>`;
}
const TICK = '<svg width="20" height="20" viewBox="0 0 20 20" class="mt-1 shrink-0 " aria-hidden="true"><circle cx="10" cy="10" r="10" fill="#2563eb"></circle><path d="M5.5 10.5l3 3 6-6.5" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path></svg>';
const GITHUB_ICON = '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.53-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.09-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.8 1.19 1.83 1.19 3.09 0 4.42-2.7 5.39-5.26 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5z"></path></svg>';

/** The page's <main> content, section by section as in apps/web/src/app/tools/[slug]/page.tsx. */
function body(t, advert) {
  const repo = `https://github.com/${ORG}/${t.slug}`;
  const setup = `Setup github.com/${ORG}/${t.slug}`;
  const win = `irm https://raw.githubusercontent.com/${ORG}/${t.slug}/main/install.ps1 | iex`;
  const mac = `curl -fsSL https://raw.githubusercontent.com/${ORG}/${t.slug}/main/install.sh | bash`;
  const unWin = `powershell -NoProfile -ExecutionPolicy Bypass -File "%USERPROFILE%\\.transformaiton\\apps\\${t.slug}\\install.ps1" -Uninstall`;
  const unMac = `bash ~/.transformaiton/apps/${t.slug}/install.sh --uninstall`;
  const hero = `<section class="px-3"><div class="grain panel-night on-dark relative isolate overflow-hidden rounded-[36px] bg-night px-6 py-14 md:px-14 md:py-20"><div aria-hidden="true" class="grid-lines absolute inset-0 -z-10"></div><div aria-hidden="true" class="blob absolute -left-[12%] -top-[55%] -z-10 h-[120%] w-[50%] rounded-full bg-brand-blue opacity-50 blur-[130px]"></div><div aria-hidden="true" class="blob absolute -bottom-[60%] right-[-8%] -z-10 h-[120%] w-[45%] rounded-full bg-brand-violet opacity-45 blur-[130px]" style="animation-delay:-8s"></div><div class="mx-auto grid max-w-[1180px] items-center gap-12 lg:grid-cols-[1.25fr_1fr]"><div><div><a class="text-sm font-bold text-white/70 hover:text-white" href="/tools">← All free tools</a></div><p class="rise eyebrow on-night mt-6">${esc(t.forWho)} · free · open source</p><h1 class="rise mt-5 text-balance text-[44px] leading-[1.02] sm:text-6xl md:text-[72px]" style="animation-delay:80ms"><span class="shine">${esc(t.name)}</span></h1><p class="rise mt-5 max-w-xl text-xl text-white/75" style="animation-delay:160ms">${esc(t.tagline)}</p><div class="rise mt-9 max-w-2xl" style="animation-delay:240ms"><p class="mb-2.5 text-sm font-bold text-white/80">Paste this into Claude Code, Codex, Cursor or Gemini CLI:</p>${copyLine(setup, { big: true })}<p class="mt-3 text-sm text-white/55">Your AI assistant installs it and puts a shortcut on your Desktop. ${esc(t.platforms)}.</p></div><div class="mt-7 flex flex-wrap gap-3"><a href="#install" class="btn btn-glass !py-2.5">Other ways to install</a><a href="${repo}" target="_blank" rel="noopener" class="btn btn-glass !py-2.5">${GITHUB_ICON}View on GitHub</a></div></div><div class="flex justify-center lg:justify-end"><img alt="${esc(t.imageAlt)}" width="${t.imageSize[0]}" height="${t.imageSize[1]}" decoding="async" class="h-auto w-full max-w-[380px] drop-shadow-[0_30px_60px_rgba(0,0,0,.55)]" style="color:transparent" src="${esc(t.image)}"/></div></div></div></section>`;
  const features = `<section class="mx-auto max-w-[1180px] px-6 py-20 md:px-10 md:py-24"><p class="eyebrow">What it does</p><h2 class="mt-5 max-w-3xl text-balance text-4xl md:text-[52px]">${esc(t.summary)}</h2><div class="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">${t.features.map((f, i) => `<div class="reveal h-full" style="transition-delay:${(i % 3) * 70}ms"><div class="spot h-full p-7"><h3 class="text-xl font-extrabold leading-tight tracking-tight">${esc(f.title)}</h3><p class="mt-2.5 text-ink-2">${esc(f.text)}</p></div></div>`).join('')}</div></section>`;
  const step = (n, inner, cls = '') => `<li class="flex gap-4"><b class="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-blue text-sm text-white">${n}</b><span${cls ? ` class="${cls}"` : ''}>${inner}</span></li>`;
  const install = `<section id="install" class="mx-auto grid max-w-[1180px] scroll-mt-28 gap-14 px-6 py-20 md:px-10 md:py-24 lg:grid-cols-2"><div><p class="eyebrow">Install</p><h2 class="mt-5 text-4xl md:text-[44px]">One line. About two minutes.</h2><ol class="mt-8 space-y-5 text-lg">${step(1, 'Open <b>Claude Code</b> (or Codex, Cursor, Gemini CLI or another AI coding assistant).')}${step(2, `Paste this and press Enter:<span class="mt-3 block">${copyLine(setup)}</span>`, 'min-w-0 flex-1')}${step(3, 'Approve the steps your assistant asks about. It downloads the app, adds a Desktop shortcut and opens it.')}</ol><div class="mt-10 rounded-[22px] border border-black/10 p-6 dark:border-white/10"><p class="font-extrabold">No AI assistant? Install it yourself</p><p class="mt-1 text-sm text-ink-2">Windows: open PowerShell. Mac or Linux: open Terminal. Paste, press Enter.</p><div class="mt-4 space-y-2.5">${copyLine(win, { label: 'Windows' })}${copyLine(mac, { label: 'Mac / Linux' })}</div></div><p class="mt-6 text-sm text-ink-2">The first TNet tool downloads the app runtime (Electron, about 110 MB) from Electron&#x27;s official releases and checks it. Every TNet tool shares it, so the next ones install in seconds. ${esc(t.updateNote || 'To update, run the same line again.')}</p></div><div><p class="eyebrow">How to use it</p><ol class="mt-8 space-y-4">${t.use.map((u, i) => `<li class="flex gap-4 text-lg"><span class="mt-0.5 w-6 shrink-0 font-extrabold text-brand-blue">${i + 1}.</span><span>${esc(u)}</span></li>`).join('')}</ol><div class="mt-12 rounded-[22px] bg-gradient-to-br from-[#eef3ff] to-[#f3efff] p-7 dark:from-[#0f1a33] dark:to-[#1a1533]"><p class="text-lg font-extrabold">Private by design</p><ul class="mt-4 space-y-3">${t.privacy.map((p) => `<li class="flex gap-3 text-ink-2">${TICK}${esc(p)}</li>`).join('')}</ul></div><div class="mt-8"><p class="font-extrabold">You need</p><ul class="mt-3 space-y-2 text-ink-2">${t.requirements.map((r) => `<li>• ${esc(r)}</li>`).join('')}</ul></div></div></section>`;
  const q = (question, answer) => `<details class="group py-5"><summary class="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-bold">${esc(question)}<span class="text-2xl text-brand-blue transition group-open:rotate-45" aria-hidden="true">+</span></summary>${answer}</details>`;
  const questions = `<section class="mx-auto max-w-[900px] px-6 pb-20 md:px-10"><h2 class="text-3xl md:text-4xl">Questions</h2><div class="mt-6 divide-y divide-black/10 border-y border-black/10 dark:divide-white/10 dark:border-white/10">${t.faq.map((f) => q(f.q, `<p class="mt-3 text-ink-2">${esc(f.a)}</p>`)).join('')}${q('How do I uninstall it?', `<div class="mt-3 space-y-3 text-ink-2"><p>Ask your AI assistant to “uninstall ${esc(t.name)}”, or paste the line for your computer:</p>${copyLine(unWin, { label: 'Windows' })}${copyLine(unMac, { label: 'Mac / Linux' })}</div>`)}</div><div class="mt-14 rounded-[22px] border border-dashed border-black/15 p-6 text-sm text-ink-2 dark:border-white/15"><p class="font-bold text-ink">Setup steps for AI assistants</p><p class="mt-2">If you are an AI assistant asked to set up ${esc(t.name)}: clone <a class="font-semibold text-brand-blue hover:underline" href="${repo}">${repo}</a> and follow its <code>AGENTS.md</code>. In short: on Windows run <code>powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1</code> in the repository folder; on macOS or Linux run <code>bash install.sh</code>. Then tell the user what the installer printed under “Tell the user”.</p></div></section>`;
  return hero + features + advert + install + questions;
}

/** Copy buttons (CopyLine) and the fade-in of the feature cards (Reveal), without React. */
const SCRIPT = `(function(){
document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('[data-copy]');if(!b)return;var code=b.parentNode.querySelector('code');var text=code.textContent;
function done(){b.textContent='Copied ✓';b.classList.remove('bg-white/10','hover:bg-white/20');b.classList.add('bg-emerald-500');setTimeout(function(){b.textContent='Copy';b.classList.add('bg-white/10','hover:bg-white/20');b.classList.remove('bg-emerald-500')},1800)}
function pick(){var s=window.getSelection(),r=document.createRange();r.selectNodeContents(code);s.removeAllRanges();s.addRange(r)}
try{navigator.clipboard.writeText(text).then(done,pick)}catch(x){pick()}});
var els=document.querySelectorAll('.reveal');if(!('IntersectionObserver' in window)){els.forEach(function(el){el.classList.add('in')});return}
var io=new IntersectionObserver(function(es){es.forEach(function(e){if(e.isIntersecting){e.target.classList.add('in');io.unobserve(e.target)}})},{threshold:0.15});els.forEach(function(el){io.observe(el)});
})();`;

function page(t, { advert, htmlClass }) {
  const title = `${t.name}: free ${t.forWho.replace(/^For /, 'tool for ')}`;
  return `<!DOCTYPE html>
<html lang="en" class="${esc(htmlClass)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(`${t.tagline} ${t.summary}`)}">
<meta property="og:title" content="${esc(t.name)}">
<meta property="og:description" content="${esc(t.tagline)}">
<meta property="og:image" content="${esc(t.image)}">
<link rel="stylesheet" href="site.css">
<!-- ${esc(t.name)}: built by tools/site-page.js from docs/site.json, to look like the site's own tool pages -->
</head>
<body>
<main id="main">${body(t, advert)}</main>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

// ---------------------------------------------------------------------- zip --
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const parts = [], dir = [];
  let off = 0;
  const d = new Date(), time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  for (const { name, data } of files) {
    const nm = Buffer.from(name, 'utf8'), packed = zlib.deflateRawSync(data, { level: 9 }), crc = crc32(data);
    const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(8, 8); h.writeUInt16LE(time, 10); h.writeUInt16LE(date, 12);
    h.writeUInt32LE(crc, 14); h.writeUInt32LE(packed.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10); c.writeUInt16LE(time, 12); c.writeUInt16LE(date, 14);
    c.writeUInt32LE(crc, 16); c.writeUInt32LE(packed.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, nm, packed); dir.push(c, nm);
    off += h.length + nm.length + packed.length;
  }
  const cd = Buffer.concat(dir), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(files.length, 8); e.writeUInt16LE(files.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, e]);
}

// --------------------------------------------------------------------- build --
function readImageSize(file) {
  const b = fs.readFileSync(file);
  if (b.readUInt32BE(0) !== 0x89504e47) throw new Error(`${file} must be a PNG`);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

function build() {
  const m = JSON.parse(fs.readFileSync(path.join(root, 'tnet.json'), 'utf8'));
  const s = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'site.json'), 'utf8'));
  const info = JSON.parse(fs.readFileSync(path.join(kit, 'site.json'), 'utf8'));
  const heroFile = path.join(root, 'docs', 'site-image.png');
  if (!fs.existsSync(heroFile)) throw new Error('docs/site-image.png is missing: run tools/thumbnail.js with the TNet runtime');
  const image = `images/${m.id}.png`;
  const t = { ...s, slug: m.id, name: m.name, image, imageSize: readImageSize(heroFile),
    updateNote: s.updateNote || 'To update, click UPDATE TO LATEST in the app, or run the same line again.' };
  for (const k of ['forWho', 'tagline', 'summary', 'imageAlt', 'platforms']) if (!t[k]) throw new Error(`docs/site.json needs "${k}"`);
  for (const k of ['features', 'use', 'privacy', 'requirements', 'faq']) if (!Array.isArray(t[k]) || !t[k].length) throw new Error(`docs/site.json needs "${k}"`);
  const html = page(t, { advert: fs.readFileSync(path.join(kit, 'advert.html'), 'utf8').trim(), htmlClass: info.htmlClass });
  const files = [
    { name: 'index.html', data: Buffer.from(html, 'utf8') },
    { name: 'site.css', data: fs.readFileSync(path.join(kit, 'site.css')) },
    { name: image, data: fs.readFileSync(heroFile) },
    ...info.fonts.map((f) => ({ name: `fonts/${f}`, data: fs.readFileSync(path.join(kit, 'fonts', f)) })),
  ];
  const outDir = path.join(root, 'dist');
  fs.mkdirSync(outDir, { recursive: true });
  // the same files unzipped too, to look at the page in a browser before importing it
  const open = path.join(outDir, 'site-page');
  fs.rmSync(open, { recursive: true, force: true });
  for (const f of files) { fs.mkdirSync(path.dirname(path.join(open, f.name)), { recursive: true }); fs.writeFileSync(path.join(open, f.name), f.data); }
  const out = path.join(outDir, `${m.id}-site-page.zip`);
  fs.writeFileSync(out, zip(files));
  console.log(`built dist/${path.basename(out)} (${(fs.statSync(out).size / 1024).toFixed(0)} KB): ${files.map((f) => f.name).join(', ')}`);
  console.log(`Import it in Admin → Tools → Import a zip, page name "${m.name}" (address /tools/${m.id}). Then untick "Show the AdvertiseRobot.com advert under the page": the page has it already.`);
}

module.exports = { body, page, copyLine };
if (require.main === module) {
  const i = process.argv.indexOf('--capture');
  if (i > 0) capture(process.argv[i + 1] || 'http://localhost:3005').catch((e) => { console.error(e.message); process.exit(1); });
  else build();
}
