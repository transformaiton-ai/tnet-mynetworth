/* Small page helpers: formatting, escaping, modals, toasts and the SVG charts. */
const UI = (() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let privacy = false;

  const nf2 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const nf0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 0 });
  /** money(1234.5) "$1,234.50"; {sign:true} "+$1,234.50"; {short:true} "$1.2k"; {whole:true} "$1,235" */
  function money(n, o = {}) {
    n = Number(n) || 0;
    if (privacy && !o.show) return '$•••••';
    const a = Math.abs(n);
    let s;
    if (o.short && a >= 1000) s = '$' + (a >= 1e6 ? (a / 1e6).toFixed(a >= 1e7 ? 1 : 2).replace(/\.?0+$/, '') + 'M' : (a / 1e3).toFixed(a >= 1e5 ? 0 : 1).replace(/\.0$/, '') + 'k');
    else s = (o.whole ? nf0 : nf2).format(a);
    if (n < 0) return '−' + s;
    return (o.sign && n > 0 ? '+' : '') + s;
  }
  const MON3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function date(s, o = {}) {
    if (!s) return '';
    const [y, m, d] = s.split('-').map(Number);
    const thisYear = new Date().getFullYear();
    return `${MON3[m - 1]} ${d}${y !== thisYear || o.year ? ', ' + y : ''}`;
  }
  function ago(isoStr) {
    if (!isoStr) return 'never';
    const s = (Date.now() - new Date(isoStr)) / 1000;
    if (s < 60) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' d ago';
  }
  function greeting() { const h = new Date().getHours(); return h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; }

  /* ----------------------------------------------------------- toasts -- */
  let toastTimer = 0;
  function toast(text, o = {}) {
    const t = $('#toast');
    $('#toastText').textContent = text;
    const b = $('#toastBtn');
    b.hidden = !o.action;
    b.textContent = o.action || '';
    b.onclick = () => { t.hidden = true; o.onAction && o.onAction(); };
    t.className = 'toast' + (o.kind ? ' ' + o.kind : '');
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, o.ms || (o.action ? 7000 : 3200));
  }

  /* ----------------------------------------------------------- modals -- */
  const stack = [];
  /**
   * @param {{title: string, body: string, wide?: boolean, cls?: string, onMount?: (root: HTMLElement, close: Function) => void, onClose?: Function, dismiss?: boolean}} o
   */
  function modal(o) {
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = `<div class="modal ${o.wide ? 'wide' : ''} ${o.cls || ''}" role="dialog" aria-modal="true">
      <div class="modal-head"><h3>${o.title}</h3><button class="icon-btn" data-close aria-label="Close">${ICON.x}</button></div>
      <div class="modal-body">${o.body}</div></div>`;
    document.body.appendChild(wrap);
    let closed = false;
    const close = (v) => {
      if (closed) return; closed = true;
      wrap.classList.add('out');
      setTimeout(() => wrap.remove(), 160);
      const i = stack.indexOf(close); if (i >= 0) stack.splice(i, 1);
      o.onClose && o.onClose(v);
    };
    stack.push(close);
    wrap.addEventListener('mousedown', (e) => { if (e.target === wrap && o.dismiss !== false) close(); });
    wrap.querySelector('[data-close]').onclick = () => close();
    const root = wrap.querySelector('.modal');
    o.onMount && o.onMount(root, close);
    const first = root.querySelector('[autofocus]');
    if (first) setTimeout(() => first.focus(), 30);
    return { root, close };
  }
  const closeTop = () => { const c = stack[stack.length - 1]; if (c) { c(); return true; } return false; };
  const confirmBox = (title, text, okLabel = 'Delete', danger = true) => new Promise((resolve) => {
    let v = false;
    modal({
      title: esc(title), cls: 'small',
      body: `<p class="muted">${esc(text)}</p><div class="modal-actions"><button class="btn ghost" data-no>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" data-yes autofocus>${esc(okLabel)}</button></div>`,
      onMount: (r, close) => { r.querySelector('[data-no]').onclick = () => close(); r.querySelector('[data-yes]').onclick = () => { v = true; close(); }; },
      onClose: () => resolve(v),
    });
  });

  /* ----------------------------------------------------------- charts -- */
  function donut(segs, o = {}) {
    const size = o.size || 180, th = o.thickness || 22, r = (size - th) / 2, c = size / 2, C = 2 * Math.PI * r;
    const total = segs.reduce((s, x) => s + Math.max(0, x.value), 0);
    let off = 0;
    const arcs = total > 0 ? segs.filter((s) => s.value > 0).map((s) => {
      const len = (s.value / total) * C;
      const gap = segs.length > 1 ? Math.min(3, len / 3) : 0;
      const a = `<circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="${s.color}" stroke-width="${th}" stroke-dasharray="${Math.max(0, len - gap)} ${C}" stroke-dashoffset="${-off}" transform="rotate(-90 ${c} ${c})" stroke-linecap="butt"><title>${esc(s.label)}: ${money(s.value)}</title></circle>`;
      off += len;
      return a;
    }).join('') : '';
    return `<svg class="donut" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}"><circle cx="${c}" cy="${c}" r="${r}" fill="none" stroke="rgba(160,190,255,.08)" stroke-width="${th}"/>${arcs}</svg>`;
  }

  function niceMax(v) {
    if (v <= 0) return 100;
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const n = v / p;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
  }

  /** Income vs spending bars per month. */
  function bars(items, o = {}) {
    const W = o.w || 560, Hh = o.h || 190, pl = 44, pb = 22, pt = 8;
    const max = niceMax(Math.max(1, ...items.map((i) => Math.max(i.income, i.expense))));
    const cw = (W - pl) / Math.max(1, items.length), bw = Math.min(16, cw / 3.2);
    const y = (v) => pt + (Hh - pb - pt) * (1 - v / max);
    let g = '';
    for (let k = 0; k <= 4; k++) {
      const v = (max / 4) * k, yy = y(v);
      g += `<line x1="${pl}" x2="${W}" y1="${yy}" y2="${yy}" class="grid"/><text x="${pl - 8}" y="${yy + 4}" class="axis" text-anchor="end">${privacy ? '' : money(v, { short: true, whole: true })}</text>`;
    }
    items.forEach((it, i) => {
      const x = pl + cw * i + cw / 2;
      g += `<rect x="${x - bw - 1.5}" y="${y(it.income)}" width="${bw}" height="${Math.max(0, Hh - pb - y(it.income))}" rx="3" class="bar-in"><title>${esc(it.label)} income ${money(it.income)}</title></rect>`;
      g += `<rect x="${x + 1.5}" y="${y(it.expense)}" width="${bw}" height="${Math.max(0, Hh - pb - y(it.expense))}" rx="3" class="bar-out"><title>${esc(it.label)} spent ${money(it.expense)}</title></rect>`;
      g += `<text x="${x}" y="${Hh - 6}" class="axis" text-anchor="middle">${esc(it.label)}</text>`;
    });
    return `<svg class="chart" viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="none">${g}</svg>`;
  }

  /** Net worth line with a soft fill. */
  function area(points, o = {}) {
    const W = o.w || 600, Hh = o.h || 120, p = 4;
    if (points.length < 2) return `<svg class="chart area" viewBox="0 0 ${W} ${Hh}"></svg>`;
    const vals = points.map((q) => q.value);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    if (hi === lo) { hi += 1; lo -= 1; }
    const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
    const t0 = +Core.toDate(points[0].date), t1 = +Core.toDate(points[points.length - 1].date) || t0 + 1;
    const X = (d) => p + (W - 2 * p) * ((+Core.toDate(d) - t0) / Math.max(1, t1 - t0));
    const Y = (v) => p + (Hh - 2 * p) * (1 - (v - lo) / (hi - lo));
    const pts = points.map((q) => [X(q.date), Y(q.value)]);
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i], mx = (x0 + x1) / 2;
      d += ` C${mx},${y0} ${mx},${y1} ${x1},${y1}`;
    }
    const last = pts[pts.length - 1];
    return `<svg class="chart area" viewBox="0 0 ${W} ${Hh}" preserveAspectRatio="none">
      <defs><linearGradient id="nwFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--green)" stop-opacity=".32"/><stop offset="1" stop-color="var(--green)" stop-opacity="0"/></linearGradient></defs>
      <path d="${d} L${last[0]},${Hh} L${pts[0][0]},${Hh} Z" fill="url(#nwFill)"/>
      <path d="${d}" fill="none" stroke="var(--green)" stroke-width="2.4" vector-effect="non-scaling-stroke"/>
      <circle cx="${last[0]}" cy="${last[1]}" r="4" fill="var(--green)" class="pulse-dot"/></svg>`;
  }

  /* ------------------------------------------------------------ icons -- */
  const svg = (d, w = 2) => `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}" fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  const ICON = {
    x: svg('M6.5 6.5l11 11M17.5 6.5l-11 11'),
    plus: svg('M12 5v14M5 12h14', 2.4),
    minus: svg('M5 12h14', 2.4),
    home: svg('M4 11l8-7 8 7v8.5a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1z'),
    wallet: svg('M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3M4 7.5V17a2 2 0 0 0 2 2h13a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1H6.5A2.5 2.5 0 0 1 4 7.5zM16 13.5h.01'),
    list: svg('M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01'),
    chart: svg('M4 20V10M10 20V4M16 20v-7M22 20H2'),
    upload: svg('M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3'),
    gear: svg('M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19.4 13.5l1.6 1.2-2 3.4-1.9-.7a7.6 7.6 0 0 1-2 1.2L14.8 21h-4l-.3-2.2a7.6 7.6 0 0 1-2-1.2l-1.9.8-2-3.5 1.6-1.2a7.7 7.7 0 0 1 0-2.4L4.6 9.9l2-3.5 1.9.8a7.6 7.6 0 0 1 2-1.2L10.8 3h4l.3 2.2a7.6 7.6 0 0 1 2 1.2l1.9-.8 2 3.5-1.6 1.2a7.7 7.7 0 0 1 0 2.4z', 1.7),
    chat: svg('M4 5h16v11H9l-5 4z'),
    eye: svg('M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'),
    eyeOff: svg('M3 3l18 18M10.6 5.1A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A17.6 17.6 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2'),
    receipt: svg('M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3'),
    camera: svg('M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z'),
    send: svg('M5 12l15-8-6 16-2.5-6.5z'),
    clip: svg('M20 11.5l-7.8 7.8a5 5 0 0 1-7.1-7.1l8.2-8.2a3.3 3.3 0 0 1 4.7 4.7l-8.2 8.2a1.7 1.7 0 0 1-2.4-2.4l7.5-7.5'),
    edit: svg('M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4'),
    trash: svg('M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3'),
    swap: svg('M5 8h13l-3.5-3.5M19 16H6l3.5 3.5'),
    bank: svg('M3 10h18L12 4zM5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18'),
    refresh: svg('M20 11a8 8 0 0 0-14.7-4.3M4 5v4h4M4 13a8 8 0 0 0 14.7 4.3M20 19v-4h-4'),
    search: svg('M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4'),
    spark: svg('M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8zM19 16l.8 2.2 2.2.8-2.2.8L19 22l-.8-2.2-2.2-.8 2.2-.8z', 1.6),
    up: svg('M12 19V5M5 12l7-7 7 7'),
    down: svg('M12 5v14M5 12l7 7 7-7'),
    folder: svg('M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z'),
    link: svg('M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'),
    dots: svg('M5 12h.01M12 12h.01M19 12h.01', 3),
  };

  return {
    $, $$, esc, money, date, ago, greeting, toast, modal, closeTop, confirm: confirmBox, donut, bars, area, ICON,
    setPrivacy: (v) => { privacy = !!v; document.body.classList.toggle('privacy', privacy); },
    get privacy() { return privacy; },
  };
})();
