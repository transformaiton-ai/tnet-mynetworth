/* ALO chat: "I bought a tennis ball for $5.50 with my card ending 9902", "how much did I spend on food last month?",
   receipts and statements dropped into the chat. Claude reads the words; the app does the math. */
const Chat = (() => {
  'use strict';
  const { $, esc, money, date, ICON } = UI;
  const C = Core;
  const D = () => App.S.data;
  const log = [];
  const pending = [];
  const reports = {};
  let busyNow = false;

  const SUGGEST = [
    'How much did I spend on food last month?',
    'I bought a tennis ball for $5.50 with my card ending 9902',
    'What did I spend on video games this year?',
    'Add my car, a Toyota Camry worth $18,000',
    'Got paid $3,200 today',
    'What is my net worth?',
  ];

  function init() {
    $('#chatForm').addEventListener('submit', (e) => { e.preventDefault(); send($('#chatInput').value); });
    $('#chatInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send($('#chatInput').value); } });
    $('#chatInput').addEventListener('input', grow);
    $('#chatClose').onclick = close;
    $('#chatAttach').onclick = () => {
      const i = document.createElement('input');
      i.type = 'file'; i.multiple = true; i.accept = 'image/*,.pdf,.csv,.txt,.ofx,.qfx';
      i.onchange = () => attach([...i.files]);
      i.click();
    };
    $('#chatMsgs').addEventListener('click', onClick);
    $('#chatPending').addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { pending.splice(+b.dataset.rm, 1); drawPending(); } });
    draw();
  }
  function grow() { const t = $('#chatInput'); t.style.height = 'auto'; t.style.height = Math.min(140, t.scrollHeight) + 'px'; }

  function open(q) {
    const c = $('#chat');
    if (c.hidden) { c.hidden = false; document.body.classList.add('chat-open'); App.render(); }
    if (q) { $('#chatInput').value = q; grow(); }
    setTimeout(() => $('#chatInput').focus(), 60);
    scroll();
  }
  function close() {
    const c = $('#chat');
    if (c.hidden) return;
    c.hidden = true; document.body.classList.remove('chat-open');
    App.render();
  }
  const toggle = () => ($('#chat').hidden ? open() : close());

  /* ------------------------------------------------------------ drawing -- */
  function push(role, text, html = '') {
    log.push({ role, text: text || '', html });
    if (log.length > 120) log.splice(0, log.length - 120);
    draw();
  }
  function draw() {
    const m = $('#chatMsgs');
    if (!log.length) {
      const name = D() && D().settings.name ? `, ${esc(D().settings.name)}` : '';
      m.innerHTML = `<div class="chat-hello"><b>Hi${name}! I'm ALO.</b><p>Tell me what you bought or earned and I'll log it. Ask me anything about your money. Drop a receipt or statement here and I'll file it.</p>
        <div class="chips">${SUGGEST.map((s) => `<button class="chip" data-q="${esc(s)}">${esc(s)}</button>`).join('')}</div></div>`;
      return;
    }
    m.innerHTML = log.map((x) => `<div class="msg ${x.role === 'alo' ? 'bot' : 'user'}">${x.text ? `<div class="bubble">${fmt(x.text)}</div>` : ''}${x.html || ''}</div>`).join('') + (busyNow ? '<div class="msg bot"><div class="bubble typing"><i></i><i></i><i></i></div></div>' : '');
    scroll();
  }
  const fmt = (s) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\n/g, '<br>');
  function scroll() { const m = $('#chatMsgs'); requestAnimationFrame(() => { m.scrollTop = m.scrollHeight; }); }
  function setBusy(v) { busyNow = v; Alo.think(v); $('#chatSend').disabled = v; draw(); }

  function attach(files) {
    files.filter(Boolean).forEach((f) => pending.push(f));
    drawPending();
    open();
    if (pending.length) $('#chatInput').placeholder = 'Add a note (e.g. "paid with card 9902") or press Send';
  }
  function drawPending() {
    $('#chatPending').innerHTML = pending.map((f, i) => `<span class="pend">${/^image\//.test(f.type) ? '🖼️' : /pdf/i.test(f.type + f.name) ? '📄' : '📊'} ${esc(f.name || 'pasted image')}<button type="button" data-rm="${i}" title="Remove">${ICON.x}</button></span>`).join('');
    $('#chatPending').hidden = !pending.length;
    if (!pending.length) $('#chatInput').placeholder = 'Tell ALO what you spent, or ask anything…';
  }

  function onClick(e) {
    const chip = e.target.closest('[data-q]');
    if (chip) { send(chip.dataset.q); return; }
    const b = e.target.closest('[data-c]');
    if (!b) return;
    const k = b.dataset.c;
    if (k === 'undo') { App.undo(); b.closest('.act-card').classList.add('undone'); b.remove(); }
    else if (k === 'tx') { const r = reports[b.dataset.id]; if (r) App.go('transactions', { account: r.account || '', tx: { period: r.period, category: r.category, type: r.type, q: r.q } }); }
    else if (k === 'settings') App.go('settings');
  }

  /* --------------------------------------------------------------- send -- */
  async function send(raw) {
    if (busyNow) return;
    const text = String(raw || '').trim();
    const files = pending.splice(0);
    drawPending();
    if (!text && !files.length) return;
    $('#chatInput').value = ''; grow();
    push('user', text || '', files.length ? `<div class="files">${files.map((f) => `<span>📎 ${esc(f.name || 'image')}</span>`).join('')}</div>` : '');
    if (files.length) return handleFiles(files, text);

    const ai = App.S.ai || {};
    if (ai.engine === 'none') return local(text, true);
    setBusy(true);
    let out;
    try {
      out = await Host.call('ai:run', C.promptChat(context(), history(), text));
    } catch (e) {
      setBusy(false);
      if (local(text, false)) return;
      push('alo', `Hmm, I couldn't reach my brain: ${e.message}`);
      return;
    }
    setBusy(false);
    let j;
    try { j = C.parseJson(out); } catch { j = { reply: String(out || '').trim().slice(0, 800), actions: [] }; }
    const res = run(Array.isArray(j.actions) ? j.actions : []);
    push('alo', j.reply || (res.html ? '' : 'Done!'), res.html);
    if (!res.reacted) Alo.wave();
  }

  function history() {
    return log.slice(-7, -1).filter((x) => x.text).map((x) => ({ role: x.role === 'user' ? 'user' : 'alo', text: x.text.slice(0, 500) })).slice(-6);
  }
  function context() {
    const t = C.totals(D());
    return {
      accounts: D().accounts.filter((a) => !a.archived), today: C.today(), weekday: new Date().toLocaleDateString('en-US', { weekday: 'long' }),
      netWorth: t.netWorth.toFixed(2), assets: t.assets.toFixed(2), debts: t.debts.toFixed(2),
    };
  }

  /** Without Claude: simple entries and a couple of plain questions. Returns true when handled. */
  function local(text, explain) {
    const p = C.quickParse(text, D().accounts);
    if (p) {
      const res = run([p]);
      push('alo', 'Logged it!', res.html);
      return true;
    }
    if (/net ?worth|how much (am i|do i have)|worth\b/i.test(text)) {
      const t = C.totals(D());
      push('alo', `You're worth **${money(t.netWorth, { show: true })}**: ${money(t.assets, { show: true })} in things you own minus ${money(t.debts, { show: true })} you owe.`);
      return true;
    }
    if (explain) push('alo', 'I can log simple things without AI, like "spent $12 at Chipotle with card 9902". For questions, receipts and statements I need Claude.', `<div class="act-card"><button class="btn small primary" data-c="settings">Set up ALO's brain</button></div>`);
    return false;
  }

  /* ----------------------------------------------------------- actions -- */
  function findAcc(id, last4) {
    let a = id && App.acc(id);
    if (!a && last4) a = D().accounts.find((x) => x.last4 === String(last4).slice(-4));
    if (!a && id) a = D().accounts.find((x) => x.name.toLowerCase() === String(id).toLowerCase());
    return a || null;
  }

  function run(actions) {
    const out = { html: '', net: 0, what: '', changed: false, reacted: false };
    const muts = actions.filter((a) => a && a.type && a.type !== 'report');
    if (muts.length) App.checkpoint('ALO chat');
    for (const a of actions) {
      if (!a || !a.type) continue;
      try {
        if (a.type === 'add_transaction') {
          const acc = findAcc(a.accountId, a.last4);
          if (!acc) throw new Error('I couldn\'t find that account. Which card or account was it?');
          const tx = App.addTxn({ accountId: acc.id, date: C.parseDate(a.date) || C.today(), amount: Number(a.amount), description: a.description || a.merchant, merchant: a.merchant || '', category: a.category, source: 'chat', notes: a.notes || '' }, { noCheckpoint: true, noCommit: true });
          if (C.kindOf(tx) !== 'transfer') { out.net += tx.amount; out.what = tx.description; }
          out.changed = true;
          out.html += card(tx.amount > 0 ? '💰' : '🧾', `${App.amt(tx.amount)} <b>${esc(tx.description)}</b> ${App.pill(tx.category)}`, `${App.accLabel(acc)} · ${date(tx.date)}`, `<button class="link" data-act="editTxn" data-id="${tx.id}">Edit</button>`);
        } else if (a.type === 'transfer') {
          const f = findAcc(a.fromId), t = findAcc(a.toId);
          const amt = Math.abs(C.round2(Number(a.amount) || 0));
          if (!f || !t || f === t || !amt) throw new Error('I couldn\'t tell which two accounts to move money between.');
          const d = C.parseDate(a.date) || C.today();
          const desc = a.description || (C.isDebt(t) ? `Payment to ${t.name}` : `Transfer to ${t.name}`);
          const x = App.addTxn({ accountId: f.id, amount: -amt, date: d, description: desc, category: 'transfer', source: 'chat' }, { noCheckpoint: true, noCommit: true });
          const y = App.addTxn({ accountId: t.id, amount: amt, date: d, description: desc, category: 'transfer', source: 'chat' }, { noCheckpoint: true, noCommit: true });
          x.transferId = y.transferId = C.uid('tr');
          out.changed = true;
          out.html += card('⇄', `<b>${money(amt, { show: true })}</b> moved`, `${App.accLabel(f)} → ${App.accLabel(t)} · ${date(d)}`);
        } else if (a.type === 'add_account') {
          const type = C.TYPES[a.accountType] ? a.accountType : 'otherAsset';
          const acc = App.addAccount({ name: a.name, type, balance: Math.abs(Number(a.balance) || 0), institution: a.institution || '', last4: a.last4 || '', creditLimit: a.creditLimit || undefined });
          const worth = C.balanceOf(acc);
          out.net += C.isDebt(acc) ? -worth : worth; out.what = acc.name;
          out.changed = true;
          out.html += card(C.typeOf(acc).icon, `<b>${esc(acc.name)}</b> added`, `${esc(C.typeOf(acc).label)} · ${C.isDebt(acc) ? 'owes ' : ''}${money(worth)}`, `<button class="link" data-act="editAccount" data-id="${acc.id}">Edit</button>`);
        } else if (a.type === 'update_balance') {
          const acc = findAcc(a.accountId, a.last4);
          const v = Math.abs(C.round2(Number(a.balance)));
          if (!acc || !Number.isFinite(v)) throw new Error('I couldn\'t tell which account to update.');
          const diff = C.round2(v - (Number(acc.balance) || 0));
          if (diff) {
            D().transactions.push({ id: C.uid('t'), accountId: acc.id, date: C.today(), amount: C.isDebt(acc) ? -diff : diff, description: a.note || (C.typeOf(acc).tx ? 'Balance correction' : 'Value update'), merchant: '', category: 'adjustment', source: 'chat', applied: true, createdAt: new Date().toISOString() });
            acc.balance = v; acc.balanceAsOf = C.today(); acc.updatedAt = new Date().toISOString();
            out.net += C.isDebt(acc) ? -diff : diff; out.what = acc.name;
            out.changed = true;
          }
          out.html += card(C.typeOf(acc).icon, `<b>${esc(acc.name)}</b> is now ${money(v)}`, diff ? `${money(C.isDebt(acc) ? -diff : diff, { sign: true })} for your net worth` : 'No change');
        } else if (a.type === 'report') {
          out.html += report(a);
        }
      } catch (e) { out.html += `<div class="act-card err">${esc(e.message)}</div>`; }
    }
    if (out.changed) {
      out.html += `<div class="act-undo"><button class="link small" data-c="undo">Undo</button></div>`;
      App.commit();
      if (out.net) { App.react(out.net, out.what); out.reacted = true; }
    } else if (muts.length) App.S.undo.pop();
    return out;
  }
  function card(icon, title, sub, extra = '') {
    return `<div class="act-card"><span class="ac-ico">${icon}</span><div class="ac-txt"><div>${title}</div><small>${sub}</small></div>${extra}</div>`;
  }

  /* ----------------------------------------------------------- reports -- */
  const PERIODS = ['thisMonth', 'lastMonth', 'thisYear', 'lastYear', 'last30', 'last90'];
  function expandCats(list) {
    const out = new Set();
    (Array.isArray(list) ? list : list ? [list] : []).forEach((c) => {
      const k = String(c).trim();
      if (C.CAT[k]) { out.add(k); return; }
      const g = C.CATEGORIES.filter((x) => x.group.toLowerCase() === k.toLowerCase());
      if (g.length) { g.forEach((x) => out.add(x.id)); return; }
      const n = C.CATEGORIES.find((x) => x.name.toLowerCase() === k.toLowerCase());
      if (n) out.add(n.id);
    });
    return [...out];
  }
  function report(r) {
    const from = C.parseDate(r.from) || '0000-01-01';
    const to = C.parseDate(r.to) || C.today();
    const cats = expandCats(r.categories);
    const accountIds = (r.accountIds || []).map((id) => findAcc(id)).filter(Boolean).map((a) => a.id);
    const kind = r.kind === 'income' ? 'income' : r.kind === 'both' ? '' : 'expense';
    const s = C.summarize(D(), { from, to, categories: cats, accountIds, search: r.search || '', kind: kind || undefined });
    const total = kind === 'income' ? s.income : kind === 'expense' ? s.expense : C.round2(s.income - s.expense);

    // what and when, in words
    const groups = [...new Set(cats.map((c) => C.cat(c).group))];
    const wholeGroups = groups.filter((g) => C.CATEGORIES.filter((x) => x.group === g).every((x) => cats.includes(x.id)));
    const what = cats.length ? (wholeGroups.length === groups.length ? wholeGroups.join(' & ') : cats.map((c) => C.cat(c).name).join(', ')) : r.search ? `“${r.search}”` : kind === 'income' ? '' : 'everything';
    const pk = PERIODS.find((k) => { const p = C.periodRange(k); return p.from === from && p.to === to; });
    const when = pk ? (pk === 'last30' || pk === 'last90' ? `in the ${C.periodRange(pk).label.toLowerCase()}` : pk === 'thisYear' ? 'this year' : `in ${C.periodRange(pk).label}`) : from === '0000-01-01' ? 'so far' : `from ${date(from, { year: true })} to ${date(to, { year: true })}`;
    const accTxt = accountIds.length ? ` with ${accountIds.map((id) => App.accLabel(App.acc(id))).join(', ')}` : '';
    const n = s.count;
    const sentence = kind === 'income'
      ? `You received <b>${money(total, { show: true })}</b>${what ? ` from ${esc(what)}` : ''} ${when}${accTxt} (${n} deposit${n === 1 ? '' : 's'}).`
      : kind === 'expense'
        ? `You spent <b>${money(total, { show: true })}</b> on ${esc(what)} ${when}${accTxt} (${n} transaction${n === 1 ? '' : 's'}).`
        : `${when[0].toUpperCase() + when.slice(1)}: <b>${money(s.income, { show: true })}</b> in, <b>${money(s.expense, { show: true })}</b> out, so you ${total >= 0 ? 'kept' : 'were short'} <b>${money(Math.abs(total), { show: true })}</b>.`;

    // breakdown
    const by = r.breakdown || (cats.length === 1 || r.search ? 'merchant' : 'category');
    const agg = {};
    s.list.forEach((t) => {
      const v = kind === 'income' ? t.amount : kind === 'expense' ? -t.amount : Math.abs(t.amount);
      const k = by === 'merchant' ? (t.merchant || C.cleanMerchant(t.description)) : by === 'month' ? C.monthKey(t.date) : by === 'account' ? t.accountId : t.category;
      agg[k] = (agg[k] || 0) + v;
    });
    let rows = Object.entries(agg).filter(([, v]) => v > 0.004);
    rows = by === 'month' ? rows.sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-12) : rows.sort((a, b) => b[1] - a[1]).slice(0, 6);
    const max = Math.max(1, ...rows.map((x) => x[1]));
    const label = (k) => by === 'category' ? `${C.cat(k).emoji} ${esc(C.cat(k).name)}` : by === 'month' ? esc(C.monthLabel(k, true) + ' ' + k.slice(2, 4)) : by === 'account' ? App.accLabel(App.acc(k)) : esc(k);
    const color = (k) => (by === 'category' ? C.cat(k).color : kind === 'income' ? 'var(--green)' : 'var(--cyan)');

    const id = C.uid('r');
    reports[id] = { period: pk || 'all', category: cats.length === 1 ? cats[0] : wholeGroups.length === 1 && groups.length === 1 ? 'g:' + wholeGroups[0] : '', type: kind, q: r.search || '', account: accountIds.length === 1 ? accountIds[0] : '' };
    return `<div class="rep-card">
      <div class="rc-head"><span>${esc(r.title || 'Report')}</span>${n ? `<button class="link small" data-c="tx" data-id="${id}">See them →</button>` : ''}</div>
      <div class="rc-big ${kind === 'income' || total >= 0 && !kind ? 'pos' : ''}">${money(kind ? total : total, { show: true })}</div>
      <p class="rc-sent">${n ? sentence : `I found nothing for that ${when}. Try a wider date range, or check that the transactions are imported.`}</p>
      ${rows.length > 1 ? `<div class="rc-bars">${rows.map(([k, v]) => `<div class="rc-row"><span class="l">${label(k)}</span><span class="bar"><i style="width:${Math.max(3, (v / max) * 100).toFixed(1)}%;background:${color(k)}"></i></span><span class="v">${money(v, { show: true, whole: v >= 1000 })}</span></div>`).join('')}</div>` : ''}
    </div>`;
  }

  /* ------------------------------------------------------------- files -- */
  async function handleFiles(files, note) {
    const docs = files.filter((f) => /^image\//.test(f.type) || /\.pdf$/i.test(f.name || '') || /pdf/.test(f.type));
    const other = files.filter((f) => !docs.includes(f));
    if (other.length) {
      push('alo', `Opening ${other.length === 1 ? other[0].name : other.length + ' files'}. Check the preview and press Import.`);
      await Flows.importFiles(other, {});
    }
    if (!docs.length) return;
    if ((App.S.ai || {}).engine === 'none') { local('', true); return; }
    setBusy(true);
    try {
      const payloads = await Promise.all(docs.map(Flows.fileToPayload));
      const before = D().transactions.length;
      const isImg = docs.every((f) => /^image\//.test(f.type));
      const r = await Flows.aiRead(payloads, { note, receipt: isImg && docs.length === 1 }, isImg ? 'Reading your picture…' : 'Reading your statement…');
      setBusy(false);
      if (r && r.added) {
        const t = r.added;
        push('alo', `Got it! Filed the receipt on ${r.account.name}${r.account.last4 ? ' ••' + r.account.last4 : ''}.`, card('🧾', `${App.amt(t.amount)} <b>${esc(t.description)}</b> ${App.pill(t.category)}`, `${App.accLabel(r.account)} · ${date(t.date)}${t.notes ? ' · ' + esc(t.notes.slice(0, 80)) : ''}`, `<button class="link" data-act="editTxn" data-id="${t.id}">Edit</button>`));
      } else if (r && r.needsAccount) {
        push('alo', r.last4 ? `This was paid with a card ending ${r.last4}, which I don't know yet. Pick the account in the form, or add the card first.` : 'I read the receipt. Which account did you pay with? Pick it in the form.');
      } else {
        const added = D().transactions.length - before;
        push('alo', added > 0 ? `Done! ${added} transaction${added === 1 ? '' : 's'} added.` : 'Okay, nothing was added.');
      }
    } catch (e) {
      setBusy(false);
      if (e.message !== 'no-ai') push('alo', `I couldn't read that: ${e.message}`);
    }
  }

  /** forgets the conversation (Erase everything, and the GIF recorder between scenes) */
  const clear = () => { log.length = 0; draw(); };
  return { init, open, close, toggle, send, attach, clear };
})();
