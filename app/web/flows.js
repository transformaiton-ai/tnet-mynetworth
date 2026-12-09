/* TNet MyNetWorth flows: adding things, importing files (no duplicates), receipts, Plaid, prices, settings. */
const Flows = (() => {
  'use strict';
  const { $, $$, esc, money, date, ICON } = UI;
  const C = Core;
  const S = () => App.S;
  const D = () => App.S.data;

  /* ------------------------------------------------------------ helpers -- */
  function busy(text) {
    const b = $('#busy');
    $('#busyText').textContent = text;
    b.hidden = false;
    Alo.think(true);
    return () => { b.hidden = true; Alo.think(false); };
  }
  const ctx = () => ({ today: C.today(), weekday: new Date().toLocaleDateString('en-US', { weekday: 'long' }) });
  const txAccounts = () => D().accounts.filter((a) => C.typeOf(a).tx && !a.archived);

  /** Runs a prompt through Claude (Claude Code or API key). Throws a friendly error. */
  async function ai(req, files = []) {
    const s = S().ai;
    if (!s || s.engine === 'none') {
      const st = await Host.call('ai:status').catch(() => null);
      if (st) { S().ai = st; aiBadge(); }
      if (!st || st.engine === 'none') { needAi(); throw new Error('no-ai'); }
    }
    return Host.call('ai:run', { system: req.system, prompt: req.prompt, files });
  }
  function needAi() {
    if (Host.artifact) {
      UI.modal({
        title: 'ALO needs Claude for this', cls: 'small',
        body: `<p>Reading receipts, statements and screenshots, sorting unknown merchants and answering questions use Claude, with <b>your own</b> Claude account.</p>
          <p>Open TNet MyNetWorth inside Claude while you're signed in, and choose <b>Allow</b> when Claude asks.</p>
          <p class="muted">CSV imports, manual entries and reports work without it.</p>
          <div class="modal-actions"><button class="btn primary" data-x autofocus>OK</button></div>`,
        onMount: (r, close) => { r.querySelector('[data-x]').onclick = close; },
      });
      return;
    }
    UI.modal({
      title: 'ALO needs Claude for this', cls: 'small',
      body: `<p>Reading receipts, statements and screenshots, sorting unknown merchants and answering questions use Claude, with <b>your own</b> account:</p>
        <ul class="ticks"><li><b>Claude Code</b> installed and signed in on this computer (no key needed), or</li><li>an <b>Anthropic API key</b> saved in Settings.</li></ul>
        <p class="muted">CSV imports, manual entries and reports work without it.</p>
        <div class="modal-actions"><button class="btn ghost" data-x="code">Get Claude Code</button><button class="btn primary" data-x="settings" autofocus>Open Settings</button></div>`,
      onMount: (r, close) => {
        r.querySelector('[data-x=code]').onclick = () => Host.call('open:external', 'https://claude.com/product/claude-code');
        r.querySelector('[data-x=settings]').onclick = () => { close(); App.go('settings'); };
      },
    });
  }
  function aiBadge() {
    const s = S().ai || {};
    const el = $('#aiBadge');
    if (!el) return;
    el.className = 'ai-badge ' + (s.engine === 'none' ? 'off' : 'on');
    el.textContent = s.engine === 'claude-code' ? 'Claude Code' : s.engine === 'api' ? 'API key' : s.engine === 'claude' ? 'Claude' : 'AI off';
    el.title = s.engine === 'none' ? (Host.artifact ? 'Allow Claude when it asks, signed in to Claude' : 'Install Claude Code or add an API key in Settings') : 'ALO thinks with ' + el.textContent;
  }

  async function fileToPayload(f) {
    if (/^image\//.test(f.type) && f.type !== 'image/gif') {
      // shrink big phone photos: faster and within Claude's image limits
      const url = URL.createObjectURL(f);
      try {
        const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
        const k = Math.min(1, 2000 / Math.max(img.width, img.height));
        const cv = document.createElement('canvas');
        cv.width = Math.round(img.width * k); cv.height = Math.round(img.height * k);
        const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
        const data = cv.toDataURL('image/jpeg', 0.88).split(',')[1];
        return { name: (f.name || 'image').replace(/\.\w+$/, '') + '.jpg', type: 'image/jpeg', data };
      } finally { URL.revokeObjectURL(url); }
    }
    const buf = new Uint8Array(await f.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return { name: f.name || 'file', type: f.type || 'application/octet-stream', data: btoa(bin) };
  }

  /* ---------------------------------------------------------- quick add -- */
  function quickAdd(kind = 'expense', accountId, pre = {}) {
    const accs = txAccounts();
    if (!accs.length) {
      UI.modal({ title: 'First, add an account', cls: 'small', body: `<p>Expenses go on a card, bank account or cash. Add one and I'll remember it.</p><div class="modal-actions"><button class="btn primary" data-x autofocus>${ICON.plus}Add an account</button></div>`, onMount: (r, close) => { r.querySelector('[data-x]').onclick = () => { close(); editAccount(null); }; } });
      return;
    }
    const def = accountId || pre.accountId || (App.acc(D().lastAccount) && C.typeOf(App.acc(D().lastAccount)).tx ? D().lastAccount : accs[0].id);
    let k = kind, catTouched = !!pre.category;
    UI.modal({
      title: '', cls: 'qa',
      body: `<form class="qa-form" autocomplete="off">
        <div class="seg big"><button type="button" data-k="expense">− Money out</button><button type="button" data-k="income">+ Money in</button><button type="button" data-k="transfer">⇄ Transfer</button></div>
        ${pre.note ? `<p class="note">${esc(pre.note)}</p>` : ''}
        <label class="amount-big"><span>$</span><input id="qaAmt" inputmode="decimal" placeholder="0.00" value="${pre.amount ? Math.abs(pre.amount).toFixed(2) : ''}" autofocus></label>
        <input id="qaDesc" class="inp" placeholder="What was it? e.g. Tennis ball at Dick's" maxlength="140" value="${esc(pre.description || '')}">
        <div class="row2">
          <label>Account<select id="qaAcc" class="inp">${App.accOptions(def, { txOnly: true })}</select></label>
          <label>Date<input id="qaDate" class="inp" type="date" value="${pre.date || C.today()}" max="${C.addDays(C.today(), 366)}"></label>
        </div>
        <label>Category<select id="qaCat" class="inp">${App.catOptions(pre.category || 'other')}</select></label>
        <label><span>Note <small class="muted">(optional)</small></span><input id="qaNote" class="inp" value="${esc(pre.notes || '')}" maxlength="300"></label>
        <div class="modal-actions"><button type="button" class="btn ghost" data-x="receipt">${ICON.camera}From a receipt</button><span class="grow"></span><button type="submit" class="btn primary" id="qaSave">Add</button></div>
      </form>`,
      onMount: (r, close) => {
        const setK = (v) => {
          if (v === 'transfer') { close(); transfer(r.querySelector('#qaAcc').value); return; }
          k = v;
          r.querySelectorAll('[data-k]').forEach((b) => b.classList.toggle('on', b.dataset.k === k));
          r.classList.toggle('in', k === 'income');
          r.querySelector('.modal-head h3').textContent = k === 'income' ? 'Add money in' : 'Add an expense';
          r.querySelector('#qaSave').textContent = k === 'income' ? 'Add income' : 'Add expense';
          if (!catTouched) guess();
        };
        const guess = () => {
          const d = r.querySelector('#qaDesc').value;
          const c = C.categorize(d, k === 'income' ? 1 : -1, D().rules) || (k === 'income' ? (/pay|salary|wage/i.test(d) ? 'salary' : 'other_income') : 'other');
          r.querySelector('#qaCat').value = c;
        };
        r.querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => setK(b.dataset.k); });
        r.querySelector('#qaDesc').oninput = () => { if (!catTouched) guess(); };
        r.querySelector('#qaCat').onchange = () => { catTouched = true; };
        r.querySelector('[data-x=receipt]').onclick = () => { close(); pickFiles({ receipt: true, accountId: r.querySelector('#qaAcc').value }); };
        setK(k);
        r.querySelector('form').onsubmit = (e) => {
          e.preventDefault();
          const v = C.parseAmount(r.querySelector('#qaAmt').value);
          if (!v) { r.querySelector('#qaAmt').focus(); r.querySelector('.amount-big').classList.add('err'); return; }
          try {
            App.addTxn({
              accountId: r.querySelector('#qaAcc').value, amount: k === 'income' ? Math.abs(v) : -Math.abs(v), date: r.querySelector('#qaDate').value || C.today(),
              description: r.querySelector('#qaDesc').value.trim() || (k === 'income' ? 'Money in' : 'Expense'), category: r.querySelector('#qaCat').value,
              notes: r.querySelector('#qaNote').value.trim(), source: pre.source || 'manual',
            });
            close();
            UI.toast('Added.', { action: 'Undo', onAction: App.undo });
          } catch (err) { UI.toast(err.message, { kind: 'bad' }); }
        };
      },
    });
  }

  function editTxn(id) {
    const t = D().transactions.find((x) => x.id === id);
    if (!t) return;
    const out = t.amount < 0;
    UI.modal({
      title: 'Edit transaction',
      body: `<form class="qa-form" autocomplete="off">
        ${t.bankDescription ? `<p class="note">Bank says: <b>${esc(t.bankDescription)}</b></p>` : ''}
        <div class="row2"><label>Amount<div class="amt-edit"><select id="etDir" class="inp"><option value="-1" ${out ? 'selected' : ''}>− Money out</option><option value="1" ${!out ? 'selected' : ''}>+ Money in</option></select><input id="etAmt" class="inp" inputmode="decimal" value="${Math.abs(t.amount).toFixed(2)}"></div></label>
          <label>Date<input id="etDate" class="inp" type="date" value="${t.date}"></label></div>
        <label>Description<input id="etDesc" class="inp" value="${esc(t.description)}" maxlength="140"></label>
        <div class="row2"><label>Account<select id="etAcc" class="inp">${App.accOptions(t.accountId)}</select></label>
          <label>Category<select id="etCat" class="inp">${App.catOptions(t.category)}</select></label></div>
        <label>Note<input id="etNote" class="inp" value="${esc(t.notes || '')}" maxlength="300"></label>
        <p class="muted small">Added ${t.source === 'manual' ? 'by you' : t.source === 'chat' ? 'through ALO chat' : t.source === 'receipt' ? 'from a receipt' : t.source === 'plaid' ? 'by the bank connection' : 'from an imported file'}${t.applied ? '' : ' · already counted in the account balance'}.</p>
        <div class="modal-actions"><button type="button" class="btn ghost danger-text" data-x="del">${ICON.trash}Delete</button><span class="grow"></span><button type="submit" class="btn primary">Save</button></div>
      </form>`,
      onMount: (r, close) => {
        r.querySelector('[data-x=del]').onclick = () => { App.deleteTxn(id); close(); UI.toast('Deleted.', { action: 'Undo', onAction: App.undo }); };
        r.querySelector('form').onsubmit = (e) => {
          e.preventDefault();
          const v = C.parseAmount(r.querySelector('#etAmt').value);
          if (!v) return;
          const patch = {
            amount: C.round2(Math.abs(v) * Number(r.querySelector('#etDir').value)), date: r.querySelector('#etDate').value || t.date,
            description: r.querySelector('#etDesc').value.trim() || t.description, accountId: r.querySelector('#etAcc').value, notes: r.querySelector('#etNote').value.trim(),
          };
          const cat = r.querySelector('#etCat').value;
          App.updateTxn(id, patch);
          if (cat !== t.category) App.setCategory(id, cat);
          close();
        };
      },
    });
  }

  function transfer(fromId) {
    const accs = txAccounts();
    if (accs.length < 2) { UI.toast('Add at least two accounts to move money between them.'); return; }
    const a = App.acc(fromId);
    let from = fromId, to = '';
    if (a && C.isDebt(a)) { to = a.id; from = (accs.find((x) => x.type === 'checking') || accs.find((x) => x.id !== a.id)).id; }
    if (!to) to = (accs.find((x) => x.id !== from && C.isDebt(x)) || accs.find((x) => x.id !== from)).id;
    UI.modal({
      title: 'Move money', cls: 'small',
      body: `<form class="qa-form" autocomplete="off">
        <p class="muted">Paying a card or loan, or moving money between your own accounts. It doesn't count as spending.</p>
        <label>From<select id="trFrom" class="inp">${App.accOptions(from, { txOnly: true })}</select></label>
        <label>To<select id="trTo" class="inp">${App.accOptions(to, { txOnly: true })}</select></label>
        <div class="row2"><label>Amount<input id="trAmt" class="inp" inputmode="decimal" placeholder="0.00" autofocus></label><label>Date<input id="trDate" class="inp" type="date" value="${C.today()}"></label></div>
        <div class="modal-actions"><button type="submit" class="btn primary">Move money</button></div></form>`,
      onMount: (r, close) => {
        r.querySelector('form').onsubmit = (e) => {
          e.preventDefault();
          try {
            const f = App.acc(r.querySelector('#trFrom').value), t = App.acc(r.querySelector('#trTo').value);
            App.addTransfer(f.id, t.id, C.parseAmount(r.querySelector('#trAmt').value), r.querySelector('#trDate').value, C.isDebt(t) ? `Payment to ${t.name}` : `Transfer to ${t.name}`);
            close(); UI.toast('Moved.', { action: 'Undo', onAction: App.undo });
          } catch (err) { UI.toast(err.message, { kind: 'bad' }); }
        };
      },
    });
  }

  /* ----------------------------------------------------------- accounts -- */
  function editAccount(id, preset = {}) {
    const a = id ? App.acc(id) : null;
    if (!a && !preset.type) return pickType((type) => editAccount(null, { ...preset, type }));
    const type = (a && a.type) || preset.type;
    const T = C.TYPES[type];
    const debt = T.side === 'debt';
    let holdings = JSON.parse(JSON.stringify((a && a.holdings) || []));
    const balLabel = debt ? 'Amount you owe' : T.tx ? 'Current balance' : 'What it\'s worth today';
    UI.modal({
      title: a ? `Edit ${esc(a.name)}` : `Add ${esc(T.label.toLowerCase())}`,
      body: `<form class="qa-form acc-form" autocomplete="off">
        <div class="row2"><label>Name<input id="afName" class="inp" maxlength="60" value="${esc(a ? a.name : preset.name || '')}" placeholder="${esc(placeholderFor(type))}" autofocus></label>
          <label>Type<select id="afType" class="inp">${Object.entries(C.TYPES).map(([k, v]) => `<option value="${k}" ${k === type ? 'selected' : ''}>${v.icon} ${esc(v.label)}${v.side === 'debt' ? ' (debt)' : ''}</option>`).join('')}</select></label></div>
        ${T.tx || debt ? `<div class="row2"><label><span>Bank or company <small class="muted">(optional)</small></span><input id="afInst" class="inp" maxlength="40" value="${esc(a ? a.institution : preset.institution || '')}" placeholder="Chase"></label>
          <label><span>Last 4 digits <small class="muted">(helps ALO match receipts)</small></span><input id="afLast4" class="inp" maxlength="4" inputmode="numeric" value="${esc(a ? a.last4 : preset.last4 || '')}" placeholder="9902"></label></div>` : ''}
        ${T.holdings ? `<div class="holdings"><div class="h-head"><b>${type === 'metals' ? 'What you hold (ounces)' : 'Holdings'}</b><button type="button" class="btn ghost small" data-x="prices">${ICON.refresh}Live prices</button></div>
          <div id="hList"></div><button type="button" class="link" data-x="addH">+ Add ${type === 'crypto' ? 'a coin' : type === 'metals' ? 'a metal' : 'a stock or fund'}</button>
          <p class="muted small">Or leave empty and just enter the total value below.</p></div>` : ''}
        <div class="row2"><label>${balLabel}<input id="afBal" class="inp" inputmode="decimal" value="${a ? C.balanceOf(a).toFixed(2) : preset.balance != null ? Number(preset.balance).toFixed(2) : ''}" placeholder="0.00"></label>
          ${T.limit ? `<label>Credit limit<input id="afLimit" class="inp" inputmode="decimal" value="${a && a.creditLimit ? a.creditLimit : ''}" placeholder="10000"></label>` : T.apy ? `<label>Interest (APY %)<input id="afApy" class="inp" inputmode="decimal" value="${a && a.apy ? a.apy : ''}" placeholder="4.0"></label>` : '<span></span>'}</div>
        <label>Notes<input id="afNotes" class="inp" maxlength="200" value="${esc(a ? a.notes || '' : '')}"></label>
        <div class="modal-actions">${a ? `<button type="button" class="btn ghost danger-text" data-x="del">${ICON.trash}Delete</button>` : ''}<span class="grow"></span><button type="submit" class="btn primary">${a ? 'Save' : 'Add account'}</button></div>
      </form>`,
      onMount: (r, close) => {
        const list = r.querySelector('#hList');
        const bal = r.querySelector('#afBal');
        const sync = () => { if (holdings.length) { bal.value = C.round2(holdings.reduce((s, h) => s + (Number(h.qty) || 0) * (Number(h.price) || 0), 0)).toFixed(2); bal.readOnly = true; } else bal.readOnly = false; };
        const drawH = () => {
          if (!list) return;
          list.innerHTML = holdings.map((h, i) => `<div class="h-row" data-i="${i}"><input class="inp sym" data-k="symbol" placeholder="${type === 'crypto' ? 'BTC' : type === 'metals' ? 'XAU' : 'AAPL'}" value="${esc(h.symbol)}"><input class="inp" data-k="qty" inputmode="decimal" placeholder="Quantity" value="${h.qty || ''}"><input class="inp" data-k="price" inputmode="decimal" placeholder="Price $" value="${h.price || ''}"><span class="h-val">${money((Number(h.qty) || 0) * (Number(h.price) || 0))}</span><button type="button" class="icon-btn" data-rm="${i}">${ICON.x}</button></div>`).join('');
          sync();
        };
        if (list) {
          list.addEventListener('input', (e) => {
            const row = e.target.closest('.h-row'); if (!row) return;
            const h = holdings[+row.dataset.i], key = e.target.dataset.k;
            h[key] = key === 'symbol' ? e.target.value.toUpperCase().trim() : (C.parseAmount(e.target.value) || 0);
            row.querySelector('.h-val').textContent = money((Number(h.qty) || 0) * (Number(h.price) || 0));
            sync();
          });
          list.addEventListener('click', (e) => { const b = e.target.closest('[data-rm]'); if (b) { holdings.splice(+b.dataset.rm, 1); drawH(); } });
          r.querySelector('[data-x=addH]').onclick = () => { holdings.push({ id: C.uid('h'), symbol: type === 'metals' ? 'XAU' : '', name: '', qty: 0, price: 0, kind: T.holdings }); drawH(); list.querySelector('.h-row:last-child input').focus(); };
          r.querySelector('[data-x=prices]').onclick = async () => {
            const q = holdings.filter((h) => h.symbol).map((h) => ({ symbol: h.symbol, kind: h.kind || T.holdings, coinId: h.coinId }));
            if (!q.length) return;
            const done = busy('Getting live prices…');
            try {
              const p = await Host.call('prices:quote', q);
              let n = 0; holdings.forEach((h) => { const v = p[h.symbol]; if (typeof v === 'number') { h.price = v; n++; } });
              drawH(); UI.toast(n ? `Updated ${n} price${n === 1 ? '' : 's'}.` : 'No prices found for those symbols.');
            } catch (e) { UI.toast('Price lookup failed: ' + e.message, { kind: 'bad' }); } finally { done(); }
          };
          drawH();
        }
        r.querySelector('#afType').onchange = (e) => {
          const vals = { name: r.querySelector('#afName').value, institution: (r.querySelector('#afInst') || {}).value, last4: (r.querySelector('#afLast4') || {}).value, balance: C.parseAmount(bal.value) };
          close();
          if (a) { a.type = e.target.value; App.commit({ quiet: true }); editAccount(a.id); } else editAccount(null, { ...vals, type: e.target.value });
        };
        if (a) r.querySelector('[data-x=del]').onclick = async () => {
          const n = App.txOf(a.id).length;
          if (!(await UI.confirm(`Delete ${a.name}?`, n ? `This also deletes its ${n} transaction${n === 1 ? '' : 's'}. You can undo right after.` : 'You can undo right after.'))) return;
          App.checkpoint(`delete ${a.name}`);
          D().accounts = D().accounts.filter((x) => x.id !== a.id);
          D().transactions = D().transactions.filter((t) => t.accountId !== a.id);
          if (S().tx.account === a.id) { S().tx.account = ''; S().view = 'accounts'; }
          close(); App.commit({ quiet: true });
          UI.toast(`Deleted ${a.name}.`, { action: 'Undo', onAction: App.undo });
        };
        r.querySelector('form').onsubmit = (e) => {
          e.preventDefault();
          const v = {
            name: r.querySelector('#afName').value.trim() || placeholderFor(type), institution: ((r.querySelector('#afInst') || {}).value || '').trim(),
            last4: ((r.querySelector('#afLast4') || {}).value || '').replace(/\D/g, '').slice(-4), balance: Math.abs(C.parseAmount(bal.value) || 0),
            creditLimit: r.querySelector('#afLimit') ? C.parseAmount(r.querySelector('#afLimit').value) || undefined : undefined,
            apy: r.querySelector('#afApy') ? C.parseAmount(r.querySelector('#afApy').value) || undefined : undefined,
            notes: r.querySelector('#afNotes').value.trim(), holdings: holdings.filter((h) => h.symbol || h.qty),
          };
          close();
          if (a) {
            App.checkpoint(`edit ${a.name}`);
            Object.assign(a, { name: v.name, institution: v.institution, last4: v.last4, creditLimit: v.creditLimit, apy: v.apy, notes: v.notes, holdings: v.holdings, updatedAt: new Date().toISOString() });
            if (!v.holdings.length && Math.abs((Number(a.balance) || 0) - v.balance) > 0.004) App.setBalance(a.id, v.balance);
            else App.commit();
          } else {
            App.checkpoint(`add ${v.name}`);
            const n = App.addAccount({ ...v, type });
            App.commit();
            const worth = C.balanceOf(n);
            if (worth) App.react(debt ? -worth : worth, n.name);
            UI.toast(`Added ${n.name}.`, { action: 'Undo', onAction: App.undo });
          }
        };
      },
    });
  }
  function placeholderFor(type) {
    return { checking: 'Chase Checking', savings: 'Ally Savings', cash: 'Wallet cash', giftcard: 'Amazon gift card', credit: 'Chase Sapphire', loan: 'Car loan', mortgage: 'Home mortgage', investment: 'Robinhood', retirement: 'Fidelity 401(k)', crypto: 'Coinbase', realestate: 'My home', vehicle: 'Toyota Camry', metals: 'Gold coins', jewelry: 'Rolex watch', collectibles: 'Pokémon cards', business: 'My business', otherAsset: 'Something valuable', otherDebt: 'Money I owe' }[type] || 'Account';
  }
  function pickType(cb) {
    const tile = ([k, v]) => `<button class="type-tile" data-t="${k}"><span>${v.icon}</span><b>${esc(v.label)}</b></button>`;
    const e = Object.entries(C.TYPES);
    UI.modal({
      title: 'What would you like to add?', wide: true,
      body: `<h4 class="sub-h">Something you own</h4><div class="type-grid">${e.filter(([, v]) => v.side === 'asset').map(tile).join('')}</div>
        <h4 class="sub-h">Something you owe</h4><div class="type-grid">${e.filter(([, v]) => v.side === 'debt').map(tile).join('')}</div>
        <p class="muted small">Tip: you can also just tell ALO, e.g. “add my Toyota worth $18,000” or “I have $2,000 in a Chase card ending 9902”.</p>`,
      onMount: (r, close) => r.querySelectorAll('[data-t]').forEach((b) => { b.onclick = () => { close(); cb(b.dataset.t); }; }),
    });
  }
  function setValue(id) {
    const a = App.acc(id);
    if (!a) return;
    if ((a.holdings || []).length) return editAccount(id);
    const debt = C.isDebt(a);
    UI.modal({
      title: `${C.typeOf(a).tx ? 'Correct the balance of' : 'Update the value of'} ${esc(a.name)}`, cls: 'small',
      body: `<form class="qa-form"><p class="muted">${debt ? 'How much do you owe now?' : C.typeOf(a).tx ? 'What does your bank show right now?' : 'What is it worth today? (e.g. a Zillow or Kelley Blue Book estimate)'}</p>
        <label class="amount-big"><span>$</span><input id="svVal" inputmode="decimal" value="${C.balanceOf(a).toFixed(2)}" autofocus></label>
        <input id="svNote" class="inp" placeholder="Note (optional), e.g. Zillow estimate" maxlength="80">
        <div class="modal-actions"><button type="submit" class="btn primary">Save</button></div></form>`,
      onMount: (r, close) => {
        const i = r.querySelector('#svVal'); setTimeout(() => i.select(), 40);
        r.querySelector('form').onsubmit = (e) => { e.preventDefault(); const v = C.parseAmount(i.value); if (v === null) return; close(); App.setBalance(a.id, Math.abs(v), r.querySelector('#svNote').value.trim()); };
      },
    });
  }

  /* ------------------------------------------------------------ prices -- */
  async function refreshPrices(manual) {
    const list = [];
    D().accounts.forEach((a) => (a.holdings || []).forEach((h) => { if (h.symbol) list.push({ symbol: h.symbol, kind: h.kind || C.typeOf(a).holdings || 'crypto', coinId: h.coinId }); }));
    if (!list.length) return;
    const done = manual ? busy('Getting live prices…') : () => {};
    try {
      const p = await Host.call('prices:quote', list);
      const before = C.totals(D()).netWorth;
      let n = 0;
      D().accounts.forEach((a) => {
        let any = false;
        (a.holdings || []).forEach((h) => {
          // a coin with an id gets that coin's price only; its symbol may belong to another coin too
          const v = h.coinId && ('@' + h.coinId) in p ? p['@' + h.coinId] : p[String(h.symbol).toUpperCase()];
          if (typeof v === 'number' && v > 0) { h.price = v; any = true; n++; }
        });
        if (any) a.pricesAt = new Date().toISOString();
      });
      D().pricesAt = new Date().toISOString();
      App.commit();
      const diff = C.totals(D()).netWorth - before;
      if (manual) UI.toast(n ? `Updated ${n} price${n === 1 ? '' : 's'}: net worth ${money(diff, { sign: true })}.` : 'No live prices found.');
      if (Math.abs(diff) >= 50) App.react(diff, 'price changes');
    } catch (e) { if (manual) UI.toast('Price lookup failed: ' + e.message, { kind: 'bad' }); } finally { done(); }
  }

  /* ------------------------------------------------------------ imports -- */
  function pickFiles(o = {}) {
    const i = document.createElement('input');
    i.type = 'file'; i.multiple = !o.receipt;
    i.accept = o.json ? '.json,application/json' : o.receipt ? 'image/*,.pdf' : '.csv,.tsv,.txt,.ofx,.qfx,.qbo,.pdf,.json,image/*';
    i.onchange = () => { if (i.files.length) importFiles([...i.files], o); };
    i.click();
  }

  async function importFiles(files, o = {}) {
    for (const f of files) {
      const name = f.name || 'file';
      const ext = (name.match(/\.(\w+)$/) || [])[1] || '';
      try {
        if (/json/i.test(ext) || f.type === 'application/json') await importJson(await f.text(), name);
        else if (/^(csv|tsv|txt|ofx|qfx|qbo)$/i.test(ext) || /^text\//.test(f.type)) await importText(await f.text(), { ...o, fileName: name });
        else if (/^image\//.test(f.type) || /pdf/i.test(ext)) await aiDocument(f, o);
        else if (/^xlsx?$/i.test(ext)) UI.toast(`${name}: please save it as CSV from Excel first.`, { kind: 'bad' });
        else UI.toast(`${name}: ALO can read CSV, PDF, screenshots, receipts and OFX/QFX files.`, { kind: 'bad' });
      } catch (e) { if (e.message !== 'no-ai') UI.toast(`${name}: ${e.message}`, { kind: 'bad', ms: 8000 }); }
    }
  }

  function parseOFX(text) {
    if (!/<OFX>|<STMTTRN>/i.test(text)) return null;
    const txns = [];
    const re = /<STMTTRN>([\s\S]*?)(<\/STMTTRN>|(?=<STMTTRN>)|<\/BANKTRANLIST>)/gi;
    let m;
    const tag = (b, t) => { const x = b.match(new RegExp(`<${t}>([^<\\r\\n]*)`, 'i')); return x ? x[1].trim() : ''; };
    while ((m = re.exec(text))) {
      const b = m[1];
      const d = tag(b, 'DTPOSTED'), amt = C.parseAmount(tag(b, 'TRNAMT'));
      if (!d || amt === null) continue;
      txns.push({ date: `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`, description: [tag(b, 'NAME'), tag(b, 'MEMO')].filter(Boolean).join(' ').slice(0, 120) || 'Transaction', amount: amt, externalId: tag(b, 'FITID') ? 'ofx:' + tag(b, 'FITID') : undefined });
    }
    const bal = text.match(/<LEDGERBAL>[\s\S]*?<BALAMT>([^<\r\n]+)[\s\S]*?<DTASOF>(\d{8})/i);
    const acct = (text.match(/<ACCTID>([^<\r\n]+)/i) || [])[1] || '';
    return { txns, endingBalance: bal ? C.parseAmount(bal[1]) : null, endingDate: bal ? `${bal[2].slice(0, 4)}-${bal[2].slice(4, 6)}-${bal[2].slice(6, 8)}` : null, last4: acct.replace(/\D/g, '').slice(-4), credit: /<CCSTMTRS>/i.test(text) };
  }

  async function importText(text, o = {}) {
    const ofx = parseOFX(text);
    if (ofx && ofx.txns.length) {
      return preview({ source: 'csv', fileName: o.fileName, txns: ofx.txns, accountId: o.accountId, hint: { last4: ofx.last4, accountType: ofx.credit ? 'credit' : null }, endingBalance: ofx.endingBalance != null ? Math.abs(ofx.endingBalance) : null, endingDate: ofx.endingDate });
    }
    const t = C.readTable(text);
    if (t && t.txns.length >= 1 && !(t.map.guessed && t.txns.length < 3)) {
      return preview({ source: 'csv', fileName: o.fileName, txns: t.txns, accountId: o.accountId, endingBalance: t.endingBalance, endingDate: t.endingDate, guessed: t.map.guessed });
    }
    // not a table ALO knows: let Claude read it
    const file = { name: (o.fileName || 'pasted.txt').replace(/\.\w+$/, '') + '.txt', type: 'text/plain', data: btoa(unescape(encodeURIComponent(text.slice(0, 400000)))) };
    return aiRead([file], o, 'Reading your transactions…');
  }

  async function aiDocument(f, o = {}) {
    const payload = await fileToPayload(f);
    return aiRead([payload], o, /^image\//.test(f.type) ? (o.receipt ? 'Reading your receipt…' : 'Reading your screenshot…') : 'Reading your statement…');
  }

  /** Claude reads a statement, screenshot or receipt; then we preview it or file the receipt. */
  async function aiRead(files, o, msg) {
    const done = busy(msg);
    let r;
    try {
      const text = await ai(C.promptExtract(o.note, ctx()), files);
      r = C.parseJson(text);
    } finally { done(); }
    const list = (r.transactions || []).filter((t) => t && t.date && Number.isFinite(Number(t.amount)) && Number(t.amount) !== 0)
      .map((t) => ({ date: C.parseDate(t.date) || C.today(), description: String(t.description || t.merchant || 'Transaction').slice(0, 140), merchant: t.merchant || '', amount: C.round2(Number(t.amount)), category: C.CAT[t.category] ? t.category : null }));
    if (r.docType === 'receipt' || (o.receipt && r.receipt)) return fileReceipt(r, list, o);
    if (!list.length) throw new Error('ALO could not find any transactions in it.');
    return preview({ source: 'statement', fileName: files[0].name, txns: list, accountId: o.accountId, hint: { institution: r.institution, accountName: r.accountName, accountType: r.accountType, last4: r.last4 }, endingBalance: typeof r.endingBalance === 'number' ? Math.abs(r.endingBalance) : null, endingDate: r.periodEnd || null, fromAi: true });
  }

  /** A receipt: put it on the card it was paid with, right away (with Undo). */
  function fileReceipt(r, list, o) {
    const rc = r.receipt || {};
    const t0 = list[0] || {};
    const total = Math.abs(Number(rc.total) || Number(t0.amount) || 0);
    const last4 = String(rc.last4 || r.last4 || '').replace(/\D/g, '').slice(-4);
    let a = o.accountId ? App.acc(o.accountId) : null;
    if (!a && last4) a = D().accounts.find((x) => x.last4 === last4);
    if (!a && /cash/i.test(rc.paymentMethod || '')) a = D().accounts.find((x) => x.type === 'cash');
    const items = (rc.items || []).slice(0, 12).map((i) => `${i.name}${i.price ? ' ' + money(i.price, { show: true }) : ''}`).join(', ');
    const draft = { amount: -total, description: rc.merchant || t0.merchant || t0.description || 'Receipt', merchant: rc.merchant || t0.merchant || '', date: C.parseDate(rc.date) || t0.date || C.today(), category: t0.category || C.categorize(rc.merchant, -1, D().rules) || 'other', notes: items.slice(0, 300), source: 'receipt' };
    if (a && total && C.typeOf(a).tx) {
      const tx = App.addTxn({ ...draft, accountId: a.id });
      UI.toast(`🧾 ${money(total, { show: true })} at ${tx.description} added to ${a.name}${a.last4 ? ' ••' + a.last4 : ''}.`, { action: 'Undo', onAction: App.undo, ms: 8000 });
      return { added: tx, account: a };
    }
    quickAdd('expense', null, { ...draft, note: last4 ? `The receipt was paid with a card ending ${last4}, which isn't in your accounts yet. Pick the account (or add the card first).` : 'Which account did you pay with?' });
    return { needsAccount: true, last4, draft };
  }

  async function importJson(text, name) {
    let j;
    try { j = JSON.parse(text); } catch { throw new Error('This JSON file could not be read.'); }
    if (j && j.app === 'tnet-mynetworth') {
      if (!(await UI.confirm('Restore this backup?', `It replaces what's in the app now with ${j.accounts.length} accounts and ${j.transactions.length} transactions. You can undo right after.`, 'Restore', false))) return;
      App.checkpoint('restore backup');
      const b = App.blank();
      App.S.data = { ...b, ...j, settings: { ...b.settings, ...(j.settings || {}) } };
      App.applySettings(); App.commit({ quiet: true });
      UI.toast('Backup restored.', { action: 'Undo', onAction: App.undo });
      return;
    }
    if (C.isOldMyMoney(j)) {
      const conv = C.fromOldMyMoney(j);
      const sk = conv.skipped || {};
      const left = [sk.pendingTransfers && `${sk.pendingTransfers} pending transfer${sk.pendingTransfers === 1 ? '' : 's'}`, sk.pendingInterest && `${sk.pendingInterest} expected interest payment${sk.pendingInterest === 1 ? '' : 's'}`].filter(Boolean);
      const sample = !!D().sample, fresh = sample || !D().accounts.length;
      const msg = `Found ${conv.accounts.length} accounts and ${conv.transactions.length} transactions in ${name}. ${sample ? 'They replace the sample data.' : 'They\'ll be added to what you have.'}${left.length ? ` Not brought over: ${left.join(' and ')}. Add them when they happen.` : ''}`;
      if (!(await UI.confirm('Bring over your My Money data?', msg, 'Bring it over', false))) return;
      App.checkpoint('My Money import');
      if (sample) { const b = App.blank(); App.S.data = { ...b, settings: D().settings }; }
      const before = C.totals(D()).netWorth;
      D().accounts.push(...conv.accounts);
      D().transactions.push(...conv.transactions);
      // the party is for growing, not for moving in: start counting from here
      if (fresh || D().milestone.best == null) D().milestone.best = Math.floor(C.totals(D()).netWorth / (Number(D().settings.milestoneStep) || 10000)) * (Number(D().settings.milestoneStep) || 10000);
      App.commit();
      App.react(C.totals(D()).netWorth - before, 'your accounts');
      UI.toast(`Welcome over! ${conv.accounts.length} accounts imported.`, { action: 'Undo', onAction: App.undo });
      App.go('accounts');
      if (conv.accounts.some((a) => (a.holdings || []).length)) refreshPrices(false);
      return;
    }
    throw new Error('This JSON file is not a TNet MyNetWorth backup or a My Money dashboard file.');
  }

  /* ------------------------------------------------------------ preview -- */
  const BANK_CAT = { groceries: 'groceries', 'food & drink': 'restaurants', dining: 'restaurants', restaurants: 'restaurants', gas: 'gas', 'gas/automotive': 'gas', shopping: 'shopping', merchandise: 'shopping', entertainment: 'entertainment', 'bills & utilities': 'utilities', utilities: 'utilities', travel: 'travel', 'health & wellness': 'health', health: 'health', personal: 'personal', home: 'home', automotive: 'auto', education: 'education', 'gifts & donations': 'gifts', 'fees & adjustments': 'fees', 'payment/credit': 'transfer', 'professional services': 'other', 'other': null };

  function guessAccount(hint = {}, fileName = '') {
    const accs = D().accounts;
    const l4 = String(hint.last4 || '').replace(/\D/g, '').slice(-4) || ((fileName || '').match(/(?:^|\D)(\d{4})(?:\D|$)/) || [])[1];
    if (l4) { const a = accs.find((x) => x.last4 === l4); if (a) return a.id; }
    if (hint.institution) {
      const inst = hint.institution.toLowerCase().split(/\s+/)[0];
      const c = accs.filter((x) => C.typeOf(x).tx && `${x.institution} ${x.name}`.toLowerCase().includes(inst) && (!hint.accountType || x.type === hint.accountType || C.TYPES[hint.accountType] && C.typeOf(x).side === C.TYPES[hint.accountType].side));
      if (c.length === 1) return c[0].id;
    }
    return '';
  }

  /**
   * Shows what an import will add: new rows, skipped duplicates, matches with hand entries, categories,
   * and the account balance after. Resolves when closed.
   */
  function preview(o) {
    return new Promise((resolve) => {
      const P = {
        accountId: o.accountId || guessAccount(o.hint, o.fileName),
        newAcc: { name: [o.hint && o.hint.institution, o.hint && o.hint.accountName].filter(Boolean).join(' ') || '', type: (o.hint && C.TYPES[o.hint.accountType] && o.hint.accountType) || 'checking', last4: (o.hint && o.hint.last4) || '' },
        flip: false, rows: o.txns.map((t, i) => ({ ...t, i, include: true, catUser: false, cat: t.category || null })),
        balanceEdited: null, sorting: false, sorted: 0, showAll: false,
      };
      if (!P.accountId && (P.newAcc.name || o.hint)) P.accountId = 'new';
      if (!P.accountId) P.accountId = txAccounts().length === 1 ? txAccounts()[0].id : '';

      const account = () => (P.accountId && P.accountId !== 'new' ? App.acc(P.accountId) : null);
      const typeNow = () => (account() ? account().type : P.newAcc.type);
      const signed = (r) => (P.flip ? -r.amount : r.amount);

      function analyze() {
        const a = account();
        const incoming = P.rows.map((r) => ({ date: r.date, amount: signed(r), description: r.description, externalId: r.externalId }));
        const res = C.dedupe(a ? App.txOf(a.id) : [], incoming);
        P.rows.forEach((r, i) => {
          r.status = res[i].status; r.existingId = res[i].existingId;
          if (r.status !== 'new') r.include = false; else if (r._autoExcluded) r.include = true;
          const amt = signed(r);
          if (!r.catUser && !r.aiCat) r.cat = r.category || C.categorize(r.description, amt, D().rules) || BANK_CAT[String(r.bankCategory || '').toLowerCase()] || null;
          r.applied = a ? r.date > (a.balanceAsOf || '0000') : false;
        });
      }
      function auto() { P.flip = C.looksFlipped(P.rows.map((r) => ({ ...r })), typeNow()) && !o.fromAi; }
      auto(); analyze();

      function balances() {
        const a = account();
        const isD = C.TYPES[typeNow()] && C.TYPES[typeNow()].side === 'debt';
        const eff = (amt) => (isD ? -amt : amt);
        const now = a ? C.balanceOf(a) : 0;
        const adds = P.rows.filter((r) => r.include && r.status === 'new');
        let after = now + adds.filter((r) => r.applied).reduce((s, r) => s + eff(signed(r)), 0);
        let fromStatement = false;
        if (o.endingBalance != null && (!a || !o.endingDate || o.endingDate >= (a.balanceAsOf || '0000'))) {
          const later = a ? App.txOf(a.id).filter((t) => t.applied && t.date > (o.endingDate || '9999')).reduce((s, t) => s + C.effect(a, t.amount), 0) : 0;
          after = o.endingBalance + later; fromStatement = true;
        }
        return { now: C.round2(now), after: C.round2(after), fromStatement, adds };
      }

      let root, closeFn;
      UI.modal({
        title: `Import ${o.fileName ? esc(o.fileName) : 'transactions'}`, wide: true, cls: 'preview', dismiss: false,
        body: '<div id="pv"></div>',
        onMount: (r, close) => { root = r; closeFn = close; draw(); sortWithAi(); },
        onClose: () => resolve(),
      });

      function draw() {
        const a = account();
        const n = { new: 0, dup: 0, match: 0 };
        P.rows.forEach((r) => { n[r.status]++; });
        const inc = P.rows.filter((r) => r.include && r.status === 'new');
        const b = balances();
        const isD = C.TYPES[typeNow()] && C.TYPES[typeNow()].side === 'debt';
        const shown = P.showAll ? P.rows : P.rows.slice(0, 300);
        const unsorted = inc.filter((r) => !r.cat).length;
        root.querySelector('#pv').innerHTML = `
          <div class="pv-top">
            <label>Put these into<select id="pvAcc" class="inp"><option value="" ${!P.accountId ? 'selected' : ''} disabled>Choose an account…</option>${App.accOptions(P.accountId)}<option value="new" ${P.accountId === 'new' ? 'selected' : ''}>➕ A new account…</option></select></label>
            ${P.accountId === 'new' ? `<label>Name<input id="pvName" class="inp" value="${esc(P.newAcc.name)}" placeholder="Chase Checking"></label>
              <label>Type<select id="pvType" class="inp">${Object.entries(C.TYPES).filter(([, v]) => v.tx).map(([k, v]) => `<option value="${k}" ${k === P.newAcc.type ? 'selected' : ''}>${v.icon} ${esc(v.label)}</option>`).join('')}</select></label>
              <label>Last 4<input id="pvL4" class="inp" maxlength="4" value="${esc(P.newAcc.last4)}" placeholder="1234"></label>` : ''}
          </div>
          <div class="pv-chips">
            <span class="pchip new">${n.new} new</span>
            ${n.dup ? `<span class="pchip dup">${n.dup} already in your account · skipped</span>` : ''}
            ${n.match ? `<span class="pchip match">${n.match} matched what you entered by hand</span>` : ''}
            <label class="flip"><input type="checkbox" id="pvFlip" ${P.flip ? 'checked' : ''}> Signs look backwards (purchases showing as money in)</label>
          </div>
          ${P.sorting ? `<div class="pv-ai">${ICON.spark}<span>ALO is sorting ${unsorted} transaction${unsorted === 1 ? '' : 's'} into categories…</span></div>` : unsorted ? `<div class="pv-ai off">${ICON.spark}<span>${unsorted} without a category (they'll go to Other). ${S().ai.engine === 'none' ? 'Add Claude in Settings and ALO sorts them for you.' : ''}</span></div>` : ''}
          <div class="pv-table">
            <div class="pv-row head"><input type="checkbox" id="pvAll" ${inc.length === n.new && n.new ? 'checked' : ''}><span>Date</span><span>Description</span><span>Category</span><span class="r">Amount</span><span>Status</span></div>
            ${shown.map((r) => {
              const v = signed(r);
              return `<div class="pv-row ${r.status} ${r.include ? '' : 'off'}" data-i="${r.i}"><input type="checkbox" data-inc ${r.include ? 'checked' : ''}><span class="d">${date(r.date)}</span><span class="desc"><b>${esc(r.merchant || C.cleanMerchant(r.description))}</b><small>${esc(r.description)}</small></span>
                <select class="cat-sel" data-cat style="--c:${r.cat ? C.cat(r.cat).color : '#5b6a86'}">${r.cat ? '' : '<option value="" selected>❔ Choose…</option>'}${App.catOptions(r.cat || '')}</select>
                ${App.amt(v, 'r')}
                <span class="st">${r.status === 'new' ? '<i class="new">New</i>' : r.status === 'dup' ? '<i class="dup">Already there</i>' : `<i class="match" title="${esc((D().transactions.find((t) => t.id === r.existingId) || {}).description || '')}">Matches your entry</i>`}</span></div>`;
            }).join('')}
            ${P.rows.length > shown.length ? `<div class="more"><button class="link" id="pvMore">Show all ${P.rows.length}</button></div>` : ''}
          </div>
          <div class="pv-bal">
            ${a || P.accountId === 'new' ? `<div><small>${isD ? 'Owed' : 'Balance'} now</small><b>${a ? money(b.now) : '—'}</b></div><span class="arrow">→</span>
              <label><small>${isD ? 'Owed' : 'Balance'} after import ${b.fromStatement ? '<em>from your statement</em>' : ''}</small><input id="pvBal" class="inp" inputmode="decimal" value="${P.balanceEdited != null ? esc(P.balanceEdited) : (a || b.fromStatement ? b.after.toFixed(2) : '')}" placeholder="${a ? '' : 'Current balance (optional)'}"></label>
              <p class="muted small">${a ? (b.fromStatement ? 'Taken from the statement\'s closing balance.' : `Only transactions after ${date(a.balanceAsOf || C.today())} (when the balance was last set) change it. Type your bank's balance here if it's different.`) : 'Type what your bank shows today, so your net worth is right.'}</p>` : '<p class="muted">Choose an account above.</p>'}
          </div>
          <div class="modal-actions"><button class="btn ghost" id="pvCancel">Cancel</button><span class="grow"></span><button class="btn primary" id="pvGo" ${!P.accountId || (!inc.length && !n.match) ? 'disabled' : ''}>${inc.length ? `Import ${inc.length} transaction${inc.length === 1 ? '' : 's'}` : n.match ? 'Link matches' : 'Nothing new to import'}</button></div>`;
        wireDraw();
      }
      function wireDraw() {
        const q = (s) => root.querySelector(s);
        q('#pvAcc').onchange = (e) => { P.accountId = e.target.value; P.balanceEdited = null; auto(); analyze(); draw(); };
        if (q('#pvName')) { q('#pvName').oninput = (e) => { P.newAcc.name = e.target.value; }; q('#pvL4').oninput = (e) => { P.newAcc.last4 = e.target.value.replace(/\D/g, ''); }; q('#pvType').onchange = (e) => { P.newAcc.type = e.target.value; auto(); analyze(); draw(); }; }
        q('#pvFlip').onchange = (e) => { P.flip = e.target.checked; analyze(); draw(); };
        q('#pvAll').onchange = (e) => { P.rows.forEach((r) => { if (r.status === 'new') r.include = e.target.checked; }); draw(); };
        if (q('#pvMore')) q('#pvMore').onclick = () => { P.showAll = true; draw(); };
        if (q('#pvBal')) q('#pvBal').oninput = (e) => { P.balanceEdited = e.target.value; };
        root.querySelectorAll('.pv-row[data-i]').forEach((row) => {
          const r = P.rows[+row.dataset.i];
          row.querySelector('[data-inc]').onchange = (e) => { r.include = e.target.checked; draw(); };
          row.querySelector('[data-cat]').onchange = (e) => { r.cat = e.target.value; r.catUser = true; const k = (r.merchant || C.cleanMerchant(r.description)).toUpperCase(); P.rows.forEach((x) => { if (!x.catUser && (x.merchant || C.cleanMerchant(x.description)).toUpperCase() === k) x.cat = r.cat; }); draw(); };
        });
        q('#pvCancel').onclick = () => closeFn();
        q('#pvGo').onclick = commitImport;
      }

      async function sortWithAi() {
        const todo = P.rows.filter((r) => r.status === 'new' && !r.cat);
        if (!todo.length) return;
        const st = S().ai.engine !== 'none' ? S().ai : await Host.call('ai:status').catch(() => ({ engine: 'none' }));
        if (st.engine === 'none') return;
        const uniq = [];
        const seen = new Map();
        todo.forEach((r) => { const k = C.normKey(r.description) + '|' + Math.sign(signed(r)); if (!seen.has(k)) { seen.set(k, uniq.length); uniq.push({ description: r.description, amount: signed(r) }); } });
        P.sorting = true; draw();
        Alo.think(true);
        try {
          for (let s = 0; s < uniq.length; s += 120) {
            const part = uniq.slice(s, s + 120);
            const res = C.parseJson(await Host.call('ai:run', C.promptCategorize(part)));
            (res.items || []).forEach((it) => {
              const u = part[it.i]; if (!u || !C.CAT[it.c]) return;
              const k = C.normKey(u.description) + '|' + Math.sign(u.amount);
              P.rows.forEach((r) => { if (!r.cat && !r.catUser && C.normKey(r.description) + '|' + Math.sign(signed(r)) === k) { r.cat = it.c; r.aiCat = true; if (it.m && !r.merchant) r.merchant = String(it.m).slice(0, 48); } });
            });
            if (root.isConnected) draw();
          }
        } catch (e) { UI.toast('ALO could not sort some categories: ' + e.message, { kind: 'bad' }); }
        finally { P.sorting = false; Alo.think(false); if (root.isConnected) draw(); }
      }

      function commitImport() {
        let a = account();
        const b = balances();
        if (P.accountId === 'new' && !P.newAcc.name.trim()) { root.querySelector('#pvName').focus(); return; }
        App.checkpoint(`import ${o.fileName || 'transactions'}`);
        if (!a) a = App.addAccount({ name: P.newAcc.name.trim(), type: P.newAcc.type, last4: P.newAcc.last4, institution: (o.hint && o.hint.institution) || '', balance: 0 });
        const importId = C.uid('imp');
        const before = Number(a.balance) || 0;
        const adds = P.rows.filter((r) => r.include && r.status === 'new');
        let net = 0, maxApplied = a.balanceAsOf || '0000';
        for (const r of adds) {
          const amount = C.round2(signed(r));
          const applied = !!r.applied && !b.fromStatement;
          D().transactions.push({
            id: C.uid('t'), accountId: a.id, date: r.date, amount, description: r.merchant || C.cleanMerchant(r.description), bankDescription: r.description,
            merchant: r.merchant || C.cleanMerchant(r.description), category: r.cat || (amount > 0 ? 'other_income' : 'other'), source: o.source === 'statement' ? 'statement' : 'csv',
            externalId: r.externalId, applied, importId, createdAt: new Date().toISOString(),
          });
          if (applied && r.date > maxApplied) maxApplied = r.date;
          if (C.kindOf({ category: r.cat || 'other', amount }) !== 'transfer') net += amount;
        }
        // hand entries the bank file confirmed: keep them, note the bank's text
        P.rows.filter((r) => r.status === 'match').forEach((r) => { const t = D().transactions.find((x) => x.id === r.existingId); if (t) { t.bankDescription = r.description; t.matched = true; } });
        const typed = P.balanceEdited != null && P.balanceEdited.trim() !== '' ? C.parseAmount(P.balanceEdited) : null;
        if (!C.typeOf(a).holdings) {
          if (typed !== null && Math.abs(typed - b.after) > 0.004) { a.balance = C.round2(Math.abs(typed)); a.balanceAsOf = C.today(); }
          else if (b.fromStatement) { a.balance = C.round2(b.after); a.balanceAsOf = o.endingDate || C.today(); }
          else if (typed !== null || App.acc(a.id)) { a.balance = C.round2(b.after); a.balanceAsOf = maxApplied > '0000' ? maxApplied : (a.balanceAsOf || C.today()); }
        }
        a.updatedAt = new Date().toISOString();
        const nm = P.rows.filter((r) => r.status === 'match').length, nd = P.rows.filter((r) => r.status === 'dup').length;
        D().imports.unshift({ id: importId, at: new Date().toISOString(), accountId: a.id, fileName: o.fileName || '', source: o.source, added: adds.length, skipped: nd, matched: nm, balanceDelta: C.round2((Number(a.balance) || 0) - before) });
        D().imports = D().imports.slice(0, 200);
        D().lastAccount = a.id;
        closeFn();
        App.commit();
        if (net) App.react(net, `${adds.length} transactions`);
        UI.toast(`Imported ${adds.length} into ${a.name}${nd ? ` · skipped ${nd} you already had` : ''}${nm ? ` · matched ${nm}` : ''}.`, { action: 'Undo', onAction: App.undo, ms: 9000 });
      }
    });
  }

  function undoImport(id) {
    const imp = D().imports.find((x) => x.id === id);
    if (!imp) return;
    App.checkpoint('undo import');
    const a = App.acc(imp.accountId);
    D().transactions = D().transactions.filter((t) => t.importId !== id);
    if (a && imp.balanceDelta && !C.typeOf(a).holdings) a.balance = C.round2((Number(a.balance) || 0) - imp.balanceDelta);
    imp.undone = true;
    App.commit({ quiet: true });
    UI.toast(`Removed the ${imp.added} transactions from ${imp.fileName || 'that import'}.`, { action: 'Undo', onAction: App.undo });
  }

  /* -------------------------------------------------------------- Plaid -- */
  async function plaidConnect() {
    const st = await Host.call('plaid:status');
    if (!st.configured) { UI.toast('Add your Plaid keys first (below).'); const el = $('#plaidKeys'); if (el) el.scrollIntoView({ behavior: 'smooth' }); return; }
    let cancelled = false;
    const m = UI.modal({
      title: 'Connect your bank', cls: 'small', dismiss: false,
      body: `<div class="center"><div class="spinner"></div><p>Plaid opened in your browser. Sign in to your bank there.<br><span class="muted">This window updates by itself when you're done.</span></p><button class="btn ghost" data-x>Cancel</button></div>`,
      onMount: (r, close) => { r.querySelector('[data-x]').onclick = () => { cancelled = true; Host.call('plaid:cancel'); close(); }; },
      onClose: () => { cancelled = true; Host.call('plaid:cancel').catch(() => {}); },
    });
    try {
      const items = await Host.call('plaid:link');
      m.close();
      for (const it of items) await plaidSync(it.itemId, true);
    } catch (e) { m.close(); if (!cancelled && e.message !== 'cancelled') UI.toast('Bank connection: ' + e.message, { kind: 'bad', ms: 9000 }); }
    refreshPlaid();
  }
  async function plaidSync(itemId, first) {
    const done = busy('Syncing with your bank…');
    let r;
    try { r = await Host.call('plaid:sync', itemId); } catch (e) { done(); UI.toast('Bank sync: ' + e.message, { kind: 'bad' }); return; }
    done();
    App.checkpoint('bank sync');
    const map = {};
    for (const pa of r.accounts) {
      let a = D().accounts.find((x) => x.plaid && x.plaid.accountId === pa.plaidAccountId);
      const type = C.plaidType(pa.type, pa.subtype);
      if (!a && pa.mask) a = D().accounts.find((x) => !x.plaid && x.last4 === pa.mask && C.typeOf(x).side === C.TYPES[type].side);
      if (!a) a = App.addAccount({ name: `${r.institution} ${pa.shortName || pa.name}`.trim(), type, institution: r.institution, last4: pa.mask, balance: Math.abs(pa.current || 0), creditLimit: pa.limit || undefined });
      a.plaid = { itemId: r.itemId, accountId: pa.plaidAccountId };
      if (pa.current != null && !C.typeOf(a).holdings) { a.balance = C.round2(Math.abs(pa.current)); a.balanceAsOf = C.today(); }
      if (pa.limit && C.typeOf(a).limit) a.creditLimit = pa.limit;
      map[pa.plaidAccountId] = a;
    }
    let added = 0;
    const byAcc = {};
    r.added.forEach((t) => { if (map[t.plaidAccountId] && !t.pending) (byAcc[t.plaidAccountId] || (byAcc[t.plaidAccountId] = [])).push(t); });
    for (const [pid, list] of Object.entries(byAcc)) {
      const a = map[pid];
      const res = C.dedupe(App.txOf(a.id), list.map((t) => ({ date: t.date, amount: t.amount, description: t.name, externalId: 'plaid:' + t.id })));
      list.forEach((t, i) => {
        if (res[i].status === 'match') { const e = D().transactions.find((x) => x.id === res[i].existingId); if (e) { e.bankDescription = t.name; e.externalId = 'plaid:' + t.id; } return; }
        if (res[i].status !== 'new') return;
        const cat = C.categorize(t.name, t.amount, D().rules) || C.plaidCategory(t.pfc, t.amount) || (t.amount > 0 ? 'other_income' : 'other');
        D().transactions.push({ id: C.uid('t'), accountId: a.id, date: t.date, amount: C.round2(t.amount), description: t.merchant || C.cleanMerchant(t.name), bankDescription: t.name, merchant: t.merchant || C.cleanMerchant(t.name), category: cat, source: 'plaid', externalId: 'plaid:' + t.id, applied: false, createdAt: new Date().toISOString() });
        added++;
      });
    }
    r.modified.forEach((t) => { const e = D().transactions.find((x) => x.externalId === 'plaid:' + t.id); if (e) Object.assign(e, { date: t.date, amount: C.round2(t.amount), bankDescription: t.name }); });
    if (r.removed.length) { const rm = new Set(r.removed.map((id) => 'plaid:' + id)); D().transactions = D().transactions.filter((t) => !rm.has(t.externalId)); }
    App.commit();
    UI.toast(`${r.institution}: ${added} new transaction${added === 1 ? '' : 's'}${first ? `, ${r.accounts.length} account${r.accounts.length === 1 ? '' : 's'}` : ''}.`, first ? {} : { action: 'Undo', onAction: App.undo });
    refreshPlaid();
  }
  async function refreshPlaid() {
    try { S().plaid = await Host.call('plaid:status'); } catch {}
    if (S().view === 'import' || S().view === 'settings') App.render();
  }

  /* ------------------------------------------------------- import view -- */
  function viewImport() {
    const d = D(), pl = S().plaid || { items: [] };
    const recent = d.imports.filter((i) => !i.undone).slice(0, 8);
    return `
    <div class="page-head"><div><h1>Import & connect</h1><p class="muted">Bring in transactions any way you like. ALO skips the ones you already have, so importing the same file twice is safe.</p></div></div>
    <section class="drop card" id="dropZone" data-act="pickFiles">
      <div class="drop-ico">${ICON.upload}</div>
      <h2>Drop files here, or click to choose</h2>
      <p>Bank or card <b>CSV</b> exports · <b>PDF statements</b> · <b>screenshots</b> of your banking app · <b>receipts</b> · OFX/QFX</p>
      <p class="muted small">CSV files are read right here. PDFs, screenshots and receipts are read by Claude with your own account.</p>
    </section>
    <section class="grid2">
      <div class="card"><div class="card-head"><h2>Paste from your bank's website</h2></div>
        <textarea id="pasteBox" class="inp" rows="6" placeholder="Select the transactions on your bank's page, copy (Ctrl+C) and paste them here."></textarea>
        <div class="row-end"><select id="pasteAcc" class="inp"><option value="">Account: let ALO figure it out</option>${App.accOptions('', { txOnly: true })}</select><button class="btn primary" data-act="importPaste">Import pasted text</button></div></div>
      <div class="card"><div class="card-head"><h2>${ICON.link} Connect a bank (Plaid)</h2></div>
        ${Host.artifact ? `<p class="muted">Connecting a bank needs internet access, which apps inside Claude don't have. It works in the desktop version of TNet MyNetWorth. CSV files work with every bank: download one from your bank's website and drop it above.</p><a class="btn ghost" href="https://www.transformaiton.net/tools/tnet-mynetworth" target="_blank" rel="noopener">Get the desktop version</a>` : pl.configured ? `<p class="muted">Balances and transactions update straight from your bank.</p>
          ${pl.items.length ? `<ul class="plaid-items">${pl.items.map((it) => `<li><b>${esc(it.institution)}</b><small>synced ${UI.ago(it.lastSync)}</small><button class="btn ghost small" data-act="plaidSync" data-id="${esc(it.itemId)}">${ICON.refresh}Sync</button><button class="icon-btn" data-act="plaidRemove" data-id="${esc(it.itemId)}" title="Disconnect">${ICON.x}</button></li>`).join('')}</ul>` : ''}
          <button class="btn primary" data-act="plaidConnect">${ICON.bank}Connect a bank</button>`
        : `<p class="muted">Plaid links your bank so new transactions come in on their own. It needs your own free Plaid account (keys go in Settings). Most people just use CSV files, which work with every bank.</p><button class="btn ghost" data-act="go" data-view="settings">Set up Plaid in Settings</button>`}</div>
    </section>
    <section class="grid2">
      <div class="card"><div class="card-head"><h2>Where to get a CSV</h2></div>
        <ul class="howto"><li><b>Chase:</b> account → Download account activity → CSV</li><li><b>Bank of America:</b> account → Download → Microsoft Excel (CSV)</li><li><b>Capital One / Amex / Discover / Citi:</b> transactions → Download → CSV</li><li><b>Wells Fargo:</b> Download account activity → Comma delimited</li><li><b>Apple Card:</b> Wallet → statement → Export transactions (CSV)</li></ul>
        <p class="muted small">Import every month (or week): only new transactions are added.</p></div>
      <div class="card"><div class="card-head"><h2>Recent imports</h2></div>
        ${recent.length ? `<ul class="imports">${recent.map((i) => `<li><div><b>${esc(i.fileName || (i.source === 'statement' ? 'Statement' : 'Import'))}</b><small>${UI.ago(i.at)} · ${App.accLabel(App.acc(i.accountId))} · ${i.added} added${i.skipped ? ` · ${i.skipped} skipped` : ''}</small></div><button class="link" data-act="undoImport" data-id="${i.id}">Undo</button></li>`).join('')}</ul>` : '<div class="empty-mini">Nothing imported yet.</div>'}
        <button class="link small" data-act="importOld">Coming from the My Money dashboard? Import its JSON file →</button></div>
    </section>`;
  }

  /* ----------------------------------------------------------- settings -- */
  function viewSettings() {
    const s = D().settings, ai = S().ai || {}, pl = S().plaid || {};
    const st = S().win || {};
    const sw = (key, label, sub) => `<label class="srow"><span><b>${label}</b>${sub ? `<small>${sub}</small>` : ''}</span><input type="checkbox" class="switch" data-set="${key}" ${s[key] ? 'checked' : ''}></label>`;
    return `
    <div class="page-head"><div><h1>Settings</h1><p class="muted">${Host.artifact ? 'Saved privately in your Claude account.' : 'Everything stays on this computer.'}</p></div></div>
    <section class="grid2 settings">
      ${Host.artifact ? `<div class="card"><div class="card-head"><h2>${ICON.spark} ALO's brain (AI)</h2><span class="ai-badge ${ai.engine === 'none' ? 'off' : 'on'}">${ai.engine === 'none' ? 'Off' : 'Claude'}</span></div>
        <p class="muted">ALO thinks with Claude, on your own Claude account: no key or install needed. The first time, Claude asks you to allow it.</p>
        <div class="row-end"><button class="btn ghost" data-act="testAi">Test ALO</button></div>
      </div>` : `<div class="card"><div class="card-head"><h2>${ICON.spark} ALO's brain (AI)</h2><span class="ai-badge ${ai.engine === 'none' ? 'off' : 'on'}">${ai.engine === 'claude-code' ? 'Claude Code' : ai.engine === 'api' ? 'API key' : 'Off'}</span></div>
        <p class="muted">${ai.claudeCode ? `Claude Code found on this computer. ALO uses your Claude sign-in, so no key is needed.` : 'Claude Code was not found. Install it and sign in, or add an Anthropic API key.'}</p>
        <label class="srow"><span><b>Use</b></span><select class="inp" data-pref="aiEngine"><option value="auto" ${ai.pref === 'auto' ? 'selected' : ''}>Automatic</option><option value="claude-code" ${ai.pref === 'claude-code' ? 'selected' : ''}>Claude Code</option><option value="api" ${ai.pref === 'api' ? 'selected' : ''}>API key</option></select></label>
        <label class="srow"><span><b>Model</b><small>Default is the best for most</small></span><select class="inp" data-pref="aiModel"><option value="">Default</option>${['opus', 'sonnet', 'haiku'].map((m) => `<option value="${m}" ${ai.model === m ? 'selected' : ''}>${m[0].toUpperCase() + m.slice(1)}</option>`).join('')}</select></label>
        <label class="srow col"><span><b>Anthropic API key</b><small>${ai.hasKey ? 'Saved (encrypted on this computer).' : 'Optional. Only if you don\'t use Claude Code.'}</small></span>
          <span class="row-end"><input id="apiKey" class="inp" type="password" placeholder="${ai.hasKey ? '••••••••••••' : 'sk-ant-…'}" autocomplete="off"><button class="btn ghost small" data-act="saveKey">Save</button>${ai.hasKey ? '<button class="btn ghost small danger-text" data-act="removeKey">Remove</button>' : ''}</span></label>
        <div class="row-end"><button class="btn ghost" data-act="testAi">Test ALO</button>${ai.claudeCode ? '' : '<button class="btn ghost" data-act="getClaude">Get Claude Code</button>'}</div>
      </div>`}
      <div class="card"><div class="card-head"><h2>Preferences</h2></div>
        <label class="srow"><span><b>Your first name</b><small>For ALO's greeting</small></span><input class="inp" data-set="name" value="${esc(s.name || '')}" maxlength="30" placeholder="Optional"></label>
        ${sw('alo', 'ALO reactions', 'Dances for money in, sulks for money out')}
        ${sw('sound', 'Sounds', 'Cha-ching, sad trombone, fireworks')}
        <label class="srow"><span><b>Volume</b></span><input type="range" min="0" max="1" step="0.05" data-set="volume" value="${s.volume}"></label>
        <label class="srow"><span><b>Party every</b><small>Fireworks and a notification at each new high</small></span><select class="inp" data-set="milestoneStep">${[1000, 5000, 10000, 25000, 50000, 100000].map((v) => `<option value="${v}" ${+s.milestoneStep === v ? 'selected' : ''}>${money(v, { whole: true, show: true })}</option>`).join('')}</select></label>
        ${sw('privacy', 'Hide amounts', 'For screen sharing. Also the eye button at the top.')}
        ${Host.desktop ? `<label class="srow"><span><b>${esc(st.autostartLabel || 'Start with Windows')}</b><small>Open TNet MyNetWorth when you sign in</small></span><input type="checkbox" class="switch" id="autostart" ${st.autostart ? 'checked' : ''}></label>` : ''}
        <div class="row-end"><button class="btn ghost small" data-act="testParty">🎆 Test the party</button></div>
      </div>
      ${Host.artifact ? `<div class="card"><div class="card-head"><h2>${ICON.link} Bank connection and live prices</h2></div>
        <p class="muted">Connecting a bank (Plaid) and live prices for stocks and crypto need internet access, which apps inside Claude don't have. They work in the desktop version of TNet MyNetWorth. Here, import your bank's CSV files, and update a holding's price on its account.</p>
        <div class="row-end"><a class="btn ghost small" href="https://www.transformaiton.net/tools/tnet-mynetworth" target="_blank" rel="noopener">Get the desktop version</a></div>
      </div>` : `<div class="card" id="plaidKeys"><div class="card-head"><h2>${ICON.link} Bank connection (Plaid)</h2><span class="ai-badge ${pl.configured ? 'on' : 'off'}">${pl.configured ? (pl.env === 'production' ? 'Production' : 'Sandbox') : 'Not set up'}</span></div>
        <p class="muted">Optional. Create a free account at <a href="#" data-act="ext" data-url="https://dashboard.plaid.com/signup">dashboard.plaid.com</a>, then paste your keys. Sandbox is for testing (user <code>user_good</code>, password <code>pass_good</code>); real banks need Plaid production access.</p>
        <label class="srow"><span><b>Client ID</b></span><input id="plId" class="inp" placeholder="${pl.clientId ? esc(pl.clientId) + ' (saved)' : ''}" autocomplete="off"></label>
        <label class="srow"><span><b>Secret</b></span><input id="plSecret" class="inp" type="password" placeholder="${pl.configured ? '•••••••• (saved)' : ''}" autocomplete="off"></label>
        <label class="srow"><span><b>Environment</b></span><select id="plEnv" class="inp"><option value="sandbox" ${pl.env !== 'production' ? 'selected' : ''}>Sandbox (testing)</option><option value="production" ${pl.env === 'production' ? 'selected' : ''}>Production (real banks)</option></select></label>
        <div class="row-end">${pl.configured ? '<button class="btn ghost small danger-text" data-act="plaidForget">Remove keys</button>' : ''}<button class="btn primary small" data-act="plaidSave">Save keys</button></div>
      </div>`}
      <div class="card"><div class="card-head"><h2>${ICON.folder} Your data</h2></div>
        <p class="muted">${D().accounts.length} accounts · ${D().transactions.length.toLocaleString()} transactions. ${Host.artifact ? 'Saved automatically to your Claude account, private to you: not even Transformaiton can see it. Download a backup now and then.' : 'Saved automatically, with a daily backup kept for 30 days.'}</p>
        <div class="btn-col">
          ${Host.desktop ? `<button class="btn ghost" data-act="openFolder">${ICON.folder}Open the data folder</button>` : ''}
          <button class="btn ghost" data-act="exportData">${ICON.down}Download a backup (JSON)</button>
          <button class="btn ghost" data-act="importOld">${ICON.up}Restore a backup or bring My Money data</button>
          <button class="btn ghost" data-act="sample">${ICON.spark}Load sample data</button>
          <button class="btn ghost danger-text" data-act="eraseAll">${ICON.trash}Erase everything</button>
        </div></div>
    </section>
    <section class="card about"><b>TNet MyNetWorth ${esc(st.version || '')}</b> · a free tool from <a href="https://www.transformaiton.net/tools" target="_blank" rel="noopener">Transformaiton.net</a>. No tracking, no ads. ${Host.artifact ? 'Your money data is saved privately in your own Claude account. Claude reads only what you ask ALO about, on your account.' : 'No account: your money data never leaves this computer, except what you choose to send to Claude (with your own account), Plaid (with your own keys), and the symbols of your holdings for live prices.'}</section>`;
  }

  function setSetting(el) {
    const k = el.dataset.set;
    const s = D().settings;
    if (el.type === 'checkbox') s[k] = el.checked;
    else if (el.type === 'range') s[k] = Number(el.value);
    else if (k === 'milestoneStep') { s[k] = Number(el.value); D().milestone.best = Math.floor(C.totals(D()).netWorth / s[k]) * s[k]; }
    else s[k] = el.value.trim();
    App.applySettings();
    App.save();
    if (k === 'privacy' || k === 'milestoneStep') App.render();
    if (k === 'sound' && s.sound) Sound.coin();
  }

  /* -------------------------------------------------------------- misc -- */
  async function loadSample() {
    if (D().accounts.length && !(await UI.confirm('Load sample data?', 'This replaces what\'s in the app now with made-up accounts and transactions. You can undo right after.', 'Load sample', false))) return;
    App.checkpoint('sample data');
    const s = C.sampleData();
    const b = App.blank();
    App.S.data = { ...b, ...s, settings: { ...D().settings }, sample: true };
    App.commit({ quiet: true });
    App.go('dashboard');
    setTimeout(() => { Alo.wave(); Alo.say('Meet a pretend family\'s money! Click around, nothing here is real 🙂', 5000); }, 400);
    UI.toast('Sample data loaded. Erase it in Settings when you\'re ready for yours.', { action: 'Undo', onAction: App.undo });
    // use today's prices, and start the party count from there
    D().milestone.best = null;
    await refreshPrices(false);
    const step = Number(D().settings.milestoneStep) || 10000;
    D().milestone.best = Math.floor(C.totals(D()).netWorth / step) * step;
    App.save(); App.render();
  }

  const ACT = {
    pickFiles: () => pickFiles(),
    importPaste: async () => {
      const t = $('#pasteBox').value.trim();
      if (!t) { $('#pasteBox').focus(); return; }
      try { await importText(t, { accountId: $('#pasteAcc').value, fileName: 'Pasted text' }); $('#pasteBox').value = ''; } catch (e) { if (e.message !== 'no-ai') UI.toast(e.message, { kind: 'bad' }); }
    },
    undoImport: (el) => undoImport(el.dataset.id),
    plaidConnect: () => plaidConnect(),
    plaidSync: (el) => plaidSync(el.dataset.id),
    plaidRemove: async (el) => { if (await UI.confirm('Disconnect this bank?', 'Its accounts and transactions stay in the app; they just stop updating.', 'Disconnect')) { await Host.call('plaid:remove', el.dataset.id); D().accounts.forEach((a) => { if (a.plaid && a.plaid.itemId === el.dataset.id) delete a.plaid; }); App.commit({ quiet: true }); refreshPlaid(); } },
    plaidSave: async () => {
      const id = $('#plId').value.trim(), sec = $('#plSecret').value.trim(), env = $('#plEnv').value;
      if (!id || !sec) { UI.toast('Paste both the client ID and the secret.'); return; }
      S().plaid = await Host.call('plaid:setKeys', { clientId: id, secret: sec, env });
      UI.toast('Plaid keys saved (encrypted).'); App.render();
    },
    plaidForget: async () => { S().plaid = await Host.call('plaid:setKeys', null); App.render(); },
    saveKey: async () => { const k = $('#apiKey').value.trim(); if (!k) return; S().ai = await Host.call('ai:setKey', k); aiBadge(); UI.toast('API key saved (encrypted).'); App.render(); },
    removeKey: async () => { S().ai = await Host.call('ai:setKey', null); aiBadge(); App.render(); },
    testAi: async () => {
      const done = busy('Asking Claude…');
      try { const r = await ai({ system: 'You are ALO, a cheerful robot.', prompt: 'Say hi to the user in 8 words or fewer, with one emoji.' }); Alo.say(r.trim().slice(0, 120), 5000); UI.toast('ALO\'s brain works ✔'); }
      catch (e) { if (e.message !== 'no-ai') UI.toast('AI test failed: ' + e.message, { kind: 'bad', ms: 9000 }); } finally { done(); }
    },
    getClaude: () => Host.call('open:external', 'https://claude.com/product/claude-code'),
    ext: (el) => Host.call('open:external', el.dataset.url),
    testParty: () => App.celebrate(Math.floor(C.totals(D()).netWorth / (D().settings.milestoneStep || 10000)) * (D().settings.milestoneStep || 10000)),
    openFolder: () => Host.call('data:openFolder'),
    exportData: async () => {
      if (Host.artifact) {
        try { if (await Host.call('file:save', { filename: `tnet-mynetworth-backup-${C.today()}.json`, text: JSON.stringify(D(), null, 1) })) UI.toast('Backup saved.'); } catch (e) { UI.toast(e.message, { kind: 'bad' }); }
        return;
      }
      const blob = new Blob([JSON.stringify(D(), null, 1)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = `tnet-mynetworth-backup-${C.today()}.json`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    },
    eraseAll: async () => {
      if (!(await UI.confirm('Erase everything?', 'All accounts, transactions and history are removed from the app. You can undo right after; the daily backups in the data folder stay.', 'Erase'))) return;
      App.checkpoint('erase'); const s = D().settings; App.S.data = { ...App.blank(), settings: s }; App.commit({ quiet: true }); App.go('dashboard'); Chat.clear();
      UI.toast('Erased.', { action: 'Undo', onAction: App.undo });
    },
  };
  const CHANGE = {};

  /* --------------------------------------------------------------- init -- */
  function init() {
    // title bar
    $('#btnAsk').onclick = () => Chat.toggle();
    $('#btnPrivacy').onclick = () => { D().settings.privacy = !D().settings.privacy; App.applySettings(); App.save(); App.render(); };
    $('#btnUndo').onclick = () => App.undo();
    $('#wMin').onclick = () => Host.win.minimize();
    $('#wMax').onclick = () => Host.win.maximize();
    $('#wClose').onclick = () => Host.win.close();
    Host.win.onMaximized((m) => document.body.classList.toggle('maximized', !!m));
    if (!Host.desktop) $$('.win-btns').forEach((x) => { x.hidden = true; });
    // drop files anywhere
    let depth = 0;
    const ov = $('#dropOverlay');
    window.addEventListener('dragenter', (e) => { if ([...(e.dataTransfer.types || [])].includes('Files')) { depth++; ov.hidden = false; } });
    window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) ov.hidden = true; });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => {
      e.preventDefault(); depth = 0; ov.hidden = true;
      const files = [...(e.dataTransfer.files || [])];
      if (!files.length) return;
      if (!$('#chat').hidden && e.target.closest('#chat')) Chat.attach(files);
      else importFiles(files, { accountId: S().view === 'transactions' ? S().tx.account : '' });
    });
    // paste a screenshot or receipt
    document.addEventListener('paste', (e) => {
      const items = [...(e.clipboardData && e.clipboardData.items || [])].filter((i) => i.kind === 'file');
      if (!items.length) return;
      const files = items.map((i) => i.getAsFile()).filter(Boolean);
      e.preventDefault();
      if (!$('#chat').hidden) Chat.attach(files); else importFiles(files, {});
    });
    document.addEventListener('change', (e) => {
      if (e.target.dataset.pref) Host.call('prefs:set', { [e.target.dataset.pref]: e.target.value }).then(() => Host.call('ai:status')).then((s) => { S().ai = s; aiBadge(); App.render(); });
      if (e.target.id === 'autostart') Host.win.setAutostart(e.target.checked).then((v) => { S().win.autostart = v; });
    });
    Host.win.state().then((w) => { S().win = w; }).catch(() => {});
    Host.call('plaid:status').then((p) => {
      S().plaid = p;
      // background sync for connected banks, at most twice a day
      (p.items || []).forEach((it) => { if (!it.lastSync || Date.now() - new Date(it.lastSync) > 12 * 3600e3) plaidSync(it.itemId).catch(() => {}); });
    }).catch(() => {});
    const pa = D().pricesAt;
    if (!pa || Date.now() - new Date(pa) > 6 * 3600e3) setTimeout(() => refreshPrices(false), 2500);
  }

  return {
    ACT, CHANGE, init, aiBadge, ai, busy, ctx, fileToPayload, needAi,
    quickAdd, editTxn, transfer, editAccount, setValue, pickFiles, importFiles, importText, aiRead, fileReceipt, preview,
    refreshPrices, plaidConnect, plaidSync, viewImport, viewSettings, setSetting, loadSample,
  };
})();
