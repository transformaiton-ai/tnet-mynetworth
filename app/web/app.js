/* TNet MyNetWorth: app state, saving, money changes (with undo), ALO's reactions, and the main screens. */
const App = (() => {
  'use strict';
  const { $, $$, esc, money, date, ICON } = UI;
  const C = Core;

  const S = {
    data: null,
    view: 'dashboard',
    dashPeriod: null, // null: this month, or last month while this one has no spending yet
    tx: { q: '', account: '', category: '', period: 'all', type: '', limit: 200, sel: new Set() },
    rep: { period: 'lastMonth', account: '', open: {} },
    accFilter: 'all', accQ: '',
    ai: { engine: 'none' },
    plaid: { configured: false, items: [] },
    undo: [],
  };

  function blank() {
    return {
      app: 'tnet-mynetworth', version: 1, createdAt: new Date().toISOString(),
      accounts: [], transactions: [], imports: [], rules: [], snapshots: [], expected: [],
      milestone: { best: null },
      settings: { sound: true, volume: 0.7, alo: true, milestoneStep: 10000, privacy: false, name: '' },
    };
  }

  /* ------------------------------------------------------------ saving -- */
  let saveTimer = 0, saving = Promise.resolve();
  function save(now) {
    clearTimeout(saveTimer);
    const run = () => { saving = saving.then(() => Host.call('data:save', JSON.stringify(S.data))).catch((e) => UI.toast('Could not save: ' + e.message, { kind: 'bad' })); };
    if (now) run(); else saveTimer = setTimeout(run, 350);
  }
  window.addEventListener('beforeunload', () => { if (saveTimer) { clearTimeout(saveTimer); Host.call('data:save', JSON.stringify(S.data)); } });

  /** Remember the data before a change, for Undo. */
  function checkpoint(label) {
    S.undo.push({ label, json: JSON.stringify(S.data) });
    if (S.undo.length > 25) S.undo.shift();
  }
  function undo() {
    const u = S.undo.pop();
    if (!u) return;
    S.data = JSON.parse(u.json);
    commit({ quiet: true });
    UI.toast(`Undone: ${u.label}`);
  }

  /** After any change: net worth snapshot, milestone check, save, redraw. */
  function commit(o = {}) {
    const t = C.totals(S.data);
    const d = C.today();
    const snaps = S.data.snapshots;
    const last = snaps[snaps.length - 1];
    const snap = { date: d, netWorth: t.netWorth, assets: t.assets, debts: t.debts };
    if (last && last.date === d) snaps[snaps.length - 1] = snap; else snaps.push(snap);
    if (snaps.length > 3000) snaps.splice(0, snaps.length - 3000);
    checkMilestone(t.netWorth, o.quiet);
    save();
    render();
    updateBadges();
  }

  function checkMilestone(nw, quiet) {
    const step = Number(S.data.settings.milestoneStep) || 10000;
    const level = Math.floor(nw / step) * step;
    const m = S.data.milestone || (S.data.milestone = { best: null });
    if (m.best == null) { m.best = level; return; }
    if (level > m.best && level >= step) {
      m.best = level;
      if (!quiet) setTimeout(() => celebrate(level), 700);
    }
  }
  function celebrate(level) {
    const txt = `New high! Your net worth passed ${money(level, { whole: true, show: true })} 🎉`;
    Fireworks.show({ count: 9, span: 2600 });
    Sound.fanfare();
    Alo.celebrate(txt);
    UI.toast(`🎉 ${txt}`, { kind: 'party', ms: 7000 });
    Host.call('notify', '🎉 New net worth milestone!', `You passed ${money(level, { whole: true, show: true })}. ALO is throwing a party!`).catch(() => {});
    Host.win.attention();
  }

  /** ALO and the sounds react to money moving. */
  function react(amount, what) {
    if (!S.data.settings.alo || !amount) return;
    const a = money(Math.abs(amount), { show: true });
    if (amount > 0) { Sound.chaChing(); Alo.income(a, amount >= 1000); }
    else { if (Math.abs(amount) >= 100) Sound.wowa(); else Sound.spend(); Alo.expense(a, what, Math.abs(amount) >= 100); }
  }

  /* --------------------------------------------------- money changes -- */
  const acc = (id) => S.data.accounts.find((a) => a.id === id);
  const txOf = (accountId) => S.data.transactions.filter((t) => t.accountId === accountId);

  /** Adds one transaction and moves the account balance. */
  function addTxn(t, o = {}) {
    const a = acc(t.accountId);
    if (!a) throw new Error('Pick an account first.');
    const amount = C.round2(Number(t.amount));
    if (!Number.isFinite(amount) || !amount) throw new Error('Enter an amount.');
    const tx = {
      id: C.uid('t'), accountId: a.id, date: t.date || C.today(), amount,
      description: String(t.description || t.merchant || 'Transaction').slice(0, 140),
      merchant: t.merchant || '', category: C.CAT[t.category] ? t.category : (C.categorize(t.description, amount, S.data.rules) || (amount > 0 ? 'other_income' : 'other')),
      source: t.source || 'manual', applied: true, notes: t.notes || '', createdAt: new Date().toISOString(),
    };
    if (t.bankDescription) tx.bankDescription = t.bankDescription;
    if (!o.noCheckpoint) checkpoint(`${tx.description} ${money(amount, { show: true })}`);
    S.data.transactions.push(tx);
    if (!C.typeOf(a).holdings) a.balance = C.round2((Number(a.balance) || 0) + C.effect(a, amount));
    a.updatedAt = new Date().toISOString();
    S.data.lastAccount = a.id;
    if (!o.noCommit) { commit(); if (C.kindOf(tx) !== 'transfer') react(amount, tx.description); }
    return tx;
  }

  /** Moves money between two of the user's accounts (e.g. paying a card). */
  function addTransfer(fromId, toId, amount, dateStr, desc) {
    const a = acc(fromId), b = acc(toId);
    if (!a || !b || a === b) throw new Error('Pick two different accounts.');
    amount = Math.abs(C.round2(amount));
    if (!amount) throw new Error('Enter an amount.');
    checkpoint(`Transfer ${money(amount, { show: true })}`);
    const tid = C.uid('tr');
    addTxn({ accountId: a.id, amount: -amount, date: dateStr, description: desc || `Transfer to ${b.name}`, category: 'transfer' }, { noCheckpoint: true, noCommit: true });
    addTxn({ accountId: b.id, amount, date: dateStr, description: desc || `Transfer from ${a.name}`, category: 'transfer' }, { noCheckpoint: true, noCommit: true });
    S.data.transactions.slice(-2).forEach((t) => { t.transferId = tid; });
    commit();
    Alo.flash('wink', 1200); Sound.coin();
  }

  function deleteTxn(id, o = {}) {
    const i = S.data.transactions.findIndex((t) => t.id === id);
    if (i < 0) return;
    const t = S.data.transactions[i];
    if (!o.noCheckpoint) checkpoint(`delete ${t.description}`);
    const a = acc(t.accountId);
    if (a && t.applied && !C.typeOf(a).holdings) a.balance = C.round2((Number(a.balance) || 0) - C.effect(a, t.amount));
    S.data.transactions.splice(i, 1);
    if (!o.noCommit) commit();
  }

  function updateTxn(id, patch) {
    const t = S.data.transactions.find((x) => x.id === id);
    if (!t) return;
    checkpoint(`edit ${t.description}`);
    const a = acc(t.accountId);
    if ('amount' in patch || 'accountId' in patch) {
      if (a && t.applied && !C.typeOf(a).holdings) a.balance = C.round2(a.balance - C.effect(a, t.amount));
      Object.assign(t, patch);
      const b = acc(t.accountId);
      if (b && t.applied && !C.typeOf(b).holdings) b.balance = C.round2((Number(b.balance) || 0) + C.effect(b, t.amount));
    } else Object.assign(t, patch);
    commit();
  }

  /** Category change, with an offer to remember it for this merchant. */
  function setCategory(id, category) {
    const t = S.data.transactions.find((x) => x.id === id);
    if (!t || t.category === category) return;
    updateTxn(id, { category });
    const key = ruleKey(t);
    if (!key) return;
    const others = S.data.transactions.filter((x) => x.id !== t.id && x.category !== category && ruleKey(x) === key);
    UI.toast(`Always put “${key}” in ${C.cat(category).name}?${others.length ? ` (${others.length} more)` : ''}`, {
      action: 'Yes, always', ms: 9000,
      onAction: () => {
        S.data.rules = S.data.rules.filter((r) => r.match !== key);
        S.data.rules.unshift({ match: key, category });
        others.forEach((x) => { x.category = category; });
        commit({ quiet: true });
        UI.toast(`Got it. “${key}” is ${C.cat(category).name} from now on.`);
      },
    });
  }
  function ruleKey(t) {
    const m = t.merchant || C.cleanMerchant(t.bankDescription || t.description);
    return m && m.length >= 3 ? m.toUpperCase().slice(0, 30) : '';
  }

  /** Sets an account's value (a house estimate, a corrected bank balance) and keeps a record. */
  function setBalance(id, value, note) {
    const a = acc(id);
    if (!a) return;
    value = C.round2(value);
    const diff = C.round2(value - (Number(a.balance) || 0));
    if (!diff) return;
    checkpoint(`${a.name} balance`);
    const amount = C.isDebt(a) ? -diff : diff;
    S.data.transactions.push({ id: C.uid('t'), accountId: a.id, date: C.today(), amount, description: note || (C.typeOf(a).tx ? 'Balance correction' : 'Value update'), merchant: '', category: 'adjustment', source: 'manual', applied: true, createdAt: new Date().toISOString() });
    a.balance = value; a.balanceAsOf = C.today(); a.updatedAt = new Date().toISOString();
    commit();
    if (amount > 0) { Sound.coin(); Alo.flash('joy', 1500); } else Alo.flash('worried', 1500);
  }

  function addAccount(o) {
    const t = C.TYPES[o.type] ? o.type : 'otherAsset';
    const a = {
      id: C.uid('acc'), name: String(o.name || C.TYPES[t].label).slice(0, 60), type: t, institution: o.institution || '', last4: String(o.last4 || '').replace(/\D/g, '').slice(-4),
      balance: C.round2(Math.abs(Number(o.balance) || 0)), balanceAsOf: C.today(), creditLimit: o.creditLimit ? Number(o.creditLimit) : undefined, apy: o.apy ? Number(o.apy) : undefined,
      holdings: o.holdings || [], notes: o.notes || '', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    if (o.plaid) a.plaid = o.plaid;
    S.data.accounts.push(a);
    return a;
  }

  /* ------------------------------------------------------------- views -- */
  const VIEWS = { dashboard: viewDashboard, accounts: viewAccounts, transactions: viewTransactions, reports: viewReports, import: () => Flows.viewImport(), settings: () => Flows.viewSettings() };
  function go(view, o = {}) {
    S.view = view;
    if (o.account !== undefined) { S.tx.account = o.account; S.tx.limit = 200; S.tx.sel.clear(); }
    Object.assign(S.tx, o.tx || {});
    render();
    $('#main').scrollTop = 0;
  }
  function render() {
    if (!S.data) return;
    $$('.nav-btn').forEach((b) => b.classList.toggle('on', b.dataset.view === S.view));
    const v = $('#view');
    const keep = document.activeElement && document.activeElement.id === 'txSearch' ? { id: 'txSearch', pos: document.activeElement.selectionStart } : null;
    v.innerHTML = VIEWS[S.view]();
    v.dataset.view = S.view;
    if (keep) { const i = $('#' + keep.id); if (i) { i.focus(); i.setSelectionRange(keep.pos, keep.pos); } }
    placeAlo();
  }
  function placeAlo() {
    const chatOpen = !$('#chat').hidden;
    const hero = $('#heroAlo');
    $('#aloDock').hidden = chatOpen || !!hero;
    if (chatOpen) Alo.moveTo($('#chatAlo'));
    else if (hero) Alo.moveTo(hero);
    else Alo.moveTo($('#aloDockSlot'));
  }
  function updateBadges() {
    const n = S.data.transactions.length;
    const b = $('#navTxCount'); if (b) b.textContent = n ? n.toLocaleString() : '';
    const a = $('#navAccCount'); if (a) a.textContent = S.data.accounts.length || '';
  }

  const pill = (id) => { const c = C.cat(id); return `<span class="cat-pill" style="--c:${c.color}">${c.emoji} ${esc(c.name)}</span>`; };
  const amt = (n, cls = '') => `<span class="amt ${n > 0 ? 'pos' : n < 0 ? 'neg' : ''} ${cls}">${money(n, { sign: true })}</span>`;
  function accLabel(a) { return a ? `${esc(a.name)}${a.last4 ? ' ••' + esc(a.last4) : ''}` : 'Deleted account'; }

  function monthsBack(n) {
    const out = [];
    const t = C.toDate(C.today());
    for (let i = n - 1; i >= 0; i--) { const d = new Date(t.getFullYear(), t.getMonth() - i, 1); out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); }
    return out;
  }

  /* --------------------------------------------------------- dashboard -- */
  function viewDashboard() {
    const d = S.data, t = C.totals(d);
    const name = d.settings.name ? `, ${esc(d.settings.name)}` : '';
    if (!d.accounts.length) return welcome(name);
    const tm = C.periodRange('thisMonth'), lm = C.periodRange('lastMonth'), ty = C.periodRange('thisYear');
    const sTM = C.summarize(d, tm), sLM = C.summarize(d, lm), sTY = C.summarize(d, ty);
    // change since the start of the month (or since the first day the app knew about, if that's later)
    const prior = [...d.snapshots].reverse().find((s) => s.date < tm.from);
    const startSnap = prior || (d.snapshots[0] && d.snapshots[0].date < C.today() ? d.snapshots[0] : null);
    const delta = startSnap ? C.round2(t.netWorth - startSnap.netWorth) : null;
    const step = Number(d.settings.milestoneStep) || 10000;
    // parties happen at new records only, so the next one is above the best level reached so far
    const best = d.milestone && d.milestone.best != null ? d.milestone.best : -Infinity;
    const next = Math.max((Math.floor(t.netWorth / step) + 1) * step, best + step);
    const pct = Math.max(2, Math.min(100, ((t.netWorth - (next - step)) / step) * 100));
    const trend = d.snapshots.slice(-365).map((s) => ({ date: s.date, value: s.netWorth }));
    const spendDiff = sLM.expense ? ((sTM.expense / sLM.expense) - 1) * 100 : 0;

    // spending donut
    const period = S.dashPeriod || (sTM.expense ? 'thisMonth' : 'lastMonth');
    const p = C.periodRange(period), sp = C.summarize(d, p);
    const groups = Object.entries(sp.byGroup).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
    const gColor = (g) => (C.CATEGORIES.find((c) => c.group === g) || {}).color || '#5b6a86';
    const gEmoji = (g) => (C.CATEGORIES.find((c) => c.group === g) || {}).emoji || '•';
    const segs = groups.map(([g, v]) => ({ label: g, value: v, color: gColor(g) }));

    const months = monthsBack(12).map((k) => {
      const r = C.summarize(d, { from: k + '-01', to: k + '-31' });
      return { label: C.monthLabel(k, true), income: r.income, expense: r.expense };
    });

    // where money lives
    const byGroup = {};
    d.accounts.filter((a) => !a.archived).forEach((a) => {
      const g = C.typeOf(a).group, b = C.balanceOf(a);
      const k = C.isDebt(a) ? 'debt:' + g : g;
      byGroup[k] = (byGroup[k] || 0) + b;
    });
    const lives = Object.entries(byGroup).map(([k, v]) => {
      const debt = k.startsWith('debt:'); const g = debt ? k.slice(5) : k;
      return { label: (C.GROUPS.find((x) => x.id === g) || {}).label || g, value: v, debt };
    }).sort((a, b) => (a.debt - b.debt) || (b.value - a.value));
    const maxLive = Math.max(1, ...lives.map((l) => l.value));

    const recent = [...d.transactions].sort((a, b) => (b.date + b.createdAt > a.date + a.createdAt ? 1 : -1)).slice(0, 8);

    return `
    <section class="hero card">
      <div class="hero-main">
        <div class="eyebrow">${UI.greeting()}${name}. Here's where you stand.</div>
        <div class="nw-label">Net worth</div>
        <div class="nw-value" id="nwValue">${money(t.netWorth)}</div>
        <div class="nw-sub">
          ${delta == null ? '' : `<span class="chip ${delta >= 0 ? 'up' : 'down'}">${delta >= 0 ? '▲' : '▼'} ${money(Math.abs(delta), { whole: true })} ${prior ? 'this month' : 'since ' + date(startSnap.date)}</span>`}
          <span class="muted">You own ${money(t.assets, { whole: true })} · you owe ${money(t.debts, { whole: true })}</span>
        </div>
        <div class="milestone" title="ALO throws a party at every new ${money(step, { whole: true, show: true })}">
          <div class="ms-bar"><i style="width:${pct.toFixed(1)}%"></i></div>
          <span>🎆 Next party at <b>${money(next, { whole: true })}</b> · ${money(next - t.netWorth, { whole: true })} to go${best > t.netWorth ? ` <small>(your record is ${money(best, { whole: true })})</small>` : ''}</span>
        </div>
        <div class="quick">
          <button class="qbtn out" data-act="quickAdd" data-kind="expense">${ICON.minus}<span>Expense</span></button>
          <button class="qbtn in" data-act="quickAdd" data-kind="income">${ICON.plus}<span>Income</span></button>
          <button class="qbtn" data-act="receipt">${ICON.camera}<span>Snap receipt</span></button>
          <button class="qbtn" data-act="go" data-view="import">${ICON.upload}<span>Import</span></button>
          <button class="qbtn ask" data-act="chat">${ICON.chat}<span>Ask ALO</span></button>
        </div>
      </div>
      <div class="hero-trend">
        <div class="trend-head"><span>Net worth over time</span><small>${trend.length > 1 ? date(trend[0].date, { year: true }) + ' – today' : 'grows as you use the app'}</small></div>
        ${UI.area(trend.length > 1 ? trend : [{ date: C.addDays(C.today(), -1), value: t.netWorth }, { date: C.today(), value: t.netWorth }], { w: 520, h: 150 })}
      </div>
      <div class="hero-alo" id="heroAlo"></div>
    </section>

    <section class="kpis">
      ${kpi('Spent this month', money(sTM.expense), !sTM.expense ? 'Nothing logged yet' : sLM.expense ? `<span class="${spendDiff > 0 ? 'bad' : 'good'}">${spendDiff > 0 ? '▲' : '▼'} ${Math.abs(spendDiff).toFixed(0)}%</span> vs ${esc(lm.label.split(' ')[0])}` : tm.label, 'out', 'transactions', 'thisMonth', 'expense')}
      ${kpi('Earned this month', money(sTM.income), `Saved ${money(sTM.income - sTM.expense, { whole: true })}`, 'in', 'transactions', 'thisMonth', 'income')}
      ${kpi(`Spent in ${esc(lm.label.split(' ')[0])}`, money(sLM.expense), `Earned ${money(sLM.income, { whole: true })}`, 'out', 'transactions', 'lastMonth', 'expense')}
      ${kpi(`${new Date().getFullYear()} so far`, money(sTY.expense), `spent · earned ${money(sTY.income, { whole: true })}`, 'out', 'reports', 'thisYear', '')}
    </section>

    <section class="grid2">
      <div class="card">
        <div class="card-head"><h2>Where your money goes</h2>
          <div class="seg">${['thisMonth', 'lastMonth', 'thisYear', 'lastYear'].map((k) => `<button class="${period === k ? 'on' : ''}" data-act="dashPeriod" data-p="${k}">${{ thisMonth: 'This month', lastMonth: 'Last month', thisYear: 'This year', lastYear: 'Last year' }[k]}</button>`).join('')}</div></div>
        ${groups.length ? `<div class="donut-row">
          <div class="donut-box">${UI.donut(segs, { size: 176, thickness: 24 })}<div class="donut-center"><b>${money(sp.expense, { whole: true })}</b><small>${esc(p.label)}</small></div></div>
          <ul class="legend">${groups.slice(0, 7).map(([g, v]) => `<li data-act="repGroup" data-g="${esc(g)}" data-p="${period}"><i style="background:${gColor(g)}"></i><span>${gEmoji(g)} ${esc(g)}</span><b>${money(v, { whole: true })}</b><small>${((v / sp.expense) * 100).toFixed(0)}%</small></li>`).join('')}</ul>
        </div>` : `<div class="empty-mini">No spending in ${esc(p.label)} yet. Import a bank file or add an expense.</div>`}
      </div>
      <div class="card">
        <div class="card-head"><h2>Money in vs out</h2><div class="legend-inline"><span><i class="in"></i>Earned</span><span><i class="out"></i>Spent</span></div></div>
        ${UI.bars(months, { w: 560, h: 210 })}
      </div>
    </section>

    <section class="grid2">
      <div class="card">
        <div class="card-head"><h2>Where your money lives</h2><button class="link" data-act="go" data-view="accounts">All accounts →</button></div>
        <ul class="lives">${lives.map((l) => `<li class="${l.debt ? 'debt' : ''}"><span>${esc(l.label)}${l.debt ? ' (owed)' : ''}</span><div class="lbar"><i style="width:${Math.max(1.5, (l.value / maxLive) * 100).toFixed(1)}%"></i></div><b>${l.debt ? '−' : ''}${money(l.value, { whole: true })}</b></li>`).join('')}</ul>
      </div>
      <div class="card">
        <div class="card-head"><h2>Recent activity</h2><button class="link" data-act="go" data-view="transactions">See all →</button></div>
        ${recent.length ? `<ul class="mini-tx">${recent.map((x) => `<li data-act="editTxn" data-id="${x.id}"><span class="em">${C.cat(x.category).emoji}</span><div><b>${esc(x.description)}</b><small>${date(x.date)} · ${accLabel(acc(x.accountId))}</small></div>${amt(x.amount)}</li>`).join('')}</ul>` : '<div class="empty-mini">Nothing yet.</div>'}
      </div>
    </section>`;
  }
  function kpi(label, value, sub, kind, view, period, type) {
    return `<button class="kpi card ${kind}" data-act="kpi" data-view="${view}" data-p="${period}" data-type="${type}"><span class="kpi-label">${label}</span><span class="kpi-value">${value}</span><span class="kpi-sub">${sub}</span></button>`;
  }
  function welcome(name) {
    return `<section class="hero card welcome">
      <div class="hero-main">
        <div class="eyebrow">${UI.greeting()}${name}! I'm ALO 👋</div>
        <h1 class="welcome-title">Let's find out what you're really worth.</h1>
        <p class="muted">Add what you own (bank accounts, cash, your home, car, gold, crypto…) and what you owe (cards, loans). I'll add it all up, sort every expense, and throw a party every time you grow by ${money(Number(S.data.settings.milestoneStep) || 10000, { whole: true, show: true })}.</p>
        <div class="start-grid">
          <button class="start" data-act="addAccount">${ICON.plus}<b>Add an account</b><small>Bank, card, house, car, gold…</small></button>
          <button class="start" data-act="go" data-view="import">${ICON.upload}<b>Import a bank file</b><small>CSV, statement PDF or screenshot</small></button>
          <button class="start" data-act="chat">${ICON.chat}<b>Just tell me</b><small>“I have $8,000 in Chase checking”</small></button>
          <button class="start" data-act="sample">${ICON.spark}<b>Try with sample data</b><small>See how it looks first</small></button>
        </div>
        <button class="link small" data-act="importOld">Coming from the My Money dashboard? Bring your data over →</button>
      </div>
      <div class="hero-alo big" id="heroAlo"></div>
    </section>`;
  }

  /* ---------------------------------------------------------- accounts -- */
  function viewAccounts() {
    const d = S.data, t = C.totals(d);
    const counts = {};
    d.accounts.forEach((a) => { const g = C.typeOf(a).group; counts[g] = (counts[g] || 0) + 1; });
    const q = S.accQ.toLowerCase();
    const list = d.accounts.filter((a) => (S.accFilter === 'all' || C.typeOf(a).group === S.accFilter) && (!q || `${a.name} ${a.institution} ${a.last4} ${a.notes}`.toLowerCase().includes(q)));
    const own = list.filter((a) => !C.isDebt(a)), owe = list.filter((a) => C.isDebt(a));
    const hasHoldings = d.accounts.some((a) => (a.holdings || []).length);
    return `
    <div class="page-head"><div><h1>Accounts</h1><p class="muted">Everything you own and owe. Click one to see its activity.</p></div>
      <div class="actions">${hasHoldings && !Host.artifact ? `<button class="btn ghost" data-act="prices">${ICON.refresh}Refresh prices</button>` : ''}<button class="btn primary" data-act="addAccount">${ICON.plus}Add account</button></div></div>
    <div class="strip card">
      <div><small>You own</small><b class="pos">${money(t.assets)}</b></div>
      <div><small>You owe</small><b class="neg">${money(t.debts)}</b></div>
      <div><small>Net worth</small><b>${money(t.netWorth)}</b></div>
    </div>
    <div class="filters">
      <div class="chips"><button class="chip-btn ${S.accFilter === 'all' ? 'on' : ''}" data-act="accFilter" data-g="all">All <i>${d.accounts.length}</i></button>
      ${C.GROUPS.filter((g) => counts[g.id]).map((g) => `<button class="chip-btn ${S.accFilter === g.id ? 'on' : ''}" data-act="accFilter" data-g="${g.id}">${esc(g.label)} <i>${counts[g.id]}</i></button>`).join('')}</div>
      <label class="search">${ICON.search}<input id="accSearch" placeholder="Search name, bank or last 4 digits" value="${esc(S.accQ)}"></label>
    </div>
    ${!d.accounts.length ? `<div class="empty card"><p>No accounts yet.</p><button class="btn primary" data-act="addAccount">${ICON.plus}Add your first account</button></div>` : ''}
    ${own.length ? `<h2 class="sec">What you own <span>${money(own.reduce((s, a) => s + C.balanceOf(a), 0))}</span></h2><div class="acc-grid">${own.map(accCard).join('')}</div>` : ''}
    ${owe.length ? `<h2 class="sec">What you owe <span class="neg">${money(-owe.reduce((s, a) => s + C.balanceOf(a), 0))}</span></h2><div class="acc-grid">${owe.map(accCard).join('')}</div>` : ''}`;
  }
  function accCard(a) {
    const T = C.typeOf(a), b = C.balanceOf(a), debt = C.isDebt(a);
    let extra = '';
    if (T.limit && a.creditLimit) {
      const u = Math.min(100, (b / a.creditLimit) * 100);
      extra = `<div class="util ${u > 30 ? 'warn' : ''}"><div class="ubar"><i style="width:${u.toFixed(1)}%"></i></div><small>${u.toFixed(0)}% used · ${money(Math.max(0, a.creditLimit - b), { whole: true })} available</small></div>`;
    } else if ((a.holdings || []).length) {
      extra = `<div class="hold-line">${a.holdings.slice(0, 4).map((h) => `<span>${esc(h.symbol)} <b>${+Number(h.qty).toFixed(6)}</b></span>`).join('')}${a.holdings.length > 4 ? `<span>+${a.holdings.length - 4}</span>` : ''}</div><small class="muted">Prices ${a.pricesAt ? UI.ago(a.pricesAt) : 'entered by you'}</small>`;
    } else if (a.apy) extra = `<small class="muted">${a.apy}% APY · about ${money((b * a.apy) / 1200, { whole: false })}/month</small>`;
    const n = T.tx ? txOf(a.id).length : 0;
    return `<article class="acc-card ${debt ? 'debt' : ''}" data-act="openAccount" data-id="${a.id}">
      <div class="acc-top"><span class="acc-ico">${T.icon}</span><div class="acc-name"><b>${esc(a.name)}</b><small>${[a.institution, a.last4 ? '••' + a.last4 : '', T.label].filter(Boolean).map(esc).join(' · ')}</small></div>
        <button class="icon-btn" data-act="editAccount" data-id="${a.id}" title="Edit">${ICON.edit}</button></div>
      <div class="acc-bal ${debt ? 'neg' : ''}">${debt && b ? '−' : ''}${money(b)}</div>
      ${extra}
      <div class="acc-foot"><small class="muted">${a.plaid ? '🔗 Connected · ' : ''}${T.tx ? `${n} transaction${n === 1 ? '' : 's'}` : `Updated ${a.updatedAt || a.createdAt ? date(C.iso(new Date(a.updatedAt || a.createdAt))) : '—'}`}</small>
        <span class="acc-actions">${T.tx ? `<button class="mini out" data-act="quickAdd" data-kind="expense" data-id="${a.id}" title="Add an expense">−</button><button class="mini in" data-act="quickAdd" data-kind="income" data-id="${a.id}" title="Add money in">+</button>` : `<button class="mini" data-act="setValue" data-id="${a.id}">Update value</button>`}</span></div>
    </article>`;
  }

  /* ------------------------------------------------------ transactions -- */
  function txFiltered() {
    const f = S.tx, p = C.periodRange(f.period);
    const q = f.q.trim().toUpperCase();
    return S.data.transactions.filter((t) => {
      if (f.account && t.accountId !== f.account) return false;
      if (f.category && (f.category.startsWith('g:') ? C.cat(t.category).group !== f.category.slice(2) : t.category !== f.category)) return false;
      if (t.date < p.from || t.date > p.to) return false;
      const k = C.kindOf(t);
      if (f.type === 'expense' && k !== 'expense') return false;
      if (f.type === 'income' && k !== 'income') return false;
      if (f.type === 'transfer' && k !== 'transfer' && k !== 'adjustment') return false;
      if (q && !`${t.description} ${t.merchant} ${t.bankDescription || ''} ${t.notes || ''} ${Math.abs(t.amount).toFixed(2)}`.toUpperCase().includes(q)) return false;
      return true;
    }).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt || '') > (a.createdAt || '') ? 1 : -1));
  }
  function catOptions(sel, withGroups) {
    let out = '', lastG = '';
    for (const c of C.CATEGORIES) {
      if (c.group !== lastG) { out += `${lastG ? '</optgroup>' : ''}<optgroup label="${esc(c.group)}">`; lastG = c.group; if (withGroups) out += `<option value="g:${esc(c.group)}" ${sel === 'g:' + c.group ? 'selected' : ''}>All ${esc(c.group)}</option>`; }
      out += `<option value="${c.id}" ${sel === c.id ? 'selected' : ''}>${c.emoji} ${esc(c.name)}</option>`;
    }
    return out + '</optgroup>';
  }
  function accOptions(sel, o = {}) {
    return S.data.accounts.filter((a) => !o.txOnly || C.typeOf(a).tx).map((a) => `<option value="${a.id}" ${sel === a.id ? 'selected' : ''}>${C.typeOf(a).icon} ${esc(a.name)}${a.last4 ? ' ••' + esc(a.last4) : ''}</option>`).join('');
  }
  function viewTransactions() {
    const f = S.tx, list = txFiltered();
    const a = f.account ? acc(f.account) : null;
    let spent = 0, got = 0;
    list.forEach((t) => { const k = C.kindOf(t); if (k === 'expense') spent -= t.amount; else if (k === 'income') got += t.amount; });
    const shown = list.slice(0, f.limit);
    const head = a ? accountHeader(a) : `<div class="page-head"><div><h1>Transactions</h1><p class="muted">Every expense and income across your accounts. Change a category and ALO remembers it.</p></div>
      <div class="actions"><button class="btn ghost" data-act="go" data-view="import">${ICON.upload}Import</button><button class="btn primary" data-act="quickAdd" data-kind="expense">${ICON.plus}Add</button></div></div>`;
    return `${head}
    <div class="filters card">
      <label class="search grow">${ICON.search}<input id="txSearch" placeholder="Search merchant, note or amount" value="${esc(f.q)}"></label>
      ${a ? '' : `<select data-f="account"><option value="">All accounts</option>${accOptions(f.account)}</select>`}
      <select data-f="category"><option value="">All categories</option>${catOptions(f.category, true)}</select>
      <select data-f="period">${[['all', 'All time'], ['thisMonth', 'This month'], ['lastMonth', 'Last month'], ['last30', 'Last 30 days'], ['last90', 'Last 90 days'], ['thisYear', 'This year'], ['lastYear', 'Last year']].map(([v, l]) => `<option value="${v}" ${f.period === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <select data-f="type">${[['', 'Everything'], ['expense', 'Spending'], ['income', 'Income'], ['transfer', 'Transfers']].map(([v, l]) => `<option value="${v}" ${f.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${f.q || f.category || f.period !== 'all' || f.type || (!a && f.account) ? `<button class="link" data-act="txClear">Clear</button>` : ''}
    </div>
    <div class="tx-sum"><span>${list.length.toLocaleString()} transaction${list.length === 1 ? '' : 's'}</span>${spent ? `<span>Spent <b class="neg">${money(spent)}</b></span>` : ''}${got ? `<span>Received <b class="pos">${money(got)}</b></span>` : ''}
      ${f.sel.size ? `<span class="bulk">${f.sel.size} selected <select data-act-change="bulkCat"><option value="">Set category…</option>${catOptions('')}</select><button class="btn ghost small danger-text" data-act="bulkDelete">${ICON.trash}Delete</button><button class="link" data-act="bulkNone">Clear</button></span>` : ''}</div>
    ${list.length ? `<div class="tx-table card">
      <div class="tx-row head"><input type="checkbox" data-act="selAll" ${f.sel.size && f.sel.size === shown.length ? 'checked' : ''}><span>Date</span><span>Description</span><span>Category</span><span class="r">Amount</span><span></span></div>
      ${shown.map((t) => txRow(t, !a)).join('')}
    </div>${list.length > f.limit ? `<div class="more"><button class="btn ghost" data-act="txMore">Show ${Math.min(500, list.length - f.limit)} more</button></div>` : ''}`
      : `<div class="empty card"><p>${S.data.transactions.length ? 'Nothing matches these filters.' : 'No transactions yet. Import a bank file, snap a receipt, or tell ALO what you bought.'}</p><button class="btn primary" data-act="go" data-view="import">${ICON.upload}Import transactions</button></div>`}`;
  }
  function txRow(t, showAcc) {
    const a = acc(t.accountId);
    const sub = [t.bankDescription && t.bankDescription !== t.description ? esc(t.bankDescription) : '', showAcc ? accLabel(a) : '', t.source === 'receipt' ? '🧾 receipt' : t.source === 'chat' ? '💬 via ALO' : t.source === 'plaid' ? '🔗 bank' : ''].filter(Boolean).join(' · ');
    return `<div class="tx-row ${S.tx.sel.has(t.id) ? 'sel' : ''}">
      <input type="checkbox" data-act="sel" data-id="${t.id}" ${S.tx.sel.has(t.id) ? 'checked' : ''}>
      <span class="d">${date(t.date)}</span>
      <span class="desc" data-act="editTxn" data-id="${t.id}"><b>${esc(t.description)}</b>${sub ? `<small>${sub}</small>` : ''}</span>
      <select class="cat-sel" data-act-change="txCat" data-id="${t.id}" style="--c:${C.cat(t.category).color}">${catOptions(t.category)}</select>
      ${amt(t.amount, 'r')}
      <button class="icon-btn" data-act="editTxn" data-id="${t.id}" title="Edit">${ICON.edit}</button>
    </div>`;
  }
  function accountHeader(a) {
    const T = C.typeOf(a), b = C.balanceOf(a), debt = C.isDebt(a);
    return `<div class="acc-head card">
      <button class="link" data-act="go" data-view="accounts">← Accounts</button>
      <div class="acc-head-main"><span class="acc-ico big">${T.icon}</span>
        <div><h1>${esc(a.name)}</h1><small class="muted">${[a.institution, a.last4 ? '••' + a.last4 : '', T.label, a.plaid ? 'connected to your bank' : ''].filter(Boolean).map(esc).join(' · ')}</small></div>
        <div class="acc-head-bal"><small>${debt ? 'You owe' : T.tx ? 'Balance' : 'Value'}</small><b class="${debt ? 'neg' : ''}">${money(b)}</b>${a.creditLimit ? `<small>Limit ${money(a.creditLimit, { whole: true })}</small>` : ''}</div></div>
      <div class="actions">
        ${T.tx ? `<button class="btn out" data-act="quickAdd" data-kind="expense" data-id="${a.id}">${ICON.minus}Expense</button><button class="btn in" data-act="quickAdd" data-kind="income" data-id="${a.id}">${ICON.plus}Money in</button><button class="btn ghost" data-act="transfer" data-id="${a.id}">${ICON.swap}${debt ? 'Pay' : 'Transfer'}</button><button class="btn ghost" data-act="importTo" data-id="${a.id}">${ICON.upload}Import file</button>` : ''}
        <button class="btn ghost" data-act="setValue" data-id="${a.id}">${T.tx ? 'Correct balance' : 'Update value'}</button>
        <button class="btn ghost" data-act="editAccount" data-id="${a.id}">${ICON.edit}Edit</button>
      </div></div>`;
  }

  /* ----------------------------------------------------------- reports -- */
  function viewReports() {
    const r = S.rep, p = C.periodRange(r.period);
    const f = { ...p, accountIds: r.account ? [r.account] : [] };
    const s = C.summarize(S.data, f);
    const saved = s.income - s.expense, rate = s.income > 0 ? (saved / s.income) * 100 : 0;
    const groups = {};
    Object.entries(s.byCategory).forEach(([c, v]) => { const g = C.cat(c).group; (groups[g] || (groups[g] = { total: 0, cats: [] })); groups[g].total += v; groups[g].cats.push([c, v]); });
    const gl = Object.entries(groups).filter(([, g]) => g.total > 0.004).sort((a, b) => b[1].total - a[1].total);
    const max = Math.max(1, ...gl.map(([, g]) => g.total));
    const merch = Object.entries(s.byMerchant).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 12);
    const income = {};
    s.list.filter((t) => C.kindOf(t) === 'income').forEach((t) => { income[t.category] = (income[t.category] || 0) + t.amount; });
    const keys = Object.keys(s.byMonth).sort();
    const span = keys.length > 1 ? keys : monthsBack(12);
    const months = (span.length > 24 ? span.slice(-24) : span).map((k) => ({ label: C.monthLabel(k, true), income: (s.byMonth[k] || {}).income || 0, expense: (s.byMonth[k] || {}).expense || 0 }));
    const PER = [['thisMonth', 'This month'], ['lastMonth', 'Last month'], ['last90', '3 months'], ['thisYear', 'This year'], ['lastYear', 'Last year'], ['last12', '12 months'], ['all', 'All time']];
    return `
    <div class="page-head"><div><h1>Reports</h1><p class="muted">${esc(p.label)}${r.account ? ' · ' + accLabel(acc(r.account)) : ' · all accounts'}. Transfers and card payments are left out so nothing counts twice.</p></div>
      <div class="actions"><button class="btn ghost" data-act="chat" data-q="Summarize my spending for ${esc(p.label)} and tell me where I could save">${ICON.chat}Ask ALO about this</button></div></div>
    <div class="filters"><div class="seg">${PER.map(([k, l]) => `<button class="${r.period === k ? 'on' : ''}" data-act="repPeriod" data-p="${k}">${l}</button>`).join('')}</div>
      <select data-rep="account"><option value="">All accounts</option>${accOptions(r.account)}</select></div>
    <section class="kpis">
      <div class="kpi card in"><span class="kpi-label">Earned</span><span class="kpi-value">${money(s.income)}</span><span class="kpi-sub">${Object.keys(income).length} source${Object.keys(income).length === 1 ? '' : 's'}</span></div>
      <div class="kpi card out"><span class="kpi-label">Spent</span><span class="kpi-value">${money(s.expense)}</span><span class="kpi-sub">${s.list.filter((t) => C.kindOf(t) === 'expense').length} purchases</span></div>
      <div class="kpi card ${saved >= 0 ? 'in' : 'out'}"><span class="kpi-label">${saved >= 0 ? 'Saved' : 'Overspent'}</span><span class="kpi-value">${money(Math.abs(saved))}</span><span class="kpi-sub">earned minus spent</span></div>
      <div class="kpi card"><span class="kpi-label">Savings rate</span><span class="kpi-value">${s.income ? rate.toFixed(0) + '%' : '—'}</span><span class="kpi-sub">${rate >= 20 ? 'ALO approves 👍' : s.income ? 'Aim for 20%+' : 'no income in this period'}</span></div>
    </section>
    <section class="grid2 rep">
      <div class="card"><div class="card-head"><h2>Spending by category</h2><small class="muted">Click a row to see its purchases</small></div>
        ${gl.length ? `<ul class="hlist">${gl.map(([g, v]) => {
          const open = r.open[g];
          const c0 = C.CATEGORIES.find((c) => c.group === g) || {};
          return `<li class="grp ${open ? 'open' : ''}"><div class="hrow" data-act="repToggle" data-g="${esc(g)}"><span class="em">${c0.emoji || '•'}</span><span class="nm">${esc(g)}</span><div class="lbar"><i style="width:${((v.total / max) * 100).toFixed(1)}%;background:${c0.color}"></i></div><b>${money(v.total)}</b><small>${((v.total / s.expense) * 100).toFixed(0)}%</small></div>
          ${open ? `<ul>${v.cats.sort((a, b) => b[1] - a[1]).map(([c, x]) => `<li class="hrow sub" data-act="repCat" data-c="${c}"><span class="em">${C.cat(c).emoji}</span><span class="nm">${esc(C.cat(c).name)}</span><div class="lbar"><i style="width:${((x / max) * 100).toFixed(1)}%;background:${C.cat(c).color}"></i></div><b>${money(x)}</b><small>→</small></li>`).join('')}</ul>` : ''}</li>`;
        }).join('')}</ul>` : '<div class="empty-mini">No spending in this period.</div>'}
      </div>
      <div class="col">
        <div class="card"><div class="card-head"><h2>Top places</h2></div>
          ${merch.length ? `<ol class="merch">${merch.map(([m, v]) => `<li data-act="repSearch" data-q="${esc(m)}"><span>${esc(m)}</span><b>${money(v)}</b></li>`).join('')}</ol>` : '<div class="empty-mini">—</div>'}</div>
        <div class="card"><div class="card-head"><h2>Income</h2></div>
          ${Object.keys(income).length ? `<ul class="merch">${Object.entries(income).sort((a, b) => b[1] - a[1]).map(([c, v]) => `<li data-act="repCat" data-c="${c}"><span>${C.cat(c).emoji} ${esc(C.cat(c).name)}</span><b class="pos">${money(v)}</b></li>`).join('')}</ul>` : '<div class="empty-mini">No income in this period.</div>'}</div>
      </div>
    </section>
    <section class="card"><div class="card-head"><h2>Month by month</h2><div class="legend-inline"><span><i class="in"></i>Earned</span><span><i class="out"></i>Spent</span></div></div>${UI.bars(months, { w: 1000, h: 220 })}</section>`;
  }

  /* --------------------------------------------------------- actions -- */
  const ACT = {
    go: (el) => go(el.dataset.view),
    kpi: (el) => {
      if (el.dataset.view === 'reports') { S.rep.period = el.dataset.p; go('reports'); }
      else go('transactions', { account: '', tx: { period: el.dataset.p, type: el.dataset.type, category: '', q: '' } });
    },
    dashPeriod: (el) => { S.dashPeriod = el.dataset.p; render(); },
    repGroup: (el) => go('transactions', { account: '', tx: { period: el.dataset.p, category: 'g:' + el.dataset.g, type: 'expense', q: '' } }),
    repPeriod: (el) => { S.rep.period = el.dataset.p; render(); },
    repToggle: (el) => { S.rep.open[el.dataset.g] = !S.rep.open[el.dataset.g]; render(); },
    repCat: (el) => go('transactions', { account: S.rep.account, tx: { period: S.rep.period, category: el.dataset.c, type: '', q: '' } }),
    repSearch: (el) => go('transactions', { account: S.rep.account, tx: { period: S.rep.period, category: '', type: 'expense', q: el.dataset.q } }),
    accFilter: (el) => { S.accFilter = el.dataset.g; render(); },
    openAccount: (el, e) => { if (e.target.closest('button')) return; const a = acc(el.dataset.id); if (!a) return; if (C.typeOf(a).tx || txOf(a.id).length) go('transactions', { account: a.id, tx: { period: 'all', category: '', type: '', q: '' } }); else Flows.editAccount(a.id); },
    txClear: () => { Object.assign(S.tx, { q: '', category: '', period: 'all', type: '', limit: 200 }); if (!acc(S.tx.account)) S.tx.account = ''; render(); },
    txMore: () => { S.tx.limit += 500; render(); },
    sel: (el) => { const id = el.dataset.id; if (S.tx.sel.has(id)) S.tx.sel.delete(id); else S.tx.sel.add(id); render(); },
    selAll: () => { const shown = txFiltered().slice(0, S.tx.limit); if (S.tx.sel.size === shown.length) S.tx.sel.clear(); else shown.forEach((t) => S.tx.sel.add(t.id)); render(); },
    bulkNone: () => { S.tx.sel.clear(); render(); },
    bulkDelete: async () => {
      const n = S.tx.sel.size;
      if (!(await UI.confirm(`Delete ${n} transaction${n === 1 ? '' : 's'}?`, 'Balances are adjusted to match. You can undo right after.'))) return;
      checkpoint(`delete ${n} transactions`);
      [...S.tx.sel].forEach((id) => deleteTxn(id, { noCheckpoint: true, noCommit: true }));
      S.tx.sel.clear(); commit();
      UI.toast(`Deleted ${n}.`, { action: 'Undo', onAction: undo });
    },
    editTxn: (el) => Flows.editTxn(el.dataset.id),
    quickAdd: (el) => Flows.quickAdd(el.dataset.kind, el.dataset.id),
    transfer: (el) => Flows.transfer(el.dataset.id),
    addAccount: () => Flows.editAccount(null),
    editAccount: (el) => Flows.editAccount(el.dataset.id),
    setValue: (el) => Flows.setValue(el.dataset.id),
    importTo: (el) => Flows.pickFiles({ accountId: el.dataset.id }),
    receipt: () => Flows.pickFiles({ receipt: true }),
    prices: () => Flows.refreshPrices(true),
    chat: (el) => Chat.open(el.dataset.q),
    sample: () => Flows.loadSample(),
    importOld: () => Flows.pickFiles({ json: true }),
  };
  const CHANGE = {
    txCat: (el) => setCategory(el.dataset.id, el.value),
    bulkCat: (el) => {
      if (!el.value) return;
      const n = S.tx.sel.size; checkpoint(`categorize ${n}`);
      S.data.transactions.forEach((t) => { if (S.tx.sel.has(t.id)) t.category = el.value; });
      S.tx.sel.clear(); commit({ quiet: true });
      UI.toast(`${n} moved to ${C.cat(el.value).name}.`, { action: 'Undo', onAction: undo });
    },
  };

  function wire() {
    document.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (!el || el.closest('.modal')) return;
      if (el.tagName === 'SELECT') return;
      const fn = ACT[el.dataset.act] || (Flows.ACT && Flows.ACT[el.dataset.act]);
      if (fn) { if (el.tagName !== 'INPUT') e.preventDefault(); fn(el, e); }
    });
    document.addEventListener('change', (e) => {
      const el = e.target;
      if (el.closest('.modal')) return;
      if (el.dataset.actChange) { (CHANGE[el.dataset.actChange] || (Flows.CHANGE || {})[el.dataset.actChange])(el); return; }
      if (el.dataset.f) { S.tx[el.dataset.f] = el.value; S.tx.limit = 200; S.tx.sel.clear(); render(); }
      if (el.dataset.rep) { S.rep[el.dataset.rep] = el.value; render(); }
      if (el.dataset.set) Flows.setSetting(el);
    });
    let qt = 0;
    document.addEventListener('input', (e) => {
      const el = e.target;
      if (el.id === 'txSearch') { clearTimeout(qt); qt = setTimeout(() => { S.tx.q = el.value; S.tx.limit = 200; render(); }, 180); }
      if (el.id === 'accSearch') { clearTimeout(qt); qt = setTimeout(() => { S.accQ = el.value; render(); const i = $('#accSearch'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 180); }
    });
    $$('.nav-btn').forEach((b) => { b.onclick = () => go(b.dataset.view, b.dataset.view === 'transactions' ? { account: '' } : {}); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && UI.closeTop()) return;
      if (e.key === 'Escape' && !$('#chat').hidden) { Chat.close(); return; }
      const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !typing) { e.preventDefault(); undo(); }
      if (typing || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('.modal-wrap:not(.out)')) return;
      const k = e.key.toLowerCase();
      if (k === 'e') { e.preventDefault(); Flows.quickAdd('expense'); }
      else if (k === 'i') { e.preventDefault(); Flows.quickAdd('income'); }
      else if (k === '/') { e.preventDefault(); Chat.open(); }
      else if (k === '1') go('dashboard'); else if (k === '2') go('accounts'); else if (k === '3') go('transactions', { account: '' }); else if (k === '4') go('reports'); else if (k === '5') go('import');
    });
  }

  /* ------------------------------------------------------------- boot -- */
  async function boot() {
    Alo.mount($('#alo'), $('#aloBubble'));
    Fireworks.init($('#fx'), { onLaunch: () => Sound.whoosh(), onBurst: () => Sound.boom() });
    wire();
    let loaded = null;
    try { loaded = await Host.call('data:load'); } catch (e) { UI.toast('Could not open your data: ' + e.message, { kind: 'bad' }); }
    const d = (loaded && loaded.data) || blank();
    const b = blank();
    S.data = { ...b, ...d, settings: { ...b.settings, ...(d.settings || {}) }, milestone: d.milestone || { best: null } };
    if (S.data.milestone.best == null && S.data.accounts.length) S.data.milestone.best = Math.floor(C.totals(S.data).netWorth / (S.data.settings.milestoneStep || 10000)) * (S.data.settings.milestoneStep || 10000);
    applySettings();
    commit({ quiet: true });
    if (loaded && loaded.restored) UI.toast(`Your data file was damaged, so ALO opened the backup from ${loaded.restored.slice(5, 15)}.`, { kind: 'bad', ms: 9000 });
    setTimeout(() => Alo.say(S.data.accounts.length ? pickHello() : "Hi! I'm ALO. Let's add up everything you own 🤖", 5000), 900);
    Chat.init();
    Flows.init();
    Host.call('ai:status').then((s) => { S.ai = s; Flows.aiBadge(); }).catch(() => {});
  }
  function pickHello() {
    const t = C.totals(S.data);
    const lines = [`Welcome back! You're worth ${money(t.netWorth, { whole: true, show: true })} today.`, 'Drop a bank file on me and I\'ll sort it all out!', 'Bought something? Tell me in the chat, I\'ll log it.', 'Snap a receipt and I\'ll file it on the right card 🧾'];
    return lines[Math.floor(Math.random() * lines.length)];
  }
  function applySettings() {
    const s = S.data.settings;
    Sound.configure({ sound: s.sound, voice: false, volume: s.volume });
    Alo.setEnabled(s.alo);
    UI.setPrivacy(s.privacy);
    $('#btnPrivacy').innerHTML = s.privacy ? ICON.eyeOff : ICON.eye;
  }

  return {
    S, C, boot, render, go, commit, save, checkpoint, undo, react, celebrate, applySettings, blank,
    acc, txOf, addTxn, addTransfer, deleteTxn, updateTxn, setCategory, setBalance, addAccount,
    accOptions, catOptions, accLabel, pill, amt, txRow,
  };
})();
