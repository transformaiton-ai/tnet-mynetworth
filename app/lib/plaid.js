'use strict';
/*
 * Optional bank connection through Plaid, with the user's own Plaid keys.
 * Talks only to Plaid (sandbox.plaid.com or production.plaid.com), straight from this computer.
 *
 * Connect uses Plaid Hosted Link: we open Plaid's page in the user's browser (it handles bank
 * sign-in, including OAuth banks), then poll /link/token/get for the result. No server needed.
 */
const crypto = require('crypto');

const HOSTS = { sandbox: 'https://sandbox.plaid.com', production: 'https://production.plaid.com' };

/**
 * @param {{getKeys: () => ({clientId, secret, env}|null), getItems: () => object, saveItems: (items) => void, openExternal: (url) => void}} deps
 */
function create(deps) {
  const base = () => HOSTS[(deps.getKeys() || {}).env] || HOSTS.sandbox;

  async function call(endpoint, body) {
    const k = deps.getKeys();
    if (!k || !k.clientId || !k.secret) throw new Error('Add your Plaid client ID and secret in Settings first.');
    const r = await fetch(base() + endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_id: k.clientId, secret: k.secret, ...body }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const e = new Error(j.display_message || j.error_message || `Plaid error ${r.status}`);
      e.code = j.error_code;
      throw e;
    }
    return j;
  }

  let linking = null; // { token, cancelled }

  /** Opens Plaid in the browser and waits (up to 15 min) until the user finishes there. */
  async function link() {
    if (linking) linking.cancelled = true;
    const created = await call('/link/token/create', {
      client_name: 'TNet MyNetWorth',
      language: 'en',
      country_codes: ['US'],
      user: { client_user_id: 'tnet-' + crypto.randomBytes(8).toString('hex') },
      products: ['transactions'],
      transactions: { days_requested: 730 },
      hosted_link: { url_lifetime_seconds: 1800 },
    });
    if (!created.hosted_link_url) throw new Error('Plaid did not return a Hosted Link address.');
    const me = { token: created.link_token, cancelled: false };
    linking = me;
    deps.openExternal(created.hosted_link_url);

    const until = Date.now() + 15 * 60 * 1000;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 3000));
      if (me.cancelled) throw new Error('cancelled');
      let got;
      try { got = await call('/link/token/get', { link_token: me.token }); } catch (e) { continue; }
      const sessions = got.link_sessions || [];
      for (const s of sessions) {
        const res = s.results && s.results.item_add_results;
        if (res && res.length) {
          if (linking === me) linking = null;
          const added = [];
          for (const r of res) added.push(await addItem(r));
          return added;
        }
        if (s.finished_at && s.exit) {
          if (linking === me) linking = null;
          throw new Error('The bank connection was closed before it finished.');
        }
      }
    }
    if (linking === me) linking = null;
    throw new Error('Timed out waiting for the bank connection.');
  }

  function cancelLink() { if (linking) linking.cancelled = true; linking = null; }

  async function addItem(r) {
    const ex = await call('/item/public_token/exchange', { public_token: r.public_token });
    const items = deps.getItems();
    items[ex.item_id] = {
      accessToken: ex.access_token,
      cursor: null,
      institution: (r.institution && r.institution.name) || 'Bank',
      institutionId: (r.institution && r.institution.institution_id) || null,
      addedAt: new Date().toISOString(),
    };
    deps.saveItems(items);
    return { itemId: ex.item_id, institution: items[ex.item_id].institution };
  }

  /** Public list for the page (no tokens). */
  function list() {
    const items = deps.getItems();
    return Object.entries(items).map(([id, it]) => ({ itemId: id, institution: it.institution, addedAt: it.addedAt, lastSync: it.lastSync || null }));
  }

  /** Pulls balances and new/changed/removed transactions since the last sync. */
  async function sync(itemId) {
    const items = deps.getItems();
    const it = items[itemId];
    if (!it) throw new Error('That bank connection is gone.');
    const acc = await call('/accounts/get', { access_token: it.accessToken });
    const accounts = (acc.accounts || []).map((a) => ({
      plaidAccountId: a.account_id, name: a.official_name || a.name, shortName: a.name, mask: a.mask || '',
      type: a.type, subtype: a.subtype,
      current: a.balances ? a.balances.current : null, available: a.balances ? a.balances.available : null,
      limit: a.balances ? a.balances.limit : null, currency: (a.balances && a.balances.iso_currency_code) || 'USD',
    }));
    const added = [], modified = [], removed = [];
    let cursor = it.cursor || undefined, more = true, guard = 0;
    while (more && guard++ < 40) {
      let j;
      try {
        j = await call('/transactions/sync', { access_token: it.accessToken, cursor, count: 500 });
      } catch (e) {
        if (e.code === 'PRODUCT_NOT_READY') break; // first sync can take a minute; try again later
        throw e;
      }
      const map = (t) => ({
        id: t.transaction_id, plaidAccountId: t.account_id, date: t.authorized_date && !t.date ? t.authorized_date : t.date,
        amount: -Number(t.amount || 0), // Plaid: positive = money out. Ours: negative = money out.
        name: t.name || t.merchant_name || '', merchant: t.merchant_name || '', pending: !!t.pending,
        pfc: t.personal_finance_category ? `${t.personal_finance_category.primary}|${t.personal_finance_category.detailed}` : '',
      });
      (j.added || []).forEach((t) => added.push(map(t)));
      (j.modified || []).forEach((t) => modified.push(map(t)));
      (j.removed || []).forEach((t) => removed.push(t.transaction_id));
      cursor = j.next_cursor;
      more = !!j.has_more;
    }
    it.cursor = cursor || it.cursor;
    it.lastSync = new Date().toISOString();
    deps.saveItems(items);
    return { itemId, institution: it.institution, accounts, added, modified, removed };
  }

  async function remove(itemId) {
    const items = deps.getItems();
    const it = items[itemId];
    if (!it) return true;
    try { await call('/item/remove', { access_token: it.accessToken }); } catch {}
    delete items[itemId];
    deps.saveItems(items);
    return true;
  }

  return { link, cancelLink, list, sync, remove };
}

module.exports = { create };
