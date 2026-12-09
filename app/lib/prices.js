'use strict';
/*
 * Live prices for holdings: crypto from CoinGecko, stocks/ETFs and gold/silver from Yahoo Finance.
 * Only symbols are sent (e.g. "BTC", "AAPL"), never amounts or anything about the user.
 */
const UA = { 'user-agent': 'Mozilla/5.0 (TNet MyNetWorth)', accept: 'application/json' };
const idCache = new Map();
const METALS = { XAU: 'GC=F', GOLD: 'GC=F', XAG: 'SI=F', SILVER: 'SI=F', XPT: 'PL=F', PLATINUM: 'PL=F' };

async function getJson(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(url, { headers: UA, signal: ctl.signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

async function coinId(symbol) {
  const s = symbol.toUpperCase();
  if (idCache.has(s)) return idCache.get(s);
  const j = await getJson(`https://api.coingecko.com/api/v3/search?query=${encodeURIComponent(s)}`);
  const hits = (j.coins || []).filter((c) => String(c.symbol).toUpperCase() === s);
  hits.sort((a, b) => (a.market_cap_rank || 1e9) - (b.market_cap_rank || 1e9));
  const id = hits[0] ? hits[0].id : null;
  idCache.set(s, id);
  return id;
}

async function yahoo(sym) {
  const j = await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?range=1d&interval=1d`);
  const m = j && j.chart && j.chart.result && j.chart.result[0] && j.chart.result[0].meta;
  return m && Number.isFinite(m.regularMarketPrice) ? m.regularMarketPrice : null;
}

/**
 * @param {{symbol: string, kind: 'crypto'|'stock'|'metal', coinId?: string}[]} list
 * @returns {Promise<Record<string, number|null>>} price per symbol (upper case), in USD. Coins asked for by id
 *   also get "@<id>", so two different coins with the same symbol each get their own price.
 */
async function quote(list) {
  const out = {};
  const crypto = [];
  await Promise.all((list || []).map(async (h) => {
    const s = String(h.symbol || '').toUpperCase().trim();
    if (!s) return;
    try {
      if (h.kind === 'metal' || METALS[s]) out[s] = await yahoo(METALS[s] || s);
      else if (h.kind === 'stock') out[s] = await yahoo(s);
      else crypto.push({ s, id: h.coinId || await coinId(s) });
    } catch { out[s] = null; }
  }));
  const ids = [...new Set(crypto.map((c) => c.id).filter(Boolean))];
  if (ids.length) {
    try {
      const j = await getJson(`https://api.coingecko.com/api/v3/simple/price?ids=${ids.map(encodeURIComponent).join(',')}&vs_currencies=usd`);
      crypto.forEach((c) => {
        const v = c.id && j[c.id] ? j[c.id].usd : null;
        if (c.id) out['@' + c.id] = v;
        if (v != null || !(c.s in out)) out[c.s] = v;
      });
    } catch { crypto.forEach((c) => { out[c.s] = null; }); }
  } else crypto.forEach((c) => { out[c.s] = null; });
  return out;
}

module.exports = { quote };
